/* The companion is a projection of the native session. No model calls, captured
 * pixels or request text are needed to draw this panel. */
const companion = (() => {
  const modes = Array.from($("modes").querySelectorAll("button"));
  let state,
    switching = false,
    generation = 0,
    pending = 0,
    timer;
  let compact = false,
    started = false,
    choices = [],
    held;
  const label = (id, value) => {
    if ($(id).textContent !== value) $(id).textContent = value;
  };
  const full = () => started && !compact && !folded && $("settings").hidden;
  const mode = () =>
    state?.guide
      ? "guide"
      : state?.simulation
        ? "preview"
        : state?.scope
          ? "window"
          : "drive";
  const locked = () =>
    switching || busy || voice || changing || !$("approval").hidden;
  const time = (ms) => (Math.max(0, ms) / 1000).toFixed(1) + " s";
  function start() {
    if (!prefs?.onboarded || prefs.wayland) return;
    if (!started) compact = localStorage.getItem("layout") === "compact";
    started = true;
    panel.style.setProperty(
      "--room",
      Math.max(100, screen.availHeight - 22) + "px",
    );
    panel.classList.toggle("deck", !compact);
    $("layoutSwitch").hidden = false;
    label("openHistory", tr("History"));
    label("copyReply", tr("Copy"));
    label("insertReply", tr("Insert"));
    $("insertReply").title = tr("Type this answer into the last focused field");
    label("newBrowser", tr("Open temporary browser"));
    $("filterWindow").placeholder = tr("Find a window");
    $("filterWindow").setAttribute("aria-label", $("filterWindow").placeholder);
    label("deckShortcut", prefs.shortcut || "");
    $("deckShortcut").title = tr("Show or hide OpenDive");
    $("talkKey").title = prefs.talkEnabled
      ? "Ctrl + Shift + Space"
      : tr("Release to mute. Stop ends screen sharing.");
    const names = [tr("Dry run"), tr("Background"), tr("Drive"), tr("Guide")];
    modes.forEach((b, i) => (b.textContent = names[i]));
    paint();
    sync();
  }
  function paint() {
    if (!started) return;
    const switcher = $("layoutSwitch");
    switcher.title = compact ? tr("Show companion") : tr("Compact toolbar");
    switcher.setAttribute("aria-label", switcher.title);
    if (!full()) {
      clearInterval(timer);
      timer = null;
      return;
    }
    if ((busy || voice) && !$("scopePicker").hidden) closePicker();
    const waiting = !$("approval").hidden;
    panel.dataset.phase = waiting
      ? "waiting"
      : busy
        ? "working"
        : voice && !muted
          ? "live"
          : "idle";
    label(
      "companionState",
      waiting ? tr("Review") : $("state").textContent || tr("Ready"),
    );
    const current = mode();
    for (const button of modes) {
      const id = button.dataset.mode;
      button.setAttribute("aria-pressed", String(id === current));
      const supported =
        id === "window"
          ? state?.windowSupport || state?.temporarySupport
          : id !== "guide" || state?.guideSupport;
      button.disabled = !state || locked() || !supported;
      button.title = !supported
        ? tr("Unavailable on this desktop")
        : voice
          ? tr("Stop sharing to change mode")
          : "";
    }
    const hints = {
      preview: tr("Shows the next actions without sending input."),
      window: tr("Only this window") + " · " + state?.scope,
      drive:
        prefs.autoBrowser && state?.temporarySupport
          ? tr("Mouse and keyboard · Browser auto-connect on · Esc to stop")
          : tr("Uses your mouse and keyboard. Esc stops the task."),
      guide: tr("Points out what to do. You control the mouse."),
    };
    label("modeHint", hints[current]);
    $("modeHint").title = hints[current];
    $("replyTools").hidden =
      busy ||
      !previousReply ||
      !$("whisperHelp").hidden ||
      $("answer").getAttribute("aria-busy") === "true";
    $("insertReply").hidden =
      !answerReady ||
      current !== "drive" ||
      locked() ||
      !state ||
      previousReply.length > 5000;
    $("openHistory").disabled = busy || voice || waiting;
    $("talkKey").disabled =
      !held && (waiting || changing || busy || (voice && !muted) || switching);
    label("talkKey", held ? tr("Release to mute") : tr("Hold to talk"));
    label(
      "talkHint",
      voice
        ? workScope
          ? tr("Window access")
          : prefs.liveVideo
            ? "GPT-Live 1.2 · " + tr("Screen on")
            : $("sharingMode").textContent
        : tr("Tap mic for hands-free"),
    );
    if (busy && !timer) {
      const now = Date.now();
      timer = setInterval(() => label("elapsed", time(Date.now() - now)), 200);
    } else if (!busy && timer) {
      clearInterval(timer);
      timer = null;
      label("elapsed", "");
    }
    label("sessionTitle", busy ? tr("Now") : tr("Recent"));
  }
  function feed(entries) {
    const list = $("stepFeed");
    list.replaceChildren();
    function line(action, status, detail, done = false) {
      const li = document.createElement("li"),
        title = document.createElement("span"),
        tag = document.createElement("small"),
        duration = document.createElement("time");
      title.textContent = action;
      title.title = action;
      tag.textContent = status;
      duration.textContent = detail;
      li.classList.toggle("confirmed", done);
      li.append(title, tag, duration);
      list.append(li);
    }
    const active = entries.find((x) => x.status === "Running");
    if (active) {
      for (const s of active.steps.slice(-3))
        line(
          activityAction(s),
          tr(s.state),
          s.duration == null ? "" : time(s.duration),
          s.state === "Verified",
        );
      if (!active.steps.length) line(tr("Planning"), active.provider, "");
    } else
      for (const task of entries.slice(0, 2)) {
        const actions = task.steps.map(activityAction);
        const text = actions.length
          ? actions[0] +
            (actions.length > 1 ? "  +" + (actions.length - 1) : "")
          : task.provider;
        line(
          text,
          tr(task.status),
          task.elapsed == null ? "" : time(task.elapsed),
          task.status === "Verified",
        );
      }
  }
  function render(snapshot) {
    generation++;
    state = snapshot;
    if (started) {
      feed(state.entries);
      paint();
    }
  }
  // Coalesce step and completion events. A slow read must never undo a mode selection.
  function sync() {
    if (!started || pending) return;
    pending = requestAnimationFrame(async () => {
      pending = 0;
      const serial = ++generation;
      try {
        const data = await dive.invoke("activity", "recent");
        if (serial !== generation) return;
        guiding = !!data.guide;
        simulating = data.simulation;
        workScope = data.scope || "";
        render(data);
        taskStrip();
      } catch (e) {
        if (serial === generation) fail(e);
      }
    });
  }
  function closePicker() {
    $("scopePicker").hidden = true;
    choices = [];
    $("windowChoices").replaceChildren();
    $("filterWindow").value = "";
  }
  function filter() {
    const items = $("windowChoices"),
      term = $("filterWindow").value.toLocaleLowerCase().trim();
    items.replaceChildren();
    for (const w of choices) {
      if (!w.label.toLocaleLowerCase().includes(term)) continue;
      const b = document.createElement("button");
      b.textContent = w.label;
      b.title = w.label;
      b.type = "button";
      b.setAttribute("aria-pressed", String(w.selected));
      b.onclick = () => choose("bind", w.value);
      items.append(b);
    }
    if (!items.children.length) items.textContent = tr("No matching window");
  }
  async function choose(next, id) {
    if (locked()) return;
    switching = true;
    paint();
    try {
      closePicker();
      if (next === "window") {
        choices = state.windowSupport ? await dive.invoke("windows") : [];
        if (!full() || busy || voice) return;
        $("newBrowser").hidden =
          !state.temporarySupport || !!state.scope || state.simulation;
        filter();
        $("scopePicker").hidden = false;
        $("filterWindow").focus();
        return;
      }
      if (next === "bind") await dive.invoke("windows", id);
      else if (next === "temporary") await dive.invoke("temporaryBrowser");
      renderActivity(
        await dive.invoke(
          "activity",
          next === "bind" || next === "temporary" ? undefined : next,
        ),
      );
      input.focus();
    } catch (error) {
      fail(error);
      sync();
    } finally {
      switching = false;
      paint();
      resizeBar();
    }
  }
  for (const button of modes)
    button.onclick = () => choose(button.dataset.mode);
  $("filterWindow").oninput = filter;
  $("closePicker").onclick = () => {
    closePicker();
    input.focus();
  };
  $("newBrowser").onclick = () => choose("temporary");
  $("layoutSwitch").onclick = () => {
    compact = !compact;
    localStorage.setItem("layout", compact ? "compact" : "companion");
    closePicker();
    start();
    resizeBar();
    input.focus();
  };
  $("openHistory").onclick = async () => {
    if (locked()) return;
    await openSettings(null, false, "History");
    $("activity").open = true;
    $("activity").scrollIntoView({ block: "center" });
    $("activity").querySelector("summary").focus({ preventScroll: true });
  };
  $("copyReply").onclick = async () => {
    try {
      await navigator.clipboard.writeText(previousReply);
      label("copyReply", tr("Copied"));
      setTimeout(() => label("copyReply", tr("Copy")), 1300);
    } catch (e) {
      fail(e);
    }
  };
  $("insertReply").onclick = () => {
    if (answerReady && !locked() && mode() === "drive" && previousReply)
      dive.send("insertReply", previousReply);
  };
  const talk = $("talkKey");
  function press(key) {
    if (
      held ||
      (locked() && !voice) ||
      busy ||
      starting !== undefined ||
      (voice && !muted) ||
      !$("settings").hidden ||
      !$("approval").hidden
    )
      return;
    if (key !== "global" && (talk.disabled || !full())) return;
    held = key;
    if (voice) muteMic(false);
    else beginVoice();
    paint();
  }
  function lift() {
    if (!held) return;
    held = null;
    if (voice) muteMic(true);
    else if (starting !== undefined) dive.send("stop");
    paint();
  }
  talk.onpointerdown = (e) => {
    if (e.button !== 0 || held) return;
    talk.setPointerCapture(e.pointerId);
    press(e.pointerId);
  };
  talk.onlostpointercapture =
    talk.onpointerup =
    talk.onpointercancel =
      (e) => {
        if (held === e.pointerId) lift();
      };
  talk.onkeydown = (e) => {
    if (e.code === "Space" || e.code === "Enter") {
      e.preventDefault();
      if (!e.repeat) press("key");
    }
  };
  talk.onkeyup = (e) => {
    if (held === "key" && (e.code === "Space" || e.code === "Enter")) lift();
  };
  talk.onblur = () => {
    if (held === "key") lift();
  };
  window.addEventListener("blur", () => {
    if (held === "key") lift();
  });
  return {
    start,
    paint,
    render,
    sync,
    hotkey(down) {
      if (down) press("global");
      else if (held === "global") lift();
    },
    reset() {
      held = null;
      closePicker();
      sync();
    },
  };
})();
