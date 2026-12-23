function updateScope(name) {
  workScope = name || "";
  companion.sync();
  taskStrip();
  refresh();
  resizeBar();
}
function resetWindowOptions() {
  const list = $("workWindow");
  // Keep the select's button and selectedcontent when rebuilding its options.
  list.options.length = 0;
  list.add(new Option(tr("Foreground · Main screen"), ""));
  return list;
}
$("listWindows").onclick = async () => {
  $("listWindows").disabled = true;
  try {
    const rows = await dive.invoke("windows");
    const list = resetWindowOptions();
    if (workScope && !rows.some((w) => w.selected))
      list.add(
        new Option(
          tr("{window} · unavailable", { window: workScope }),
          "missing",
          true,
          true,
        ),
      );
    for (const w of rows)
      list.add(new Option(w.label, w.value, w.selected, w.selected));
    list.focus();
  } catch (e) {
    warning(message(e));
  } finally {
    $("listWindows").disabled = false;
  }
};
$("workWindow").onchange = async () => {
  const list = $("workWindow");
  list.disabled = true;
  try {
    await dive.invoke("windows", list.value);
  } catch (e) {
    warning(message(e));
    refreshActivity();
  } finally {
    list.disabled = false;
  }
};
function activityAction(step) {
  switch (step.action) {
    case "visit":
    case "browser_navigate":
      return tr("Open website");
    case "get_browser_state":
      return tr("Read tab");
    case "list_windows":
      return tr("List windows");
    case "get_window_state":
      return tr("Inspect window");
    default:
      return step.action.replaceAll("_", " ");
  }
}
let simulating = false,
  guiding = false,
  changing = false,
  editable = false;
function taskStrip() {
  companion.paint();
  const showEdit = editable && $("approval").hidden;
  $("taskStrip").hidden =
    !$("settings").hidden ||
    !(
      guiding ||
      simulating ||
      changing ||
      showEdit ||
      workScope ||
      (busy && progress)
    );
  $("taskMode").textContent = changing
    ? tr("Editing request")
    : guiding
      ? tr("Guide · Instructions only")
      : simulating
        ? tr("Simulation · Preview only")
        : [
            workScope
              ? tr("Background · {window}", { window: workScope })
              : progress?.name,
            progress &&
              tr("Step {index} · {action}", {
                index: progress.index,
                action: activityAction(progress),
              }) + (progress.state === "Verified" ? " ✓" : ""),
          ]
            .filter(Boolean)
            .join(" · ") || tr("In progress");
  $("taskMode").title = $("taskMode").textContent;
  $("editTask").hidden =
    !changing &&
    !showEdit &&
    (!(guiding || simulating || workScope) || busy || voice);
  $("editTask").textContent = changing
    ? tr("Cancel edit")
    : showEdit
      ? tr("Change request")
      : guiding
        ? tr("Exit guide")
        : simulating
          ? tr("Exit simulation")
          : tr("Exit background");
}
$("editTask").onclick = () => {
  if (changing) dive.send("stop");
  else if (editable) dive.send("revise");
  else if (simulating || guiding) refreshActivity(false);
  else if (workScope) dive.invoke("windows", "").catch(fail);
};
$("autoBrowser").onchange = () => {
  $("debugNotice").hidden = !$("autoBrowser").checked;
  resizeBar();
};
$("temporaryBrowser").onclick = async () => {
  const btn = $("temporaryBrowser");
  btn.disabled = true;
  try {
    if (btn.dataset.open === "yes") await dive.invoke("windows", "");
    else await dive.invoke("temporaryBrowser");
    await refreshActivity();
  } catch (e) {
    warning(message(e));
  } finally {
    btn.disabled = false;
    resizeBar();
  }
};
function renderActivity({
  guide,
  guideSupport,
  simulation,
  entries,
  scope,
  windowSupport,
  temporarySupport,
  temporary,
}) {
  guiding = !!guide;
  workScope = scope || "";
  $("windowOptions").hidden = !windowSupport || !!temporary;
  $("browserOptions").hidden = !temporarySupport;
  const btn = $("temporaryBrowser");
  btn.dataset.open = temporary ? "yes" : "no";
  btn.hidden = !temporary && !!(simulation || scope);
  btn.textContent = temporary
    ? tr("Close temporary browser")
    : tr("Open temporary browser");
  $("temporaryHint").hidden = btn.hidden;
  const list = resetWindowOptions();
  if (workScope)
    list.add(
      new Option(
        tr("{window} · background", { window: workScope }),
        "current",
        true,
        true,
      ),
    );
  simulating = simulation;
  companion.render({
    simulation,
    guide,
    guideSupport,
    entries,
    scope,
    windowSupport,
    temporarySupport,
    temporary,
  });
  $("simulate").checked = simulation;
  $("activityCount").textContent = String(entries.length);
  $("activityList").replaceChildren();
  $("clearActivity").hidden = !entries.length;
  const line = (parent, tag, text) => {
    const node = document.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  };
  if (!entries.length)
    line(
      $("activityList"),
      "p",
      tr("Actions will appear here as you use OpenDive."),
    );
  for (const task of entries) {
    const row = line($("activityList"), "details", "");
    const time = new Date(task.at).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    const stats = [task.provider, time];
    if (task.elapsed != null)
      stats.push((task.elapsed / 1000).toFixed(1) + " s");
    if (task.firstDispatch != null)
      stats.push(tr("First dispatch {ms} ms", { ms: task.firstDispatch }));
    const verified = task.steps.filter((s) => s.state === "Verified").length;
    const replans = task.steps.filter((s) => s.state === "Replanning").length;
    if (verified) stats.push(tr("{count} verified", { count: verified }));
    if (replans) stats.push(tr("{count} replanned", { count: replans }));
    if (task.discarded)
      stats.push(tr("{count} skipped", { count: task.discarded }));
    if (task.tokens != null)
      stats.push(tr("{count} tokens", { count: task.tokens.toLocaleString() }));
    if (task.usd != null) stats.push("$" + task.usd.toFixed(6));
    const header = line(
      row,
      "summary",
      tr("{status} · {count} steps", {
        status: tr(task.status),
        count: task.steps.length,
      }),
    );
    line(header, "small", stats.join(" · "));
    for (const step of task.steps) {
      line(
        row,
        "p",
        "+" +
          (step.ms / 1000).toFixed(2) +
          " s · " +
          activityAction(step) +
          " · " +
          tr(step.state) +
          (step.reason ? " · " + tr(step.reason) : "") +
          (step.sequence
            ? " · " +
              tr("{sent}/{total} sent", {
                sent: step.sequence.sent ?? "?",
                total: step.sequence.total,
              })
            : "") +
          (step.duration != null ? " · " + step.duration + " ms" : "") +
          (step.checkMs != null
            ? tr(" (incl. {ms} ms preparation and approval)", {
                ms: step.checkMs,
              })
            : ""),
      );
    }
    if (task.hint) line(row, "p", tr(task.hint));
    if (!task.steps.length) line(row, "p", tr("No desktop input."));
  }
  taskStrip();
}
async function refreshActivity(op) {
  $("simulate").disabled = true;
  try {
    renderActivity(await dive.invoke("activity", op));
  } catch (error) {
    $("simulate").checked = simulating;
    fail(error);
  } finally {
    $("simulate").disabled = false;
  }
}
$("simulate").onchange = () => refreshActivity($("simulate").checked);
$("clearActivity").onclick = () => refreshActivity("clear");
