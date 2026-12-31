const test = require("node:test");
const assert = require("node:assert/strict");
const {
  Journal,
  Recovery,
  revise,
  preview,
  beforeInput,
  sameForeground,
  waitForIdle,
} = require("../app/tasks");
const { Guard } = require("../app/controls/guard");
const { launch, nativeStep } = require("../app/cua-actions");
const { readMessage } = require("../app/chat-stream");
const sleep = async () => {};
const signal = new AbortController().signal;
const idle = {
  sample: () => ({ x: 12, y: 27 }),
  signal,
  check() {},
  notify() {},
  sleep,
  sent: [],
};
test("no pointer movement: an approval popup or temporary null foreground must resolve to the original window", async () => {
  for (const initial of [null, 12n]) {
    let view = initial;
    const ok = await sameForeground(
      () => view,
      20n,
      signal,
      async () => {
        view = 20n;
      },
    );
    assert.equal(ok, true);
    assert.equal(
      await sameForeground(() => initial, 20n, signal, sleep),
      false,
    );
  }
});
test("focus changes without mouse movement: discard old click and dispatch only from a new observation", async () => {
  let hwnd = 1n,
    frame = "A";
  const guard = new Guard({
    active: () => hwnd,
    bounds: () => null,
    access: { close() {} },
    read: async () => frame,
    patchMatches: (a, b) => a === b,
    approve: async () => true,
    delay: sleep,
  });
  const recovery = new Recovery();
  const clicks = [];
  const cua = {
    connect: sleep,
    cursor: sleep,
    call: async (name, args) => {
      if (name === "get_desktop_state") return { width: 1000, height: 1000 };
      clicks.push(args);
    },
  };
  const check = async () => {};
  const send = async (step) => {
    const proposal = await guard.before(step, check, { checkAtDispatch: true });
    await nativeStep(
      cua,
      step,
      {},
      { width: 1000, height: 1000 },
      signal,
      () => guard.recheck(proposal, step, { check }),
      proposal.item,
    );
  };
  await guard.observe(frame);
  hwnd = 2n;
  const feedback = await send({ action: "click", x: 100, y: 100 }).catch((e) =>
    recovery.replan(e, idle),
  );
  assert.match(feedback, /Inspect the new screen/);
  assert.deepEqual(clicks, []);
  frame = "B";
  await guard.observe(frame);
  await send({ action: "click", x: 200, y: 300 });
  assert.equal(clicks.length, 1);
});
test("an adjacent animation can change the preview but not the verified button", async () => {
  let same = true,
    approved = 0;
  const guard = new Guard({
    access: { close() {}, run: async () => same },
    read: async () => "animated",
    delay: sleep,
    approve: async () => {
      approved++;
      return false;
    },
    patchMatches: (a, b, step, area) => area?.width === 0.08,
  });
  const item = {
    role: "button",
    x: 140,
    y: 125,
    w: 80,
    h: 50,
    left: 100,
    top: 100,
    target: {},
  };
  const proposal = { item, target: item.target, frame: "initial" };
  const step = { action: "click", x: 140, y: 125 };
  await guard.recheck(proposal, step, { check: sleep });
  assert.equal(approved, 0);
  same = false;
  await assert.rejects(guard.recheck(proposal, step, { check: sleep }), {
    beforeInput: true,
  });
});
test("unidentified replacement requests a new screen and never reuses prior approval", async () => {
  const guard = new Guard({
    access: { close() {} },
    read: async () => "different",
    patchMatches: () => false,
    delay: sleep,
    approve: assert.fail,
  });
  await assert.rejects(
    guard.recheck(
      { frame: "prior" },
      { action: "click", x: 250, y: 200 },
      { check: sleep },
    ),
    { beforeInput: true },
  );
});
test("after a partial batch, protect the first click and never resend the second from stale coordinates", async () => {
  const recovery = new Recovery();
  const first = { action: "click", x: 100, y: 200 };
  recovery.protect([first]);
  let samples = 0;
  const feedback = await recovery.replan(beforeInput("moved"), {
    ...idle,
    sent: ["click"],
    sample: () => ({ x: ++samples < 4 ? 0 : 100, y: 12 }),
  });
  assert.match(feedback, /Already dispatched: click/);
  assert.ok(samples >= 10);
  assert.throws(
    () => recovery.assertFresh({ ...first, x: 101 }),
    /already sent/,
  );
  recovery.assertFresh({ ...first, x: 300 });
  await recovery.replan(beforeInput("repaint"), idle);
  for (let i = 0; i < 4; i++) {
    const result = await recovery.replan(beforeInput("repaint"), idle);
    assert.match(result, /Inspect the new screen/);
    assert.throws(() => recovery.assertFresh(first), { code: "ALREADY_SENT" });
  }
});
test("recovery never retries uncertain dispatch, cancellation, input takeover or endless movement", async () => {
  const r = new Recovery();
  await assert.rejects(
    r.replan(beforeInput("uncertain"), { ...idle, dispatched: true }),
  );
  await assert.rejects(r.replan(Error("Action cancelled"), idle));
  await assert.rejects(
    waitForIdle({
      ...idle,
      check() {
        throw Error("typing");
      },
    }),
    /typing/,
  );
  await assert.rejects(waitForIdle({ ...idle, signal: AbortSignal.abort() }));
  let x = 0;
  assert.equal(
    await waitForIdle({ ...idle, sample: () => ({ x: (x += 5), y: 1 }) }),
    false,
  );
});
test("only confirmed unique catalog matches launch, with the original native object", async () => {
  const app = { name: "Adobe Photoshop 2026", launch_path: "native-id" };
  const apps = [
    app,
    { name: "WhatsApp" },
    { name: "Notepad++" },
    { name: "Uninstall Demo" },
  ];
  const calls = [];
  const cua = {
    apps: async () => apps,
    launch: async (a) => calls.push(a),
    call: assert.fail,
  };
  const run = (text, check = assert.fail) =>
    launch(cua, text, signal, false, null, check);
  await run("photoshop", (name) => assert.equal(name, app.name));
  await run("Whats app", (name) => assert.equal(name, "WhatsApp"));
  await assert.rejects(run("notepad"), /No exact/);
  await assert.rejects(run("uninstall demo 2"), /No exact/);
  await assert.rejects(
    run("photoshop", () => {
      throw Error("Cancelled");
    }),
    /Cancelled/,
  );
  apps.push({ name: "Photoshop 2024" });
  await assert.rejects(run("photoshop"), /Multiple/);
  assert.deepEqual(calls, apps.slice(0, 2));
});
test("history is bounded and redacted, revisions preserve pending instructions without action arguments", () => {
  const j = new Journal();
  for (let i = 0; i < 55; i++) j.start("chatgpt");
  const step = { action: "type", text: "private data" };
  j.step(step).state = "Dispatching";
  j.usage({ cost: 0.013, total_tokens: 101 });
  j.usage({ totalTokens: 2, cost: "n/a" });
  j.end("Revised");
  assert.equal(j.entries.length, 50);
  const latest = j.entries[0];
  assert.equal(latest.tokens, 103);
  assert.equal(latest.usd, 0.013);
  assert.equal(latest.steps[0].state, "Unconfirmed");
  assert.equal(j.entries[1].usd, null);
  assert.doesNotMatch(JSON.stringify(j.entries), /private data/);
  const revised = revise("Draft a reply", "In French", latest.steps);
  assert.match(revised, /Draft a reply/);
  assert.match(revised, /In French/);
  assert.doesNotMatch(revised, /private data/);
  assert.doesNotMatch(
    preview([
      step,
      {
        action: "cua",
        text: JSON.stringify({
          tool: "click",
          arguments: { value: "private data" },
        }),
      },
    ]),
    /private data/,
  );
});
test("usage from both JSON and streamed replies remains separate from text", async () => {
  const journal = new Journal();
  journal.start("openrouter");
  const cb = (data) => journal.usage(data);
  await readMessage(
    Response.json({
      choices: [{ message: { content: "hi" } }],
      usage: { total_tokens: 12, cost: 0.05 },
    }),
    signal,
    null,
    "router",
    cb,
  );
  const data = {
    choices: [{ delta: { content: "ok" }, finish_reason: "stop" }],
    usage: { total_tokens: 8, cost: 0.02 },
  };
  const reply = await readMessage(
    new Response("data: " + JSON.stringify(data) + "\n\n", {
      headers: { "Content-Type": "text/event-stream" },
    }),
    signal,
    null,
    "router",
    cb,
  );
  assert.equal(reply.content, "ok");
  assert.equal(journal.active.tokens, 20);
  assert.equal(journal.active.usd, 0.07);
});

test("correction context expires and cannot attach to unrelated requests", () => {
  const { voiceRevision } = require("../app/tasks");
  let now = 0;
  const make = () => voiceRevision("old goal", [], () => now);
  const update = make(),
    other = make(),
    expired = make();
  assert.match(update("Actually, the second one"), /old goal/);
  assert.equal(update("Non, annule"), "Non, annule");
  assert.equal(other("Open notes"), "Open notes");
  assert.equal(other("Non, annule"), "Non, annule");
  now = 30001;
  assert.equal(expired("Non, annule"), "Non, annule");
});

test("compact reads only reuse a complete reviewed snapshot for this window and request", async () => {
  const { modelTool } = require("../app/cua-actions");
  const tool = "get_window_state",
    seen = [];
  let truncated = false;
  const cua = {
    connect: async () =>
      new Map([[tool, { inputSchema: { properties: { since: {} } } }]]),
    call: async (_, args) => {
      seen.push(args.since);
      return {
        pid: args.pid,
        window_id: args.window_id,
        snapshot_id: "s" + seen.length,
        tree_markdown: "contents",
        truncated,
      };
    },
  };
  const read = (extra = {}, s = signal) =>
    modelTool(
      cua,
      {
        text: JSON.stringify({
          tool,
          arguments: {
            pid: 1,
            window_id: 2,
            include_screenshot: false,
            ...extra,
          },
        }),
      },
      s,
      async (preview) =>
        assert.equal(preview.includes('"since"'), [1, 3].includes(seen.length)),
    );
  await read();
  await read();
  await read({ window_id: 3 });
  await read();
  await read({}, new AbortController().signal);
  await read({ full_output: true });
  truncated = true;
  await read();
  await read();
  assert.deepEqual(seen, [
    undefined,
    "s1",
    undefined,
    "s2",
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
});
test("only a precise driver refusal proves that a stale click did not run", async () => {
  const { Cua } = require("../app/cua");
  const c = new Cua(".");
  c.tools = new Map(
    ["click", "double_click"].map((n) => [n, { inputSchema: {} }]),
  );
  const msg =
    "click refused: the window's tree changed since ui_tree_revision 11 (now 22). Read it again with get_window_state (since: <snapshot_id>) and plan the action from that read.";
  let text = msg;
  c.client = {
    callTool: async () => ({
      isError: true,
      content: [{ type: "text", text }],
    }),
  };
  await assert.rejects(c.request("click", {}), { code: "CUA_NO_MOUSE_INPUT" });
  await assert.rejects(
    c.request("double_click", {}),
    (e) => e.code !== "CUA_NO_MOUSE_INPUT",
  );
  text = msg + " It may have been sent.";
  await assert.rejects(
    c.request("click", {}),
    (e) => e.code !== "CUA_NO_MOUSE_INPUT",
  );
});
test("catalogs exclude malformed, batch, text-only and tool-less entries", () => {
  const { codexModels, routerModels } = require("../app/providers");
  const data = {
    id: "live-one",
    architecture: {
      input_modalities: ["image", "audio"],
      output_modalities: ["text"],
    },
    supported_parameters: ["tools"],
  };
  assert.deepEqual(
    routerModels([
      null,
      data,
      { ...data, id: "offline-batch" },
      { ...data, supported_parameters: "tools" },
      {
        ...data,
        architecture: {
          input_modalities: ["image"],
          output_modalities: ["image"],
        },
      },
      { ...data, architecture: { input_modalities: ["text"] } },
    ]),
    [{ id: "live-one", audio: true }],
  );
  assert.deepEqual(
    codexModels([
      { model: "test", inputModalities: "image" },
      { model: "good", inputModalities: ["image"], serviceTiers: "invalid" },
    ]).map((m) => m.id),
    ["good"],
  );
});

test("idle re-observation accelerates a stable desktop and backs off on focus changes", async () => {
  for (const moved of [false, true]) {
    let elapsed = 0;
    assert.equal(
      await waitForIdle({
        ...idle,
        active: () => (moved && elapsed >= 80 ? 2 : 1),
        sleep: async (ms) => {
          elapsed += ms;
        },
      }),
      true,
    );
    assert.equal(elapsed, moved ? 830 : 120);
  }
  assert.equal(await waitForIdle({ ...idle, active: () => null }), false);
  const abort = new AbortController();
  await assert.rejects(
    waitForIdle({
      ...idle,
      signal: abort.signal,
      sample: () => {
        abort.abort();
        return { x: 0, y: 0 };
      },
    }),
    { name: "AbortError" },
  );
});
test("partial native actions cannot be replayed by changing checks or key order", () => {
  const r = new Recovery();
  const batch = (steps) => ({
    action: "cua",
    text: JSON.stringify({
      tool: "run_steps",
      arguments: { pid: 2, window_id: 6, steps },
    }),
  });
  const sent = { tool: "click", args: { role: "button", name: "Save" } };
  const uncertain = { tool: "type_text", args: { text: "test" } };
  const next = { tool: "click", args: { name: "Next" } };
  r.partial(batch([sent, uncertain, next]), { sent: 1 });
  assert.throws(
    () =>
      r.assertFresh(
        batch([
          {
            tool: "click",
            args: { name: "Save", role: "button" },
            expect: [{ name: "different" }],
          },
        ]),
      ),
    { code: "ALREADY_SENT" },
  );
  assert.throws(() => r.assertFresh(batch([uncertain])), {
    code: "ALREADY_SENT",
  });
  r.assertFresh(batch([next]));
});
test("timings close on cancellation, without leaking content across requests", () => {
  const j = new Journal();
  const task = j.start("mock");
  const entry = j.step({ action: "type", text: "private" });
  j.dispatch(entry);
  j.end("Interrupted");
  assert.equal(entry.state, "Unconfirmed");
  assert.ok(task.firstDispatch >= 0 && entry.duration >= entry.checkMs);
  const fresh = j.start("mock");
  j.dispatch(entry);
  assert.equal(fresh.firstDispatch, undefined);
  assert.doesNotMatch(JSON.stringify(j.entries), /private/);
});
test("spoken corrections are single-use, explicit and never revive a cancelled goal", () => {
  const next = () =>
    require("../app/tasks").voiceRevision("private goal", [
      { action: "click", state: "Verified" },
    ]);
  for (const instruction of [
    "Je voulais dire le deuxième",
    "Make that tomorrow",
    "Garde le reste et change le titre",
    "Attends, utilise la deuxième colonne",
    "Hold on, change the name",
  ]) {
    const one = next();
    assert.match(one(instruction), /Previously dispatched actions: click/);
    assert.equal(one(instruction), instruction);
  }
  for (const instruction of ["Non, annule", "No, stop", "Open a browser"])
    assert.equal(next()(instruction), instruction);
});

test("interrupted plan keeps only operation names and retires each step separately", () => {
  const { nextStep } = require("../app/workspace");
  const journal = new Journal();
  const task = journal.start("custom");
  const plan = [
    { action: "click" },
    { action: "type", text: "private" },
    { action: "press", text: "enter" },
  ];
  journal.step(plan[0]).state = "Unconfirmed";
  journal.checkpoint(task, 0, plan);
  assert.deepEqual(task.remaining, ["type", "press"]);
  journal.step({ action: "wait" }).state = "Waited";
  journal.checkpoint(task, 1, [{ action: "wait" }]);
  assert.match(nextStep(task), /Not executed.*type, press/);
  assert.doesNotMatch(JSON.stringify(task), /private|enter/);
  journal.step(plan[1]).state = "Replanning";
  journal.checkpoint(task, 2, plan.slice(1));
  assert.deepEqual(task.remaining, ["type", "press"]);
  journal.step(plan[1]).state = "Verified";
  journal.checkpoint(task, 3, [plan[1]]);
  assert.deepEqual(task.remaining, ["press"]);
  journal.step(plan[2]).state = "Sent";
  journal.checkpoint(task, 4, [plan[2]]);
  assert.equal(task.remaining, undefined);
  const fresh = journal.start("gemini");
  journal.checkpoint(task, 0, plan);
  assert.equal(fresh.remaining, undefined);
});
test("local onset adapts to a steady quiet floor and still reacts in four voice blocks", () => {
  const { SpeechOnset, Speech } = require("../app/speech");
  for (const rate of [16000, 24000]) {
    const onset = new SpeechOnset();
    let interrupts = 0;
    const speech = new Speech(
      () => interrupts++,
      () => {},
      () => {},
      rate,
    );
    function push(value) {
      const block = Buffer.alloc(rate / 25);
      for (let i = 0; i < block.length; i += 2)
        block.writeInt16LE(i % 4 ? value : -value, i);
      speech.push(block);
      return onset.push(block, rate);
    }
    for (let i = 0; i < 55; i++) assert(!push(310));
    for (let i = 0; i < 12; i++) assert(!push(410));
    assert.equal(interrupts, 0);
    for (let i = 0; i < 3; i++) assert(!push(980));
    assert(push(980));
    assert.equal(interrupts, 1);
  }
});

test("model transport retries only pre-connection errors and respects cancellation", async () => {
  const { requestModel } = require("../app/live-recovery");
  for (const code of [
    "EAI_AGAIN",
    "ECONNREFUSED",
    "UND_ERR_CONNECT_TIMEOUT",
    "ECONNRESET",
    "ETIMEDOUT",
    "CERT_HAS_EXPIRED",
  ]) {
    const controller = new AbortController();
    let calls = 0;
    const request = async () => {
      if (++calls === 1)
        throw Object.assign(Error("network"), { cause: { code } });
      return "ok";
    };
    const result = requestModel(request, "fixture", {
      signal: controller.signal,
    });
    if (
      ["EAI_AGAIN", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT"].includes(code)
    ) {
      assert.equal(await result, "ok");
      assert.equal(calls, 2);
    } else {
      await assert.rejects(result, /network/);
      assert.equal(calls, 1);
    }
  }
  const controller = new AbortController();
  const result = requestModel(
    async () => {
      controller.abort();
      throw Object.assign(Error(), { cause: { code: "EAI_AGAIN" } });
    },
    "fixture",
    { signal: controller.signal },
  );
  await assert.rejects(result, { name: "AbortError" });
});

test("native recovery counts the failed step once and leaves unsent actions available", () => {
  const r = new Recovery();
  const batch = (steps) => ({
    action: "cua",
    text: JSON.stringify({
      tool: "run_steps",
      arguments: { pid: 1, window_id: 12, steps },
    }),
  });
  const sent = { tool: "click", args: { name: "Prepare" } };
  const next = { tool: "click", args: { name: "Review" } };
  r.partial(batch([sent, next]), { sent: 1, attempted: 1 });
  assert.throws(() => r.assertFresh(batch([sent])), { code: "ALREADY_SENT" });
  r.assertFresh(batch([next]));
});

test("a fresh token for a previously attempted button cannot replay the same slot", () => {
  const r = new Recovery();
  const batch = (args) => ({
    action: "cua",
    text: JSON.stringify({
      tool: "run_steps",
      arguments: { pid: 7, window_id: 20, steps: [{ tool: "click", args }] },
    }),
  });
  r.partial(batch({ element_token: "s000001:3" }), { sent: 1, attempted: 1 });
  assert.throws(() => r.assertFresh(batch({ element_token: "s000004:3" })), {
    code: "ALREADY_SENT",
  });
  assert.throws(() => r.assertFresh(batch({ name: "Same" })), {
    code: "ALREADY_SENT",
  });
  r.assertFresh(batch({ element_token: "s000004:4" }));
});

test("verified observations cannot complete a plan with unsent input", () => {
  for (const name of [
    "verify_state",
    "get_window_state",
    "list_apps",
    "get_desktop_state",
  ]) {
    const journal = new Journal();
    const task = journal.start("custom");
    const plan = [{ action: "type" }, { action: "click" }];
    journal.step(plan[0]).state = "Sent";
    journal.checkpoint(task, 0, plan);
    const check = { action: "cua", text: JSON.stringify({ tool: name }) };
    journal.step(check).state = name === "verify_state" ? "Verified" : "Sent";
    journal.checkpoint(task, 1, [check]);
    assert.deepEqual(task.remaining, ["click"], name);
  }
});

test("history distinguishes navigation alone from edits and retains incomplete outcomes", () => {
  const journal = new Journal();
  const finish = (action, status = "Reply received", state = "Unconfirmed") => {
    const task = journal.start("api");
    const visit = journal.step({ action: "visit" });
    visit.state = state;
    journal.step({
      action: "cua",
      text: JSON.stringify({ tool: "list_windows" }),
    }).state = "Sent";
    journal.step({ action }).state = "Sent";
    journal.end(status);
    assert.equal(visit.state, state);
    return task.status;
  };
  assert.equal(finish("wait"), "Navigation only");
  assert.equal(finish("wait", "Reply received", "Sent"), "Navigation only");
  assert.equal(finish("wait", "Reply received", "Skipped"), "Reply received");
  assert.equal(finish("drag"), "Reply received");
  assert.equal(finish("wait", "Check result"), "Check result");
  assert.equal(finish("wait", "Stopped"), "Stopped");
});

test("an uncertain drag protects both endpoints while allowing another destination", () => {
  const recovery = new Recovery();
  const fresh = { reobserved: true };
  const step = { action: "drag", x: 80, y: 70, toX: 400, toY: 700 };
  recovery.protect([step]);
  assert.throws(
    () => recovery.assertFresh({ ...step, x: 81, toY: 701 }, fresh),
    {
      code: "ALREADY_SENT",
    },
  );
  recovery.assertFresh({ ...step, toY: 800 }, fresh);
  recovery.assertFresh({ ...step, y: 90 }, fresh);
});

test("links only the preceding attempt and drops links on Clear History", () => {
  const journal = new Journal();
  const first = journal.start("chatgpt");
  const second = journal.start("chatgpt");
  assert.ok(first.taskId && first.attemptId);
  assert.notEqual(first.taskId, second.taskId);
  journal.linkAttempt(first.attemptId);
  assert.equal(second.taskId, first.taskId);
  assert.notEqual(second.attemptId, first.attemptId);
  second.awaitingReview = true;
  const stale = journal.observation();
  const fresh = journal.start("chatgpt");
  journal.linkAttempt(first.attemptId);
  assert.notEqual(fresh.taskId, first.taskId);
  fresh.awaitingReview = true;
  stale();
  assert.equal(fresh.awaitingReview, true);
  const beforeClear = fresh.taskId;
  journal.clear();
  assert.deepEqual(journal.entries, [fresh]);
  journal.linkAttempt(second.attemptId);
  assert.notEqual(fresh.taskId, beforeClear);
  assert.notEqual(fresh.taskId, second.taskId);
  journal.end("Revised");
  journal.clear();
  assert.equal(journal.entries.length, 0);
  const replacement = journal.start("chatgpt");
  journal.linkAttempt(fresh.attemptId);
  assert.notEqual(replacement.taskId, fresh.taskId);
});
