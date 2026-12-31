// Keep a single private checkpoint briefly in memory. The renderer gets
// a ticket, never the request, an executable tail or an approval.
const { nextStep } = require("./workspace");
class Continuation {
  #pending;
  #timer;
  #ticket = 0;
  constructor(show) {
    this.show = show;
  }
  clear() {
    clearTimeout(this.#timer);
    const previous = this.#pending;
    this.#pending = null;
    if (previous) this.show(null);
  }
  offer(previous) {
    this.clear();
    if (!previous) return;
    this.#pending = {
      ...previous,
      id: ++this.#ticket,
      expires: Date.now() + 120000,
    };
    this.#timer = setTimeout(() => this.clear(), 120000);
    this.#timer.unref();
    this.show(this.#ticket);
  }
  take(id, resume, provider, scope) {
    const previous = this.#pending;
    if (!previous || previous.id !== id) return;
    this.clear();
    if (
      resume === true &&
      Date.now() < previous.expires &&
      previous.scope === scope &&
      previous.provider === provider
    )
      return previous;
  }
}
function checkpoint(task, goal, provider, scope, recovery, pending) {
  if (
    !task ||
    !goal ||
    task.simulation ||
    task.provider !== provider ||
    ["local", "mcp"].includes(task.provider) ||
    task.denied ||
    goal.length > 8000
  )
    return;
  pending?.interrupt(task);
  return {
    attemptId: task.attemptId,
    goal,
    provider,
    scope,
    recovery: recovery?.preserve(),
    pending,
    evidence: nextStep(task),
  };
}
function prompt(previous) {
  return [
    "Continue only the unfinished part of the original request. Inspect the current view first. Never replay dispatched input or assume it worked. If the result is unclear, ask before repeating anything.",
    previous.evidence,
    "Original request: " + JSON.stringify(previous.goal),
  ]
    .filter(Boolean)
    .join("\n");
}
module.exports = { Continuation, checkpoint, prompt };
