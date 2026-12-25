// A discarded plan is evidence for the next observation, never an input queue.
// Keep only operation names in History. Match edits privately so typing into a
// search box cannot retire an unrelated draft. Screen coordinates and element
// tokens are deliberately unstable across observations.
const { createHmac, randomBytes } = require("node:crypto");

const { normalizeShortcut } = require("./commands");

// Keep the journal and the input guard in agreement about which native
// tools only observe. A successful read cannot execute a skipped action.
const observationTool = (name) =>
  [
    "tools",
    "describe",
    "list_windows",
    "list_apps",
    "get_desktop_state",
    "get_browser_state",
    "get_window_state",
    "verify_state",
  ].includes(name);

const batchInputs = [
  "click",
  "right_click",
  "double_click",
  "type_text",
  "hotkey",
  "press_key",
  "set_value",
  "scroll",
  "drag",
];
function operation(action, args) {
  switch (action) {
    case "type_text":
    case "browser_type":
      return { action: "type", text: args?.text };
    case "click":
      if (args?.button === "none") return { action: "move" };
      if (args?.button === "right") return { action: "right_click" };
      if (args?.count === 2) return { action: "double_click" };
      return { action };
    case "press_key": {
      const keys = [
        ...(Array.isArray(args?.modifiers) ? args.modifiers : []),
        args?.key,
      ];
      return {
        action: "press",
        text: keys.every((k) => typeof k === "string")
          ? keys.join("+")
          : undefined,
      };
    }
    case "hotkey":
      return {
        action: "press",
        text:
          Array.isArray(args?.keys) &&
          args.keys.every((key) => typeof key === "string")
            ? args.keys.join("+")
            : undefined,
      };
    case "set_value":
      return { action, text: args?.value };
    case "browser_click":
      return { action: "click" };
    default:
      return { action };
  }
}

function operations(step) {
  if (step.action !== "cua") return [step];
  const { tool, arguments: args } = JSON.parse(step.text);
  if (
    tool === "run_steps" &&
    Array.isArray(args?.steps) &&
    args.steps.length <= 64
  )
    // Preserve indices from the native report. A rejected nested tool
    // name is untrusted text and must not appear in History.
    return args.steps.map((s) =>
      batchInputs.includes(s?.tool) ? operation(s.tool, s.args) : null,
    );
  return [operation(tool, args)];
}

class PendingPlan {
  #items = [];
  #verificationReason = null;
  #key;
  #intent({ action, text }) {
    if (
      typeof action !== "string" ||
      !/^[a-z_]{1,60}$/.test(action) ||
      action === "wait" ||
      observationTool(action)
    )
      return;
    if (
      typeof text === "string" &&
      ["type", "press", "set_value", "visit", "launch", "open"].includes(action)
    ) {
      if (action === "press") text = normalizeShortcut(text);
      this.#key ??= randomBytes(32);
      return {
        action,
        id: createHmac("sha256", this.#key).update(text).digest("hex"),
      };
    }
    return { action };
  }
  // An interrupted dispatch can settle after a new client connects. A fresh
  // image alone cannot promote that dispatch to a verified result.
  interrupt(task) {
    if (
      task.uncertainInput ||
      task.steps.some(
        (s) =>
          !observationTool(s.action) &&
          ["Dispatching", "Unconfirmed"].includes(s.state),
      )
    )
      this.#verificationReason = "interrupted";
  }
  publish(task) {
    if (this.#verificationReason) task.needsVerification = true;
    else delete task.needsVerification;
    if (this.#verificationReason === "interrupted")
      task.interruptedInput = true;
    else delete task.interruptedInput;
    if (this.#items.length) {
      task.remaining = this.#items.map((item) => item.action);
      task.remainingReason = this.#items[0].reason;
    } else {
      delete task.remaining;
      delete task.remainingReason;
    }
  }
  record(task, plan, entries) {
    const deferred = [];
    for (const [i, step] of plan.entries()) {
      const entry = entries[i];
      const duplicate = entry?.state === "Duplicate skipped";
      if (duplicate) task.uncertainInput = true;
      if (
        entry?.state === "Sent" &&
        ["get_window_state", "get_browser_state"].includes(entry.action)
      )
        delete task.awaitingReview;
      // A new frame establishes what the model can see. Only a successful
      // driver check after dispatch establishes the requested condition.
      if (
        entry?.state === "Verified" &&
        (entry.action === "verify_state" || entry.sequence?.checked)
      ) {
        this.#verificationReason = null;
        delete task.awaitingReview;
      }
      const refused =
        !entry ||
        ["Skipped", "Replanning", "App not found"].includes(entry.state);
      const sequence = entry?.sequence;
      if (!refused && !this.#items.length && sequence?.attempted == null)
        continue;
      const inputs = operations(step);
      // Only a known attempted prefix can establish what was never sent.
      // An interrupted input must not become a suggestion to repeat it.
      for (const [index, input] of inputs.entries()) {
        const item = input && this.#intent(input);
        if (!item) continue;
        if (
          refused ||
          (sequence?.attempted != null && index >= sequence.attempted)
        ) {
          deferred.push({
            ...item,
            replanned: entry?.state === "Replanning",
            reason: refused ? entry?.reason || entry?.state : undefined,
          });
        } else if (
          (duplicate && inputs.length === 1) ||
          ["Verified", "Sent", "Unconfirmed"].includes(entry.state)
        ) {
          const match = this.#items.findIndex(
            (other) =>
              other.action === item.action &&
              (!other.id || other.id === item.id),
          );
          if (match < 0) continue;
          const [original] = this.#items.splice(match, 1);
          // A target changed before dispatch. The replacement input can
          // reach an intermediate screen even with no known unsent suffix.
          if (original.replanned && entry.state === "Sent") {
            this.#verificationReason = "moved";
            task.recoveredAt = task.steps.indexOf(entry) + 1;
          }
          task.recovered = true;
          if (entry.state === "Unconfirmed") task.uncertainInput = true;
          else if (entry.state === "Sent") task.awaitingReview = true;
        }
      }
    }
    if (!deferred.length) return this.publish(task);
    // Replanning the same refused input does not add another obligation.
    // Preserve multiplicity within a plan and consume one match per dispatch.
    const prior = this.#items.slice();
    for (const item of deferred) {
      const match = prior.findIndex(
        (other) => other.action === item.action && other.id === item.id,
      );
      if (match < 0) this.#items.push(item);
      else {
        const [existing] = prior.splice(match, 1);
        existing.replanned ||= item.replanned;
        if (item.reason) existing.reason = item.reason;
      }
    }
    if (deferred.length)
      task.discarded = (task.discarded || 0) + deferred.length;
    this.publish(task);
  }
}
module.exports = { PendingPlan, batchInputs, observationTool };
