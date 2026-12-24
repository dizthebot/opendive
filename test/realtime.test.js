const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { setImmediate: tick } = require("node:timers/promises");
const Live = require("../app/realtime");

class Socket extends EventEmitter {
  readyState = 0;
  sent = [];
  open() {
    this.readyState = 1;
    this.emit("open");
  }
  close() {
    this.readyState = 3;
  }
  send(str) {
    this.sent.push(JSON.parse(str));
  }
}

function setup(overrides = {}) {
  const errors = [];
  const done = [];
  const acted = [];
  const client = new Live(
    "fake",
    {
      preferences: "",
      status: () => {},
      done: (s) => done.push(s),
      error: (s) => errors.push(s),
      cancel: () => {},
      frame: async () => "data:image/jpeg;base64,AA==",
      act: async (steps) => {
        acted.push(steps);
      },
      ...overrides,
    },
    Socket,
  );
  return { client, ws: client.ws, errors, done, acted };
}

test("malformed WebSocket JSON calls error callback instead of throwing uncaught SyntaxError", () => {
  const { ws, errors } = setup();
  ws.open();
  assert.doesNotThrow(() => ws.emit("message", Buffer.from("{bad json")));
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Invalid OpenAI Realtime message/);
  assert.equal(ws.readyState, 3);
});

test("closing before socket open discards queued frames and sends nothing on late open", async () => {
  const { client, ws } = setup();
  await client.ask("Hello");
  assert.ok(client.queue.length > 0);
  client.close();
  ws.open();
  assert.deepEqual(ws.sent, []);
});

test("interrupting a queued request sends neither the old screen nor a cancellation on open", async () => {
  const { client, ws, errors } = setup();
  await client.ask("first");
  client.interrupt();
  ws.open();
  assert.deepEqual(
    ws.sent.map((event) => event.type),
    ["session.update"],
  );
  assert.deepEqual(errors, []);
});

test("replacing a queued request keeps live audio and only the latest prompt, image and controls", async () => {
  const frames = ["first", "latest"];
  const { client, ws, errors } = setup({
    frame: async () => frames.shift(),
    observe: async (frame) => "controls for " + frame,
  });
  client.audio(Uint8Array.of(1, 2));
  await client.ask("first request");
  client.audio(Uint8Array.of(3, 4));
  await client.ask("replacement");
  ws.open();
  assert.deepEqual(
    ws.sent.map((event) => event.type),
    [
      "session.update",
      "input_audio_buffer.append",
      "input_audio_buffer.append",
      "conversation.item.create",
      "response.create",
    ],
  );
  assert.deepEqual(
    ws.sent.slice(1, 3).map((event) => event.audio),
    ["AQI=", "AwQ="],
  );
  assert.deepEqual(ws.sent[3].item.content, [
    { type: "input_image", image_url: "latest" },
    { type: "input_text", text: "controls for latest" },
    { type: "input_text", text: "replacement" },
  ]);
  assert.equal(ws.sent[4].response.metadata.turn, "2");
  assert.deepEqual(errors, []);
});

test("a late capture failure cannot close a replacement voice turn", async () => {
  const capture = Promise.withResolvers();
  let frames = 0;
  const { ws, errors } = setup({
    frame: async () => (++frames === 2 ? capture.promise : "screen"),
  });
  ws.open();
  const speech = (event) =>
    ws.emit("message", JSON.stringify({ type: "input_audio_buffer." + event }));
  speech("speech_started");
  // Commit before the preview resolves, forcing a fresh capture.
  speech("committed");
  assert.equal(frames, 2);
  speech("speech_started");
  await tick();
  speech("committed");
  await tick();
  capture.reject(Error("Screen capture timed out."));
  await tick();
  assert.deepEqual(errors, []);
  assert.equal(ws.readyState, 1);
  assert.deepEqual(
    ws.sent
      .filter((e) => e.type === "response.create")
      .map((e) => e.response.metadata.turn),
    ["2"],
  );
});

test("a failed preview still closes the current voice turn", async () => {
  const { ws, errors } = setup({
    frame: async () => {
      throw Error("No screen");
    },
  });
  ws.open();
  ws.emit(
    "message",
    JSON.stringify({ type: "input_audio_buffer.speech_started" }),
  );
  await tick();
  assert.deepEqual(errors, ["No screen"]);
  assert.equal(ws.readyState, 3);
});

test("error event without nested error payload fails cleanly", async () => {
  const { client, ws, errors, done, acted } = setup();
  ws.open();
  await client.receive({ type: "error" });
  assert.equal(errors.length, 1);
  assert.ok(errors[0]);
  assert.deepEqual(done, []);
  assert.deepEqual(acted, []);
});

test("response.done rejects missing or non-array output without calling done or act", async () => {
  for (const response of [
    { metadata: { turn: "1" }, status: "completed" },
    { metadata: { turn: "1" }, status: "completed", output: null },
    { metadata: { turn: "1" }, status: "completed", output: {} },
    { metadata: { turn: "1" }, status: "completed", output: [null] },
  ]) {
    const { client, ws, done, acted } = setup();
    ws.open();
    await client.ask("Hi");
    await assert.rejects(
      client.receive({ type: "response.done", response }),
      /Invalid OpenAI Realtime response/,
    );
    assert.deepEqual(done, []);
    assert.deepEqual(acted, []);
  }

  const viaSocket = setup();
  viaSocket.ws.open();
  await viaSocket.client.ask("Hi");
  viaSocket.ws.emit(
    "message",
    Buffer.from(
      JSON.stringify({
        type: "response.done",
        response: { metadata: { turn: "1" }, status: "completed" },
      }),
    ),
  );
  await new Promise((r) => setImmediate(r));
  assert.equal(viaSocket.errors.length, 1);
  assert.match(viaSocket.errors[0], /Invalid OpenAI Realtime response/);
  assert.deepEqual(viaSocket.done, []);
  assert.deepEqual(viaSocket.acted, []);
});

test("response.done completes normally for valid text-only responses", async () => {
  const { client, ws, done, errors, acted } = setup();
  ws.open();
  await client.ask("Hi");
  await client.receive({
    type: "response.created",
    response: { id: "r1", metadata: { turn: "1" } },
  });
  await client.receive({
    type: "response.output_text.delta",
    response_id: "r1",
    delta: "All set.",
  });
  await client.receive({
    type: "response.done",
    response: {
      metadata: { turn: "1" },
      status: "completed",
      output: [{ type: "message", role: "assistant" }],
    },
  });
  assert.deepEqual(done, ["All set."]);
  assert.deepEqual(errors, []);
  assert.deepEqual(acted, []);
});

test("malformed function_call arguments surface a clean tool error", async () => {
  const { client, ws } = setup();
  ws.open();
  await client.ask("Hi");
  await assert.rejects(
    client.receive({
      type: "response.done",
      response: {
        metadata: { turn: "1" },
        status: "completed",
        output: [
          {
            type: "function_call",
            name: "desktop",
            arguments: "null",
            call_id: "c1",
          },
        ],
      },
    }),
    /Expected 1–8 actions/,
  );
});

test("an invalid later tool cannot leak its arguments or run a partial batch", async () => {
  const { client, ws, done, acted } = setup();
  ws.open();
  await client.ask("Go down");
  const call = {
    type: "function_call",
    name: "desktop",
    call_id: "one",
    arguments: JSON.stringify({ steps: [{ action: "scroll", dy: 200 }] }),
  };
  await assert.rejects(
    client.receive({
      type: "response.done",
      response: {
        metadata: { turn: "1" },
        status: "completed",
        output: [
          call,
          { ...call, call_id: "two", arguments: "private, broken JSON" },
        ],
      },
    }),
    { message: "Invalid tool arguments from OpenAI." },
  );
  assert.deepEqual(acted, []);
  assert.deepEqual(done, []);
});

test("Realtime connection failures use fixed messages without upstream text", () => {
  const { translate } = require("../app/i18n");
  const unreachable =
    "Could not reach OpenAI Realtime. Check your network or proxy settings.";
  const certificate =
    "Could not verify the OpenAI Realtime server certificate. Check your device clock or contact your network administrator.";
  const failed = "OpenAI Realtime connection failed. Try again.";
  const unavailable =
    "OpenAI Realtime is temporarily unavailable. Try again shortly.";
  for (const locale of ["en", "ko", "zh-Hans", "zh-Hant"]) {
    const tr = (text) => translate(locale, text);
    for (const [status, message] of [
      [401, "Check your OpenAI API key."],
      [403, "Check your OpenAI API key and access to this Realtime model."],
      [
        429,
        "OpenAI rate limit or quota reached. Check your usage and try again.",
      ],
      [500, unavailable],
      [503, unavailable],
      [404, "OpenAI Realtime refused the connection."],
    ]) {
      const { ws, errors } = setup({ tr });
      let resumed = false;
      ws.emit(
        "unexpected-response",
        {},
        { statusCode: status, resume: () => (resumed = true) },
      );
      ws.emit("error", Error("Unexpected server response: " + status));
      ws.emit("close");
      assert.ok(resumed);
      assert.deepEqual(errors, [tr(message)]);
      if (locale !== "en") assert.notEqual(tr(message), message);
    }
    for (const [error, message] of [
      [
        { code: "ENOTFOUND" },
        "Could not resolve OpenAI Realtime. Check your network and DNS.",
      ],
      [{ code: "ECONNREFUSED" }, unreachable],
      [{ code: "ECONNRESET" }, unreachable],
      [{ code: "EHOSTUNREACH" }, unreachable],
      [{ code: "CERT_HAS_EXPIRED" }, certificate],
      [{ code: "ERR_TLS_CERT_ALTNAME_INVALID" }, certificate],
      [
        { message: "Opening handshake has timed out" },
        "OpenAI Realtime connection timed out. Try again.",
      ],
      [{ code: "CERT_UNKNOWN" }, failed],
      [{}, failed],
    ]) {
      const { ws, errors } = setup({ tr });
      ws.emit(
        "error",
        Object.assign(
          Error(error.message ?? "connect 192.0.2.1:443 api.openai.com"),
          error,
        ),
      );
      assert.deepEqual(errors, [tr(message)]);
      if (locale !== "en") assert.notEqual(tr(message), message);
    }
  }
});

test("local speech interrupts once, keeps streaming, and discards late calls", async (t) => {
  const { client, ws, acted } = setup();
  t.after(() => client.close());
  ws.open();
  await client.ask("Click");
  const g = client.generation,
    push = (n) => {
      for (let i = 0; i < n; i++) client.audio(Buffer.alloc(960, 8));
    };
  push(3);
  assert.equal(client.generation, g);
  client.audio(Buffer.alloc(960));
  push(3);
  assert.equal(client.generation, g);
  push(5);
  assert.equal(client.generation, g + 1);
  assert.equal(ws.sent.filter((x) => x.type === "response.cancel").length, 1);
  assert.equal(
    ws.sent.filter((x) => x.type === "input_audio_buffer.append").length,
    12,
  );
  await client.receive({
    type: "response.done",
    response: {
      metadata: { turn: String(g) },
      status: "completed",
      output: [
        {
          type: "function_call",
          name: "desktop",
          call_id: "late",
          arguments: JSON.stringify({ steps: [{ action: "scroll", dy: 200 }] }),
        },
      ],
    },
  });
  assert.deepEqual(acted, []);
});
test("speech after response.done cancels remaining desktop work", async (t) => {
  const { promise, resolve } = Promise.withResolvers();
  let count = 0;
  const { client, ws } = setup({
    act: async () => {
      count++;
      await promise;
    },
  });
  t.after(() => client.close());
  ws.open();
  await client.ask("two steps");
  const call = {
    type: "function_call",
    name: "desktop",
    arguments: JSON.stringify({ steps: [{ action: "scroll", dy: 200 }] }),
  };
  const done = client.receive({
    type: "response.done",
    response: {
      metadata: { turn: "1" },
      status: "completed",
      output: [
        { ...call, call_id: "one" },
        { ...call, call_id: "two" },
      ],
    },
  });
  await tick();
  assert.equal(count, 1);
  assert.equal(client.pending, false);
  for (let i = 0; i < 4; i++) client.audio(Buffer.alloc(960, 8));
  resolve();
  await done;
  assert.equal(count, 1);
  assert.equal(ws.sent.filter((x) => x.type === "response.create").length, 1);
});

test("a local pause cancels the entire Realtime tool batch but keeps the socket open", async () => {
  const { guardInput, InputPause } = require("../app/input-guard");
  let pauses = 0;
  const { client, ws, errors } = setup({
    act: () =>
      guardInput(
        new AbortController().signal,
        () => {
          throw new InputPause("keyboard");
        },
        () => {
          pauses++;
          client.interrupt();
        },
      ),
  });
  ws.open();
  await client.ask("first");
  const output = ["one", "two"].map((call_id) => ({
    type: "function_call",
    name: "desktop",
    call_id,
    arguments: JSON.stringify({ steps: [{ action: "type", text: "sample" }] }),
  }));
  await client.receive({
    type: "response.done",
    response: { metadata: { turn: "1" }, status: "completed", output },
  });
  assert.equal(pauses, 1);
  await client.ask("another question");
  assert.equal(ws.readyState, 1);
  assert.deepEqual(errors, []);
  client.close();
});

test("slow tools preserve setup ordering, cancellation and live catalog updates", async () => {
  for (const close of [false, true]) {
    const { catalog } = require("../app/driver-tools");
    const gate = Promise.withResolvers();
    const nativeCatalog = catalog(
      { available: true, connect: () => gate.promise },
      false,
      1,
    );
    const { client, ws } = setup({ nativeCatalog });
    ws.open();
    await client.ask("Discard me");
    client.interrupt();
    client.audio(Buffer.alloc(960));
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(
      ws.sent.map((m) => m.type),
      ["session.update", "input_audio_buffer.append"],
    );
    if (close) client.close();
    gate.resolve(
      new Map([["list_windows", { inputSchema: { properties: {} } }]]),
    );
    await tick();
    assert.equal(ws.sent.length, close ? 2 : 3);
    if (!close) {
      assert.equal(ws.sent.at(-1).type, "session.update");
      assert.deepEqual(
        ws.sent.at(-1).session.tools.map((t) => t.name),
        ["list_windows", "desktop"],
      );
      client.close();
    }
  }
});

test("identical images are reused only within the same Realtime turn", async () => {
  const { client, ws } = setup();
  ws.open();
  await client.ask("start");
  await client.respond(client.generation);
  await client.ask("new");
  const payloads = ws.sent
    .filter((x) => x.type === "conversation.item.create")
    .map((x) => x.item.content[0]);
  assert.deepEqual(
    payloads.map((p) => p.type),
    ["input_image", "input_text", "input_image"],
  );
  assert.match(payloads[1].text, /unchanged/);
  client.close();
});

test("Realtime skips sibling inputs when the target needs a fresh image and flags empty follow-up", async () => {
  const deferred = [];
  const { client, ws, acted, done } = setup({
    needsScreen: () => true,
    defer: (steps) => deferred.push(steps),
  });
  ws.open();
  await client.ask("Review the screen");
  const output = ["first", "second"].map((call_id) => ({
    type: "function_call",
    name: "desktop",
    call_id,
    arguments: JSON.stringify({ steps: [{ action: "click", x: 500, y: 500 }] }),
  }));
  const finish = (output) =>
    client.receive({
      type: "response.done",
      response: { metadata: { turn: "1" }, status: "completed", output },
    });
  await finish(output);
  assert.equal(acted.length, 1);
  const results = ws.sent.filter(
    (m) => m.item?.type === "function_call_output",
  );
  assert.equal(results.length, 2);
  assert.match(results[1].item.output, /Not executed/);
  assert.deepEqual(deferred, [JSON.parse(output[1].arguments).steps]);
  await finish([]);
  assert.match(done.at(-1), /No final confirmation/);
  client.close();
});

test("idle live connection can recover once without replaying audio or old callbacks", async () => {
  const events = [];
  const { client, ws, errors, acted } = setup({
    connectionStatus: (text) => events.push(text),
  });
  ws.open();
  const ready = (socket) =>
    socket.emit("message", JSON.stringify({ type: "session.updated" }));
  ready(ws);
  client.audio(Buffer.alloc(960));
  ws.emit("error", { code: "ECONNRESET" });
  const replacement = client.ws;
  assert.notEqual(ws, replacement);
  ws.emit("close", 1006);
  ws.emit("message", "bad");
  client.audio(Buffer.alloc(960));
  replacement.open();
  ready(replacement);
  assert.deepEqual(
    replacement.sent.map((x) => x.type),
    ["session.update"],
  );
  assert.equal(events.length, 2);
  assert.deepEqual(acted, []);
  assert.deepEqual(errors, []);
  replacement.emit("close", 1006);
  assert.equal(errors.length, 1);
  assert(client.closed);
});
test("no Live reconnection in a pending response, during speech or on a denied session", async () => {
  for (const reason of ["pending", "speech", "denied", "review"]) {
    const { client, ws, errors } = setup({
      canReconnect: () => reason !== "review",
    });
    ws.open();
    ws.emit("message", JSON.stringify({ type: "session.updated" }));
    client.audio(Buffer.alloc(960));
    if (reason === "pending") await client.ask("test");
    if (reason === "speech") client.speaking = 0;
    ws.emit("close", reason === "denied" ? 1008 : 1006);
    assert.equal(client.ws, ws);
    assert.equal(errors.length, 1);
  }
});

test("Realtime rejects malformed shortcuts before dispatch and returns tool feedback", async () => {
  const { client, ws, acted } = setup();
  ws.open();
  await client.ask("Select");
  await client.receive({
    type: "response.done",
    response: {
      metadata: { turn: "1" },
      status: "completed",
      output: ["enter", "ctrl+private-key"].map((text, i) => ({
        type: "function_call",
        name: "desktop",
        call_id: "keys" + i,
        arguments: JSON.stringify({ steps: [{ action: "press", text }] }),
      })),
    },
  });
  assert.deepEqual(acted, []);
  const replies = ws.sent.filter(
    (m) => m.item?.type === "function_call_output",
  );
  assert.equal(replies.length, 2);
  for (const m of replies) assert.match(m.item.output, /Invalid press/);
  client.close();
});

test("starting a typed continuation in a live session keeps the newly restored task", async () => {
  let cancellations = 0;
  const { client, ws } = setup({ cancel: () => cancellations++ });
  ws.open();
  await client.ask("Start");
  client.interrupt();
  assert.equal(cancellations, 1);
  await client.ask("Continue the unfinished work");
  assert.equal(cancellations, 1);
  client.interrupt();
  assert.equal(cancellations, 2);
  client.close();
});

test("Realtime can visit a drawing app and drag on the new screen without a browser session", async () => {
  const { catalog } = require("../app/driver-tools");
  const { guideFor } = require("../app/cua-actions");
  const nativeCatalog = catalog({
    available: true,
    connect: async () =>
      new Map(
        ["get_browser_state", "browser_click", "browser_prepare"].map(
          (name) => [
            name,
            { inputSchema: { properties: { pid: {}, window_id: {} } } },
          ],
        ),
      ),
  });
  const frames = ["AA==", "AQ==", "Ag=="].map(
    (bytes) => "data:image/jpeg;base64," + bytes,
  );
  let frame = 0;
  const { client, ws, acted, errors } = setup({
    model: "gpt-realtime-2.1",
    nativeCatalog,
    preferences: guideFor("automatic"),
    frame: async () => frames[frame++],
  });
  ws.open();
  await client.ask("Open Excalidraw and draw a line");
  await tick();
  const { session } = ws.sent.find((m) => m.type === "session.update");
  assert.deepEqual(
    session.tools.map((t) => t.name),
    ["desktop"],
  );
  assert.match(session.instructions, /desktop clicks, drags and typing/);
  const visit = { action: "visit", text: "https://excalidraw.com/" };
  const drag = { action: "drag", x: 230, y: 340, toX: 470, toY: 560 };
  for (const step of [visit, drag]) {
    await client.receive({
      type: "response.done",
      response: {
        metadata: { turn: "1" },
        status: "completed",
        output: [
          {
            type: "function_call",
            name: "desktop",
            call_id: step.action,
            arguments: JSON.stringify({ steps: [step] }),
          },
        ],
      },
    });
  }
  assert.deepEqual(acted, [[visit], [drag]]);
  assert.deepEqual(
    ws.sent
      .filter((m) => m.item?.type === "message")
      .map((m) => m.item.content[0].image_url),
    frames,
  );
  assert.deepEqual(errors, []);
  client.close();
});

test("Realtime sends a fresh full image after an inconclusive drag and accepts a different next step", async () => {
  const { Guard } = require("../app/controls/guard");
  const { Journal } = require("../app/tasks");
  const { nextStep } = require("../app/workspace");
  const { turnOutcome } = require("../app/turn-result");
  const journal = new Journal();
  const task = journal.start("api");
  let reads = 0;
  const guard = new Guard({
    access: { close() {} },
    bounds: () => null,
    delay: async () => {},
    patchMatches: (before, after) => before === after,
    read: async () => (++reads <= 4 ? "same" : "updated"),
  });
  const { client, ws } = setup({
    frame: () => guard.capture(() => guard.takeFrame() || guard.read(true)),
    needsScreen: () => guard.resultPending,
    observe: async (frame) => {
      await guard.observe(frame);
      return nextStep(task);
    },
    act: async ([step]) => {
      const entry = journal.step(step);
      const note = await guard.after(step, false, true);
      entry.state = guard.unverified ? "Unconfirmed" : "Sent";
      return note;
    },
  });
  ws.open();
  await client.ask("Work on two items");
  const propose = (call_id, step) =>
    client.receive({
      type: "response.done",
      response: {
        metadata: { turn: "1" },
        status: "completed",
        output: [
          {
            type: "function_call",
            name: "desktop",
            call_id,
            arguments: JSON.stringify({ steps: [step] }),
          },
        ],
      },
    });
  await propose("drag", { action: "drag", x: 200, y: 300, toX: 800, toY: 300 });
  assert.equal(reads, 4);
  const views = () =>
    ws.sent
      .filter((x) => x.item?.type === "message")
      .map((x) => x.item.content);
  assert.deepEqual(views()[1][0], { type: "input_image", image_url: "same" });
  assert.match(
    views()[1][1].text,
    /drag Unconfirmed.*Continue independent work/,
  );
  await propose("next", { action: "click", x: 600, y: 100 });
  assert.equal(views()[2][0].image_url, "updated");
  assert.deepEqual(
    task.steps.map((s) => s.state),
    ["Unconfirmed", "Sent"],
  );
  assert.equal(turnOutcome(task, guard.resultPending).status, "Check result");
  client.close();
  guard.reset();
});
test("transport loss during a Live tool marks a recoverable interruption and ignores late replies", async () => {
  for (const code of [1006, 1008]) {
    const late = Promise.withResolvers(),
      errors = [];
    const { client, ws } = setup({
      act: () => late.promise,
      error: (_, lost) => errors.push(lost),
    });
    ws.open();
    await client.ask("Finish the draft");
    const work = client.receive({
      type: "response.done",
      response: {
        metadata: { turn: "1" },
        status: "completed",
        output: [
          {
            type: "function_call",
            name: "desktop",
            call_id: "first",
            arguments: JSON.stringify({
              steps: [{ action: "click", x: 100, y: 100 }],
            }),
          },
        ],
      },
    });
    await tick();
    ws.emit("close", code);
    const count = ws.sent.length;
    late.resolve("late");
    await work;
    assert.deepEqual(errors, [code === 1006]);
    assert.equal(ws.sent.length, count);
    assert.deepEqual(client.queue, []);
  }
});
