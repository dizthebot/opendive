// Window choices never leave the main process except for the local picker.
// The user can work in a different foreground app during a bound task.
const { parseTool, reviewGuidance } = require("./cua-actions");
const exact = (a, b) =>
  a.pid === b.pid && a.window_id === b.window_id && a.app_name === b.app_name;
const actions = ["get_window_state", "verify_state", "run_steps"];
function choices(data, display) {
  return (data.windows || [])
    .filter(
      (w) =>
        w.pid !== process.pid &&
        w.app_name &&
        [w.pid, w.window_id].every((n) => Number.isSafeInteger(n) && n > 0) &&
        !w.minimized &&
        w.is_on_screen !== false &&
        w.bounds?.width > 0 &&
        w.bounds?.height > 0,
    )
    .map((w) => ({
      pid: w.pid,
      window_id: w.window_id,
      app_name: w.app_name,
      label: [display(w.bounds), w.app_name, w.title?.slice(0, 100)]
        .filter(Boolean)
        .join(" · "),
    }));
}
function restricted(step, target) {
  if (step?.action !== "cua")
    throw Error("Background window · Only bound window tools are available.");
  const { tool, arguments: args = {} } = parseTool(step.text);
  if (target.browser)
    return {
      action: "cua",
      text: JSON.stringify(
        require("./browser").restrict(tool, args, target.browser),
      ),
    };
  const fields = {
    get_window_state: ["query", "max_elements", "max_depth"],
    verify_state: ["expect", "timeout_ms", "stable_samples"],
    run_steps: ["steps"],
  };
  if (
    !actions.includes(tool) ||
    Object.keys(args).some(
      (k) => !["pid", "window_id", ...fields[tool]].includes(k),
    ) ||
    ["pid", "window_id"].some(
      (k) => Object.hasOwn(args, k) && args[k] !== target[k],
    )
  )
    throw Error("Background window · Request outside the selected window.");
  return {
    action: "cua",
    text: JSON.stringify({
      tool,
      arguments: { ...args, pid: target.pid, window_id: target.window_id },
    }),
  };
}
async function confirmTarget(cua, target, signal) {
  const list = await cua.call(
    "list_windows",
    { pid: target.pid, on_screen_only: true },
    signal,
  );
  signal.throwIfAborted();
  if (
    !list.windows?.some(
      (w) => exact(w, target) && !w.minimized && w.is_on_screen !== false,
    )
  )
    throw Error("Background window · Window unavailable. Select it again.");
}
function summary(step, target) {
  const { tool, arguments: args } = parseTool(step.text);
  if (target.browser) return "Browser tab · " + target.app_name;
  const title = "Background · " + target.app_name;
  if (tool === "run_steps")
    return (
      title +
      "\n" +
      args.steps
        .map(
          (s, i) =>
            i +
            1 +
            ". " +
            s.tool.replaceAll("_", " ") +
            (s.expect?.length ? " · check result" : ""),
        )
        .join("\n")
    );
  return (
    title +
    "\n" +
    (tool === "verify_state" ? "Check the result" : "Read window controls")
  );
}
function instructions(target, reviewMode) {
  if (target.browser)
    return require("./browser").instructions + reviewGuidance(reviewMode);
  return (
    "Background window only. Desktop pixels are withheld. The image is a placeholder. Use available window tools with pid " +
    target.pid +
    " and window_id " +
    target.window_id +
    ". Inspect controls first. Use names or fresh tokens. Never use global input or shortcuts. Compare every part of the original request with visible controls after each batch. Continue unfinished steps now. Inside run_steps, expect and wait_for need a name, role or text. For verify_state use element.selector.label_contains or role with exists:true or value_equals. Omit expect when unsure. Never guess a future label or enabled state. Only report an outcome present in the latest visible state. If evidence is missing, read the window again. Return the final observed status in your answer. Do not narrate future actions instead of executing them. If unsupported, explain and stop." +
    reviewGuidance(reviewMode)
  );
}
function nextStep(task, nativeDesktop = false) {
  if (!task) return "";
  const { steps, remaining, recovered, needsVerification } = task;
  const discarded = remaining?.length
    ? "Not executed in the previous plan: " +
      remaining.join(", ") +
      ". Check the original goal against the new screen. Use current targets only. Drop obsolete steps, preserve user edits and ask if uncertain. Never replay sent input or claim a skipped action succeeded. "
    : "";
  const verify = task.interruptedInput
    ? "A previous input was interrupted after dispatch. Check its effect with verify_state when available. Do not repeat it or assume it worked. "
    : needsVerification
      ? "The target moved. A selection can open another step. Use the current controls to finish the original request. Never repeat sent input. Check the final effect with verify_state when available, otherwise look for visible confirmation. "
      : "";
  if (!steps?.length) return discarded + verify;
  const last = steps.at(-1);
  const caution = steps.some((s) =>
    ["Dispatching", "Unconfirmed"].includes(s.state),
  );
  // Give every adapter the same recovery context. No matching on the
  // request, response language, window titles or application names.
  const unstable = ["Replanning", "Duplicate skipped", "Unconfirmed"];
  const recovery =
    unstable.includes(last.state) &&
    steps.slice(-5).filter((s) => unstable.includes(s.state)).length >= 2
      ? "Repeated uncertainty. Change approach before further input. " +
        (nativeDesktop
          ? "Use list_windows and get_window_state on the intended window when available. Prefer a fresh element token to another coordinate guess. "
          : "Inspect the current view for a stable, unambiguous target. ") +
        "If the required control or destination still cannot be identified, explain the blocker and ask for the missing choice. Never guess. "
      : "";
  const evidence = steps
    .slice(-5)
    .map(
      (s) =>
        s.action +
        " " +
        s.state +
        (s.sequence
          ? " (" + (s.sequence.sent ?? "?") + "/" + s.sequence.total + " sent)"
          : ""),
    )
    .join(", ");
  return (
    discarded +
    verify +
    (recovered && !needsVerification
      ? "Compare this new view with every part of the original request. Recovering a target is only an intermediate step. Continue any unfinished work, or explain exactly what is blocked. Never repeat a dispatched action. "
      : "") +
    recovery +
    (last.state === "Waited"
      ? "Waiting does not finish a task. If the next control is ready, continue now. "
      : "") +
    "Recent execution record: " +
    evidence +
    ". " +
    (caution
      ? "Compare the fresh view with the original goal. Unconfirmed applies only to the specific input. Never replay dispatched steps. Use what is visible to choose the next safe action. Continue independent work even if one effect remains unclear. Ask only when the missing evidence prevents further safe progress."
      : last.state === "Verified"
        ? "Only the specified step checks passed. Continue any remaining work. Never infer overall success from a step check."
        : "Check the outcome before continuing. A sent action is not proof of success.")
  );
}
function planNotice(task) {
  if (!task?.remaining?.length) return "";
  const names = task.remaining
    .map((name) => name.replaceAll("_", " "))
    .join(", ");
  const why = ["Skipped", "Replanning"].includes(task.remainingReason)
    ? ""
    : task.remainingReason;
  return [why, "Not executed in that plan · " + names]
    .filter(Boolean)
    .join(" · ");
}
function diagnostic(task) {
  if (task.status === "Stopped · Action limit")
    return "The tool budget was exhausted. Check the last effect before requesting any remaining work.";
  if (task.remaining?.length && task.status === "Check result")
    return planNotice(task);
  if (task.needsVerification)
    return "The target changed. Check the final result before repeating any input.";
  const last = task.steps.at(-1);
  if (
    last?.state === "Unconfirmed" ||
    last?.state === "Dispatching" ||
    task.status === "Check result"
  )
    return "Check the last change in the app before retrying. It may have already run.";
  return (
    {
      "Stopped · Background":
        "Check that the selected window is open and supports background actions.",
      "Stopped · Driver":
        "Check Apps & tools and system permissions. Refresh the target before retrying.",
      "Stopped · Destination": "Check the app name or give a website address.",
      "Stopped · Provider": "Check your connection, model access and quota.",
      "Stopped · Input check":
        "Return to the intended window and inspect the target before resuming.",
      "Stopped · Keyboard":
        "Wait for keyboard input to finish before continuing.",
      "Stopped · Held key": "Release the shortcut and submit again.",
    }[task.status] || ""
  );
}
module.exports = {
  planNotice,
  summary,
  choices,
  restricted,
  confirmTarget,
  instructions,
  nextStep,
  diagnostic,
  actions,
};
