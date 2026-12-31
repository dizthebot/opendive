// Keep a bounded, in-memory audit trail of individual attempts. Never
// retain arguments, window identifiers, prompts, screenshots or replies.
const { randomUUID } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { PendingPlan, batchInputs, observationTool } = require("./pending-plan");
const { InputPause } = require("./input-guard");
const { setTimeout: delay } = require("node:timers/promises");

function preview(steps) {
  return [
    "**Simulation · Nothing executed**",
    ...steps.map((s, i) => {
      const at =
        Number.isFinite(s.x) && Number.isFinite(s.y)
          ? " at " +
            (s.x / 10).toFixed(1) +
            "% across, " +
            (s.y / 10).toFixed(1) +
            "% down"
          : "";
      const detail =
        s.action === "drag"
          ? " to " + s.toX / 10 + "%, " + s.toY / 10 + "%"
          : s.action === "type"
            ? " · " + [...s.text].length + " characters"
            : s.action === "scroll"
              ? s.dy < 0
                ? " up"
                : " down"
              : ["open", "launch", "visit", "press"].includes(s.action)
                ? " · " +
                  s.text.replace(/[^\p{L}\p{N} .+-]/gu, " ").slice(0, 70)
                : s.action === "cua"
                  ? " · " + toolName(s)
                  : "";
      return i + 1 + ". " + s.action.replaceAll("_", " ") + at + detail;
    }),
  ].join("\n");
}
function toolName(step) {
  try {
    const { tool: name, arguments: args = {} } = JSON.parse(step.text);
    if (name === "apps" && args.focus) return "bring_to_front";
    if (name === "computer" && !Object.hasOwn(args, "actions"))
      return "computer_read";
    return /^[a-z_]{1,60}$/.test(name) ? name : "native tool";
  } catch {
    return "native tool";
  }
}
// Never persist the raw provider or driver message. It can contain a
// transcript, a local path or the subject of a request.
function stopReason(message) {
  if (message === require("./turn-result").limitMessage)
    return "Stopped · Action limit";
  if (!message) return "Cancelled";
  if (String(message).startsWith("Background window"))
    return "Stopped · Background";
  if (
    /^(?:Unsupported app|No exact app match|Use an installed app name|Use a website homepage|Multiple matches)/i.test(
      message,
    )
  )
    return "Stopped · Destination";
  if (message === "Paused · Keyboard input detected")
    return "Stopped · Keyboard";
  if (message === "Paused · Release the shortcut and try again.")
    return "Stopped · Held key";
  if (/^Cua Driver/i.test(message)) return "Stopped · Driver";
  if (
    /^(?:Paused|The active window|The target|Waiting for a foreground|Focus the intended)/i.test(
      message,
    )
  )
    return "Stopped · Input check";
  if (
    /^(?:Google |Gemini Live|OpenRouter|ChatGPT|OpenAI|Connection)/i.test(
      message,
    )
  )
    return "Stopped · Provider";
  return "Stopped";
}
class Journal {
  entries = [];
  active = null;
  start(provider, simulation = false, pending = new PendingPlan()) {
    this.end("Interrupted");
    this.active = {
      taskId: randomUUID(),
      attemptId: randomUUID(),
      provider,
      simulation,
      at: Date.now(),
      steps: [],
      status: "Running",
      tokens: null,
      usd: null,
    };
    this.pending = pending;
    pending.publish(this.active);
    this.entries.unshift(this.active);
    this.entries.length = Math.min(50, this.entries.length);
    return this.active;
  }
  // Only link after the caller accepts a continuation or correction. No
  // retained index: clearing history or starting unrelated work breaks the chain.
  linkAttempt(previousId) {
    const previous = this.entries[1];
    if (this.active && previous && previous.attemptId === previousId)
      this.active.taskId = previous.taskId;
  }
  clear() {
    this.entries = this.active ? [this.active] : [];
    if (this.active) this.active.taskId = randomUUID();
  }
  finishStep(entry) {
    const task = this.active;
    if (
      !entry ||
      !task ||
      task.steps.at(-1) !== entry ||
      entry.duration != null
    )
      return;
    entry.duration = Math.max(0, Date.now() - task.at - entry.ms);
  }
  dispatch(entry) {
    const task = this.active;
    if (!task || task.steps.at(-1) !== entry) return;
    const at = Date.now() - task.at;
    entry.checkMs = Math.max(0, at - entry.ms);
    task.firstDispatch ??= at;
    entry.state = "Dispatching";
  }
  step(s) {
    const task = this.active;
    if (!task) return;
    this.finishStep(task.steps.at(-1));
    const entry = {
      action: s.action === "cua" ? toolName(s) : s.action,
      ms: Date.now() - task.at,
      state: "Checking",
    };
    task.steps.push(entry);
    return entry;
  }
  // Providers can discard calls before dispatch, including multiple
  // otherwise valid actions proposed against a single observation.
  defer(steps) {
    if (this.active && !this.active.simulation)
      this.pending.record(this.active, steps, []);
  }
  // Bind a view to the task and action that preceded its capture. A late
  // image from an interrupted request cannot acknowledge a newer dispatch.
  observation() {
    const task = this.active;
    if (!task?.awaitingReview) return;
    const count = task.steps.length;
    return () => {
      if (task === this.active && task.steps.length === count)
        delete task.awaitingReview;
    };
  }
  // A change of window or an uncertain result can cut a batch short.
  // Keep the abandoned suffix as evidence, never as an executable queue.
  checkpoint(task, start, plan) {
    if (!task || task !== this.active) return;
    const entries = task.steps.slice(start);
    const sent = entries.filter(
      (s) =>
        (s.state === "Verified" || s.state === "Sent") &&
        s.action !== "wait" &&
        !observationTool(s.action),
    );
    if (sent.some((s) => s.state === "Verified" || s.observedChange))
      task.observedBatches = (task.observedBatches ?? 0) + 1;
    this.pending.record(task, plan, entries);
  }
  usage(value) {
    const task = this.active;
    if (!task || !value) return;
    const tokens =
      value.total_tokens ?? value.totalTokens ?? value.totalTokenCount;
    if (Number.isSafeInteger(tokens) && tokens >= 0)
      task.tokens = (task.tokens ?? 0) + tokens;
    if (Number.isFinite(value.cost) && value.cost >= 0)
      task.usd = (task.usd ?? 0) + value.cost;
  }
  end(status) {
    if (!this.active) return;
    this.finishStep(this.active.steps.at(-1));
    for (const entry of this.active.steps) {
      if (entry.state === "Checking") entry.state = "Skipped";
      if (entry.state === "Dispatching") entry.state = "Unconfirmed";
    }
    // A reply after navigation says nothing about edits on the page. Describe
    // what was sent without inferring the user's goal from their words.
    const navigation = (step) =>
      ["visit", "browser_navigate"].includes(step.action);
    const { steps } = this.active;
    if (
      status === "Reply received" &&
      // A desktop visit invalidates the previous view. Its journal entry
      // remains Unconfirmed even after the next page has been observed.
      steps.some(
        (s) =>
          navigation(s) &&
          ["Sent", "Verified", "Unconfirmed"].includes(s.state),
      ) &&
      steps.every(
        (s) =>
          navigation(s) || s.action === "wait" || observationTool(s.action),
      )
    )
      status = "Navigation only";
    this.active.status = status;
    this.active.elapsed = Date.now() - this.active.at;
    this.active = null;
    this.pending = null;
  }
}
// Keep private context only for an explicit edit of the currently running goal.
function revise(goal, correction, steps) {
  const dispatched = steps
    .filter((s) =>
      ["Sent", "Verified", "Dispatching", "Unconfirmed"].includes(s.state),
    )
    .map((s) => s.action);
  return [
    "Revise the current task. The latest instruction takes priority. Inspect the current screen before acting. Never repeat an input already sent. Ask if its outcome is uncertain.",
    "Original request: " + goal,
    "Previously dispatched actions: " + (dispatched.join(", ") || "none"),
    "Latest instruction: " + correction,
  ].join("\n");
}
// A spoken correction is scoped to the very next utterance of this session.
// Never infer continuation from a partial transcript, or from a new command.
function voiceRevision(goal, steps, now = Date.now) {
  if (!goal || goal.length > 4000) return;
  const expires = now() + 30000;
  const actions = steps.map(({ action, state }) => ({ action, state }));
  let used = false;
  return (text) => {
    if (used) return text;
    used = true;
    if (
      now() > expires ||
      !/^(?:non|plut[oô]t|finalement|en fait|à la place|je voulais dire|je me suis tromp[ée]e?|corrige ça|garde le reste|attends?|rectification|je voulais dire plutôt|remplace ça par|wait|hold on|correction|scratch that|actually|instead|no|i meant|i mean|change that to|make that|keep the rest|mejor dicho|en realidad|ich meinte|stattdessen)[,.:!?\s–—-]+\S/iu.test(
        text.trim(),
      )
    )
      return text;
    // A standalone stop must never expand into the previous task.
    if (
      /^(?:non|no|attends?|wait|hold on)[,.:!?\s–—-]+(?:stop|annule|annuler|arrête|arrete|cancel|never mind)\b/iu.test(
        text.trim(),
      )
    )
      return text;
    return revise(goal, text, actions);
  };
}
async function waitForIdle({ sample, check, signal, sleep = delay, active }) {
  // This gate permits observation only. A new action still needs a fresh
  // target and approval. Retain the long quiet period after any movement.
  signal.throwIfAborted();
  let anchor = await sample?.(),
    focus = active?.(),
    still = 0,
    disturbed = false;
  for (let i = 0; i < 32; i++) {
    signal.throwIfAborted();
    await sleep(disturbed ? 125 : 40, undefined, { signal });
    signal.throwIfAborted();
    const p = await sample?.();
    signal.throwIfAborted();
    await check();
    const current = active?.(),
      distance = sample ? Math.hypot(p.x - anchor.x, p.y - anchor.y) : 0;
    if (
      (active && (!current || current !== focus)) ||
      !Number.isFinite(distance) ||
      distance > 2
    ) {
      disturbed = true;
      still = 0;
      anchor = p;
      focus = current;
    } else if (++still === (disturbed ? 6 : 3)) return true;
  }
  return false;
}
// Do not forward raw driver errors, titles or typed input to the journal.
const reasons = {
  window: "Active window changed",
  focus: "No active window",
  display: "No keyboard target on the shared display",
  field: "Focused field changed",
  control: "Control changed",
  pixels: "Target appearance changed",
  disabled: "Control disabled",
  pointer: "Pointer moved",
  delivery: "Driver reported no input",
};
const beforeInput = (message, cause = "control") =>
  Object.assign(Error(message), {
    beforeInput: true,
    reason: Object.hasOwn(reasons, cause) ? reasons[cause] : reasons.control,
  });
// Keep partial input descriptions for the lifetime of this request only. A model may
// change checks, reorder keys or send a smaller batch after partial delivery.
function nativeInputs(step, limit, completed = 0) {
  if (step.action !== "cua") return [];
  let request;
  try {
    request = JSON.parse(step.text);
  } catch {
    return [];
  }
  const { tool, arguments: args = {} } = request ?? {};
  if (tool === "computer")
    return (
      require("./pending-plan")
        .liveInputs(args)
        .slice(0, limit)
        // Completed navigation belongs to that view. Another edit can
        // legitimately need the same navigation key on its own fresh view.
        // Retain every uncertain input and all potentially committing keys.
        .filter(
          (input, i) =>
            input &&
            !(
              i < completed &&
              input.tool === "press_key" &&
              [
                "escape",
                "tab",
                "left",
                "right",
                "up",
                "down",
                "home",
                "end",
                "pageup",
                "pagedown",
              ].includes(input.args.key)
            ),
        )
    );
  const actions =
    tool === "run_steps" && Array.isArray(args.steps)
      ? args.steps
      : [{ tool, args }];
  return actions
    .slice(0, limit)
    .filter((s) => s && batchInputs.includes(s.tool))
    .map((s) => ({
      tool: s.tool,
      args: s.args,
      app: args.app,
      window: args.window,
      pid: args.pid,
      window_id: args.window_id,
    }));
}
function sameUncertainInput(a, b) {
  if (isDeepStrictEqual(a, b)) return true;
  if (
    a.pid !== b.pid ||
    a.window_id !== b.window_id ||
    !a.pid ||
    !a.window_id ||
    !a.tool?.endsWith("click") ||
    !b.tool?.endsWith("click")
  )
    return false;
  // A new snapshot can assign a different token to the same button. Do not
  // let a changed token or a switch from token to label bypass replay checks.
  if (a.args?.element_token || b.args?.element_token) {
    if (!a.args?.element_token || !b.args?.element_token) return true;
    const slot = (value) => String(value).replace(/^s[0-9a-f]+:/i, "");
    return slot(a.args.element_token) === slot(b.args.element_token);
  }
  return !!a.args?.name && a.args.name === b.args?.name;
}
class Recovery {
  // Keep dispatch arguments out of History. Only a deliberate continuation
  // or revision needs replay protection across a task boundary.
  #sent = new Map();
  remember(entry, step) {
    this.#sent.set(entry, step);
  }
  preserve() {
    for (const [entry, step] of this.#sent) {
      if (
        !["Dispatching", "Sent", "Unconfirmed", "Verified"].includes(
          entry.state,
        )
      )
        continue;
      this.protect([step]);
      // A sequence can come back as individual calls with new tokens.
      // Keep the attempted prefix protected, leaving the unsent tail available.
      this.uncertain.push(...nativeInputs(step, entry.sequence?.attempted));
    }
    this.#sent.clear();
    this.resuming = true;
    return this;
  }
  protectedSteps = [];
  uncertain = [];
  partial(step, report) {
    // The failed step itself might have delivered input before a check failed.
    const limit =
      report.attempted ?? (report.sent == null ? undefined : report.sent + 1);
    this.uncertain.push(...nativeInputs(step, limit, report.sent));
  }
  protect(steps) {
    this.protectedSteps.push(
      ...steps.filter(
        (s) =>
          s.action.includes("click") ||
          s.action === "drag" ||
          [
            "type",
            "press",
            "cua",
            "launch",
            "visit",
            "open",
            "record",
            "copy_region",
          ].includes(s.action),
      ),
    );
  }
  // With a new model observation a drag can start at the same place and
  // intentionally travel elsewhere. Without it keep the source protected.
  assertFresh(step, { reobserved = false } = {}) {
    if (
      (this.uncertain.length &&
        nativeInputs(step).some((input) =>
          this.uncertain.some((prior) => sameUncertainInput(prior, input)),
        )) ||
      this.protectedSteps.some(
        (s) =>
          s.action === step.action &&
          (s.action.includes("click") || s.action === "drag"
            ? step.x == null ||
              s.x == null ||
              (Math.hypot(step.x - s.x, step.y - s.y) < 5 &&
                (!reobserved ||
                  s.action !== "drag" ||
                  Math.hypot(step.toX - s.toX, step.toY - s.toY) < 5))
            : s.text === step.text),
      )
    )
      throw Object.assign(
        new InputPause(
          "That input was already sent. Check the result before continuing.",
        ),
        { code: "ALREADY_SENT" },
      );
  }
  async replan(error, options) {
    // No resubmission, including partial tool batches. Only return control
    // to the model through the provider's normal fresh-observation loop.
    if (!error.beforeInput || options.dispatched) throw error;
    options.notify();
    if (!(await waitForIdle(options))) {
      if (!options.onBusy)
        throw Error("Waiting stopped. Check the active window and ask again.");
      await options.onBusy(options.signal);
    }
    options.signal.throwIfAborted();
    await options.check();
    return (
      (options.sent.length
        ? "Already dispatched: " +
          options.sent.join(", ") +
          ". Do not repeat these actions. "
        : "") +
      "Skipped the remaining inputs before dispatch. " +
      error.reason +
      (error.reason === reasons.display
        ? ". The image covers the primary display only. Focus the intended visible window or inspect the intended window through Cua before typing. Do not retry global keys or move other windows"
        : "") +
      ". Inspect the new screen. Locate the intended window and control again. Do not replay sent input or use stale coordinates."
    );
  }
}
async function sameForeground(active, expected, signal, sleep = delay) {
  if (!expected || active() === expected) return true;
  // A transient popup may still own focus while the approval closes.
  // Never bring a different application forward or redirect input.
  for (const ms of [50, 100, 180]) {
    await sleep(ms, undefined, { signal });
    signal.throwIfAborted();
    if (active() === expected) return true;
  }
  return false;
}
module.exports = {
  observationTool,
  beforeInput,
  Journal,
  stopReason,
  Recovery,
  preview,
  revise,
  voiceRevision,
  waitForIdle,
  sameForeground,
};
