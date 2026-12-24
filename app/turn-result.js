// A provider ending its turn doesn't verify an OS action. Keep the
// session available, but don't store a fabricated answer in conversation.
function unconfirmed(client, attempted) {
  client.done(
    attempted
      ? "No final confirmation. Check the last action before continuing."
      : "No answer received. No action was sent.",
    false,
    "Check result",
  );
}

const skipped =
  "Not executed. Inspect the updated screen and plan only the remaining work. Never repeat an input already sent.";

function reminder(goal) {
  return typeof goal === "string" && goal.trim() && goal.length <= 2048
    ? "Current request (context only, do not restart): " + JSON.stringify(goal)
    : "";
}

// An unrelated read or a wait cannot turn an inconclusive native check
// into a successful one. No raw target data is retained in the journal.
function uncertainResult(task) {
  // Later edits may be independent. Their success cannot establish the
  // effect of an earlier drag. Flag it without blocking the next decision.
  if (
    task?.steps?.some((s) => s.action === "drag" && s.state === "Unconfirmed")
  )
    return "Drag sent. Check its effect before repeating it.";
  if (task?.uncertainInput)
    return "A previously blocked input may have been sent. Inspect the result without repeating it.";
  if (task?.needsVerification)
    return "The target changed. Check the requested result before continuing. Avoid repeating any action already sent.";
  if (task?.awaitingReview)
    return "Input sent after replanning. Check the updated view before concluding.";
  const last = task?.steps?.findLast(
    (s) =>
      s.action === "verify_state" ||
      // A sequence rejected before dispatch cannot have a driver report.
      (s.action === "run_steps" &&
        !["Skipped", "Replanning"].includes(s.state)) ||
      s.sequence,
  );
  if (!last) return;
  if (last.action === "verify_state") {
    if (last.state !== "Verified")
      return "The requested check did not confirm the result. Inspect the window before repeating any action.";
    return;
  }
  if (!last.sequence || last.state === "Dispatching")
    return "No final step report. Check the app before repeating any action.";
  if (
    last.state === "Unconfirmed" ||
    (last.sequence.limited && !last.sequence.checked)
  ) {
    const { sent, total } = last.sequence;
    return (
      (sent == null
        ? "Dispatch count unknown."
        : sent + " of " + total + " steps sent.") +
      " The final result is unconfirmed. Check the app before repeating any action."
    );
  }
}
// Transport completion can be a question, a refusal, or a partial answer.
// Even a verified predicate only establishes that individual step. Never
// classify free-form prose by language or punctuation.
function turnOutcome(task, pending, outcome) {
  const uncertain = uncertainResult(task);
  const skipped = Boolean(task?.remaining?.length);
  const accepted =
    !pending && !skipped && !uncertain && outcome !== "Check result";
  const status = !accepted
    ? "Check result"
    : outcome || (task?.provider === "local" ? "Finished" : "Reply received");
  return { accepted, status, uncertain, skipped };
}
// Reserve room for inspection and replanning. Only observed changes extend
// a turn. A changing screen still cannot authorize an unlimited loop.
const limitMessage =
  "Action limit reached. The task is incomplete. Check the last change before continuing.";
function toolLimit(client) {
  return 20 + Math.min(40, client.observedBatches?.() ?? 0);
}
module.exports = {
  limitMessage,
  toolLimit,
  unconfirmed,
  skipped,
  reminder,
  uncertainResult,
  turnOutcome,
};
