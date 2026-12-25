const test = require("node:test");
const assert = require("node:assert/strict");
const { Journal, Recovery } = require("../app/tasks");
const { turnOutcome } = require("../app/turn-result");
const { Guard } = require("../app/controls/guard");
const { planNotice, nextStep } = require("../app/workspace");
const { checkpoint, Continuation, prompt } = require("../app/continuation");
const { plan } = require("../app/driver-tools");

const type = { action: "type", text: "private draft" };
const click = { action: "click", x: 123, y: 456 };
const press = { action: "press", text: "enter" };
const native = (tool, args = {}) => ({
  action: "cua",
  text: JSON.stringify({ tool, arguments: args }),
});
const batch = (...steps) =>
  native("run_steps", { pid: 102, window_id: 507, steps });
function record(journal, step, state, details) {
  const task = journal.active;
  const start = task.steps.length;
  Object.assign(journal.step(step), { state }, details);
  journal.checkpoint(task, start, [step]);
}
const outcome = (task) => turnOutcome(task, false);

test("refocusing, reading and unrelated edits cannot complete a blocked draft", () => {
  const journal = new Journal();
  const task = journal.start("chatgpt");
  const reason = "Focused field changed";
  record(journal, type, "Replanning", { reason });
  for (const [step, state] of [
    [{ action: "wait" }, "Waited"],
    [click, "Sent"],
    [native("verify_state"), "Verified"],
    [native("get_window_state"), "Sent"],
    [{ action: "type", text: "search" }, "Sent"],
    [native("set_value", { value: type.text }), "Verified"],
  ]) {
    record(journal, step, state);
    assert.deepEqual(task.remaining, ["type"]);
    assert.equal(outcome(task).status, "Check result");
    assert.match(planNotice(task), /Focused field changed.*type/);
  }
  assert.match(nextStep(task), /Not executed.*type/);
  record(journal, native("type_text", { text: type.text }), "Sent");
  assert.equal(task.remaining, undefined);
  assert.equal(outcome(task).accepted, false);
  assert.match(outcome(task).uncertain, /target changed/);
  record(journal, native("get_window_state"), "Sent");
  assert.equal(outcome(task).accepted, false);
  record(journal, native("verify_state"), "Verified");
  assert.equal(outcome(task).accepted, true);
  assert.match(nextStep(task), /every part of the original request/);
  assert.doesNotMatch(
    JSON.stringify(journal),
    /private draft|search|"x":|"y":/,
  );
});

test("one observation after a recovered dispatch cannot cover a later input or task", async () => {
  const journal = new Journal();
  const task = journal.start("gemini");
  const guard = new Guard({ access: { close() {} }, bounds: () => null });
  journal.defer([type, press]);
  record(journal, type, "Sent");
  const earlier = await guard.capture(
    async () => "old",
    undefined,
    journal.observation(),
  );
  record(journal, press, "Sent");
  await guard.observe(earlier);
  assert.equal(outcome(task).accepted, false);
  await guard.observe("");
  assert.equal(outcome(task).accepted, false);
  const current = await guard.capture(
    async () => "new",
    undefined,
    journal.observation(),
  );
  await guard.observe(current);
  assert.equal(outcome(task).accepted, true);
  journal.defer([type]);
  record(journal, type, "Sent");
  const late = journal.observation();
  const other = journal.start("gemini");
  journal.defer([type]);
  record(journal, type, "Sent");
  late();
  assert.equal(outcome(other).accepted, false);
});

test("repeated rejected plans stay redacted and consume repeated actions one at a time", () => {
  const j = new Journal();
  const task = j.start("custom");
  for (let i = 0; i < 3; i++) {
    const proposal = plan(
      undefined,
      "desktop",
      { steps: [click, type, press, press] },
      (steps) => j.defer(steps),
    );
    assert.match(proposal.feedback, /No actions ran/);
    assert.equal(proposal.steps, undefined);
    assert.deepEqual(task.remaining, ["click", "type", "press", "press"]);
  }
  assert.equal(task.steps.length, 0);
  record(j, { ...click, x: 900 }, "Sent");
  record(j, press, "Verified");
  assert.deepEqual(task.remaining, ["type", "press"]);
  record(j, type, "Skipped");
  assert.deepEqual(task.remaining, ["type", "press"]);
  record(j, type, "Verified");
  assert.deepEqual(task.remaining, ["press"]);
  record(j, press, "Verified");
  assert.equal(task.remaining, undefined);
  assert.doesNotMatch(JSON.stringify(j), /private draft|enter/);
});

test("Continue restores unresolved work and keeps the original history immutable", () => {
  const journal = new Journal();
  const task = journal.start("chatgpt");
  const continuation = new Continuation(() => {});
  record(journal, type, "Replanning");
  record(journal, press, "Skipped");
  const recovery = new Recovery();
  recovery.protect([click]);
  continuation.offer(
    checkpoint(
      task,
      "Complete the draft",
      "chatgpt",
      null,
      recovery,
      journal.pending,
    ),
  );
  journal.end("Check result");
  const previous = continuation.take(1, true, "chatgpt", null);
  assert.doesNotMatch(prompt(previous), /private draft|enter/);
  assert.throws(() => previous.recovery.assertFresh(click), {
    code: "ALREADY_SENT",
  });
  const resumed = journal.start("chatgpt", false, previous.pending);
  assert.equal(outcome(resumed).accepted, false);
  record(journal, click, "Sent");
  record(journal, type, "Verified");
  assert.deepEqual(resumed.remaining, ["press"]);
  assert.deepEqual(task.remaining, ["type", "press"]);
  record(journal, press, "Verified");
  assert.equal(outcome(resumed).accepted, true);
  const next = journal.start("chatgpt");
  assert.equal(next.remaining, undefined);
});

test("a partial native sequence preserves only its definitely unsent suffix", () => {
  const j = new Journal();
  const task = j.start("chatgpt");
  const steps = [
    { tool: "click", args: { name: "Edit" } },
    { tool: "type_text", args: { text: type.text } },
    { tool: "press_key", args: { key: "enter" } },
  ];
  const sequence = { sent: 1, attempted: 2, total: 3, checked: false };
  const recovery = new Recovery();
  recovery.partial(batch(...steps), sequence);
  record(j, batch(...steps), "Unconfirmed", { sequence });
  assert.deepEqual(task.remaining, ["press"]);
  assert.throws(() => recovery.assertFresh(batch(steps[1])), {
    code: "ALREADY_SENT",
  });
  record(j, native("verify_state"), "Verified");
  assert.equal(outcome(task).accepted, false);
  assert.deepEqual(task.remaining, ["press"]);
  record(j, batch(steps[2]), "Verified", {
    sequence: { sent: 1, total: 1, checked: true },
  });
  assert.equal(outcome(task).accepted, true);
  assert.doesNotMatch(JSON.stringify(j), /private draft|Edit|enter/);
});

test("uncertain delivery is never presented as an instruction to type again", () => {
  const j = new Journal();
  const task = j.start("chatgpt");
  record(j, type, "Replanning");
  record(j, type, "Unconfirmed");
  record(j, click, "Sent");
  assert.equal(task.remaining, undefined);
  assert.equal(planNotice(task), "");
  assert.equal(outcome(task).accepted, false);
  assert.match(outcome(task).uncertain, /without repeating/);
});

test("discarded reads and invalid nested names don't become required input", () => {
  const j = new Journal();
  const task = j.start("custom");
  j.defer([
    native("list_windows"),
    native("get_window_state"),
    { action: "wait" },
  ]);
  assert.equal(task.remaining, undefined);
  const steps = [
    { tool: "private_token", args: {} },
    { tool: "press_key", args: { key: "Return" } },
  ];
  record(j, batch(...steps), "Skipped");
  assert.deepEqual(task.remaining, ["press"]);
  assert.doesNotMatch(JSON.stringify(j), /private_token|Return/);
  record(j, press, "Verified");
  assert.equal(outcome(task).accepted, true);
});

test("a protected native duplicate does not turn back into a pending edit", () => {
  const j = new Journal();
  const task = j.start("gemini");
  const input = native("type_text", { text: type.text });
  j.defer([type, press]);
  record(j, input, "Duplicate skipped");
  assert.deepEqual(task.remaining, ["press"]);
  record(j, press, "Verified");
  assert.equal(task.remaining, undefined);
  assert.equal(outcome(task).accepted, false);
  assert.match(outcome(task).uncertain, /without repeating/);
});

test("invalid coordinates leave a redacted action pending until a corrected call", () => {
  const j = new Journal();
  const task = j.start("vercel");
  const invalid = { action: "scroll", x: 200, y: 1200, dy: 250 };
  const proposal = plan(undefined, "desktop", { steps: [invalid] }, (steps) => {
    assert.deepEqual(steps, [{ action: "scroll" }]);
    j.defer(steps);
  });
  assert.match(proposal.feedback, /No actions ran/);
  record(j, click, "Sent");
  assert.deepEqual(task.remaining, ["scroll"]);
  assert.equal(outcome(task).accepted, false);
  record(j, { ...invalid, y: 400 }, "Sent");
  assert.equal(outcome(task).accepted, false);
  j.observation()();
  assert.equal(outcome(task).accepted, true);
});

test("a recovered target with no known suffix still needs a check across Continue", () => {
  const j = new Journal();
  const task = j.start("chatgpt");
  record(j, click, "Replanning");
  record(j, { action: "wait" }, "Waited");
  record(j, native("verify_state"), "Verified");
  record(j, native("click", { element_token: "private" }), "Sent", {
    observedChange: true,
  });
  j.observation()?.();
  record(j, native("get_window_state"), "Sent");
  assert.equal(task.remaining, undefined);
  assert.equal(outcome(task).status, "Check result");
  assert.match(nextStep(task), /verify_state/);
  const previous = checkpoint(
    task,
    "Set the project to Ready",
    "chatgpt",
    null,
    new Recovery(),
    j.pending,
  );
  assert.match(prompt(previous), /verify_state/);
  assert.doesNotMatch(prompt(previous), /private/);
  j.end("Check result");
  const resumed = j.start("chatgpt", false, previous.pending);
  assert.equal(outcome(resumed).accepted, false);
  record(j, native("verify_state"), "Unconfirmed");
  record(j, { action: "wait" }, "Waited");
  assert.equal(outcome(resumed).accepted, false);
  record(j, batch({ tool: "click", args: { name: "Ready" } }), "Verified", {
    sequence: { checked: true, total: 1, sent: 1 },
  });
  assert.equal(outcome(resumed).accepted, true);
  assert.equal(outcome(task).accepted, false);
  assert.equal(outcome(j.start("chatgpt")).accepted, true);
});

test("an interrupted dispatch needs a result check without inventing a moved target", () => {
  const j = new Journal();
  const task = j.start("chatgpt");
  const dispatch = j.step(click);
  j.dispatch(dispatch);
  const previous = checkpoint(
    task,
    "Update the draft",
    "chatgpt",
    null,
    new Recovery(),
    j.pending,
  );
  j.end("Stopped");
  const resumed = j.start("chatgpt", false, previous.pending);
  assert.match(nextStep(resumed), /interrupted after dispatch/);
  assert.doesNotMatch(nextStep(resumed), /target moved/);
  record(j, native("get_window_state"), "Sent");
  assert.equal(outcome(resumed).accepted, false);
  record(j, native("verify_state"), "Verified");
  assert.equal(outcome(resumed).accepted, true);
});

test("a plain key cannot complete a pending shortcut or vice versa", () => {
  const j = new Journal();
  const task = j.start("custom");
  const shortcut = {
    tool: "press_key",
    args: { key: "enter", modifiers: ["ctrl", "shift"] },
  };
  j.defer([batch(shortcut)]);
  record(j, press, "Sent");
  assert.deepEqual(task.remaining, ["press"]);
  record(j, { action: "press", text: "ctrl+shift+enter" }, "Sent");
  assert.equal(task.remaining, undefined);
  j.defer([press]);
  record(j, native("press_key", shortcut.args), "Sent");
  assert.deepEqual(task.remaining, ["press"]);
});

test("a buttonless move or an alternate click cannot retire a pending left click", () => {
  const j = new Journal();
  const task = j.start("custom");
  j.defer([click]);
  for (const args of [{ button: "none" }, { button: "right" }, { count: 2 }]) {
    record(j, native("click", args), "Sent");
    assert.deepEqual(task.remaining, ["click"]);
  }
  record(j, native("click", { button: "left" }), "Sent");
  assert.equal(task.remaining, undefined);
});
