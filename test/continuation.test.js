const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Continuation, checkpoint, prompt } = require("../app/continuation");
const { Recovery } = require("../app/tasks");
const scope = { pid: 234, window_id: 57 };
const task = {
  provider: "chatgpt",
  steps: [
    { action: "click", state: "Sent", text: "private", x: 953 },
    { action: "type", state: "Skipped" },
  ],
  remaining: ["type"],
};
const goal = "Complete my draft";
test("Continue passes only the goal and execution evidence to a new turn and preserves duplicate protection", () => {
  const messages = [];
  const ticket = new Continuation((id) => messages.push(id));
  const recovery = new Recovery();
  const click = { action: "click", x: 953, y: 110 };
  recovery.protect([click]);
  ticket.offer(checkpoint(task, goal, "chatgpt", scope, recovery));
  assert.deepEqual(messages, [1]);
  const next = ticket.take(1, true, "chatgpt", scope);
  assert.deepEqual(messages, [1, null]);
  assert.equal(ticket.take(1, true, "chatgpt", scope), undefined);
  assert.throws(() => next.recovery.assertFresh(click));
  const request = prompt(next);
  assert.match(request, /Complete my draft/);
  assert.match(request, /click Sent/);
  assert.match(request, /Not executed in the previous plan: type/);
  assert.doesNotMatch(request, /private|953|234/);
});
test("no continuation after denial, simulation, cancellation, stale click, provider or window changes", () => {
  for (const change of [
    { denied: true },
    { simulation: true },
    { provider: "local" },
    { provider: "mcp" },
  ])
    assert.equal(
      checkpoint(
        { ...task, ...change },
        goal,
        change.provider || "chatgpt",
        scope,
      ),
      undefined,
    );
  assert.equal(checkpoint(task, "", "chatgpt", scope), undefined);
  const c = new Continuation(() => {});
  const previous = checkpoint(task, goal, "chatgpt", scope);
  let id = 0;
  for (const args of [
    [false, "chatgpt", scope],
    [true, "gemini", scope],
    [true, "chatgpt", { ...scope }],
  ]) {
    c.offer(previous);
    assert.equal(c.take(++id, ...args), undefined);
    assert.equal(c.take(id, true, "chatgpt", scope), undefined);
  }
  c.offer(previous);
  c.clear();
  assert.equal(c.take(++id, true, "chatgpt", scope), undefined);
  c.offer(previous);
  c.offer(previous);
  assert.equal(c.take(++id, true, "chatgpt", scope), undefined);
  assert.equal(c.take(++id, true, "chatgpt", scope).goal, goal);
});
test("a suspended app cannot revive a ticket past its deadline", (t) => {
  const c = new Continuation(() => {});
  c.offer(checkpoint(task, goal, "chatgpt", scope));
  const later = Date.now() + 120001;
  t.mock.method(Date, "now", () => later);
  assert.equal(c.take(1, true, "chatgpt", scope), undefined);
});

test("a transport loss seals dispatched input, including a partial native batch, without blocking unsent work", () => {
  const recovery = new Recovery();
  const press = { action: "press", text: "enter" };
  const click = { action: "click", x: 300, y: 400 };
  const type = { action: "type", text: "private" };
  recovery.remember({ state: "Sent" }, click);
  recovery.remember({ state: "Dispatching" }, type);
  recovery.remember({ state: "Skipped" }, press);
  const batch = (...steps) => ({
    action: "cua",
    text: JSON.stringify({
      tool: "run_steps",
      arguments: { pid: 7, window_id: 9, steps },
    }),
  });
  const first = { tool: "click", args: { name: "First" } },
    second = { tool: "click", args: { name: "Second" } };
  recovery.remember(
    { state: "Unconfirmed", sequence: { attempted: 1 } },
    batch(first, second),
  );
  const saved = checkpoint(task, goal, "chatgpt", scope, recovery);
  assert(saved.recovery.resuming);
  for (const s of [click, type, batch(first)])
    assert.throws(() => saved.recovery.assertFresh(s), {
      code: "ALREADY_SENT",
    });
  for (const s of [press, batch(second), { ...type, text: "different" }])
    saved.recovery.assertFresh(s);
  assert.doesNotMatch(prompt(saved), /private|enter|First/);
});
