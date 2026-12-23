/* After onboarding use the same validated form controls in smaller pages.
 * Moving each control once preserves provider state, keyboard focus and the
 * save/cancel boundary. No provider request is needed to read History. */
const settingsNav = (() => {
  const paths = {
    Connection: "M5 6h14M5 12h14M5 18h14M9 4v4M15 10v4M8 16v4",
    Voice: "M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v3",
    Options: "M4 5h16v12H4zM9 21h6m-3-4v4",
    Cursor: "M5 3l15 10-7 1-3 7Z",
    Permissions: "M12 2l8 3v6q0 7-8 11Q4 18 4 11V5zM9 11l2 2 4-4",
    Safety: "M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5zM12 14v3",
    Memory: "M5 3h14v18H5zM9 8h6M9 12h6M9 16h3",
    History: "M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2",
    General: "M3 5h18v14H3zM3 9h18M8 9v10",
  };
  const names = {
    Connection: "Connection",
    Voice: "Voice & language",
    Options: "Workspace",
    Cursor: "Cursor",
    Permissions: "Permissions",
    Safety: "Safety & privacy",
    Memory: "Memory",
    History: "History",
    General: "General",
  };
  const panes = new Map();
  function attach() {
    if (panes.size) return;
    const nav = $("settingsTabs");
    for (const [name, d] of Object.entries(paths)) {
      const page =
        name === "Connection"
          ? $("connectionPage")
          : name === "Permissions"
            ? $("permissionPage")
            : name === "Options"
              ? $("optionsPage")
              : document.createElement("section");
      if (!page.id) {
        page.id = "pane" + name;
        page.hidden = true;
        $("setupError").before(page);
      }
      const button = $("tab" + name) || document.createElement("button");
      const title = tr(names[name]);
      button.id = "tab" + name;
      button.type = "button";
      button.textContent = title;
      button.onclick = () => tabs(name);
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      const path = document.createElementNS(svg.namespaceURI, "path");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("aria-hidden", "true");
      path.setAttribute("d", d);
      svg.append(path);
      button.prepend(svg);
      button.setAttribute("aria-controls", page.id);
      page.setAttribute("aria-labelledby", button.id);
      nav.append(button);
      const h = document.createElement("h2");
      h.textContent = title;
      page.prepend(h);
      panes.set(name, { page, button, heading: h });
    }
    const move = (dest, ...items) => {
      for (const element of items) panes.get(dest).page.append(element);
    };
    const row = (id) => $(id).closest("label");
    move(
      "Voice",
      $("language").closest(".languagePicker"),
      $("languageHint"),
      $("languageExamples"),
      $("chatVoice"),
      $("replyOptions"),
      $("talkOptions"),
      $("voiceOptions"),
    );
    $("notice").before($("speedOptions"));
    $("setupOptions").hidden = true;
    move(
      "Memory",
      $("appNotes"),
      row("remember"),
      $("memoryField"),
      document.querySelector('label[for="preferences"]'),
      $("preferences"),
    );
    move("History", $("activity"));
    move(
      "Safety",
      row("reviewMode"),
      $("reviewHint"),
      $("riskHint"),
      $("controlOptions"),
      row("voiceApproval"),
      $("voiceApprovalHint"),
    );
    move("Options", document.querySelector(".driverCard"));
    move(
      "Cursor",
      row("showCursor"),
      $("cursorOptions"),
      row("pointerMode"),
      $("pointerHint"),
    );
    move(
      "General",
      $("shortcut").closest(".row"),
      row("uiLanguage"),
      row("startAtLogin"),
      $("loginHint"),
      $("loginError"),
      $("loginUnavailable"),
      row("replyCaptions"),
      $("captionHint"),
      $("windowsBar"),
      $("appVersion").closest(".permission"),
      $("updateRow"),
      $("optionsPage").querySelector("details"),
    );
    $("settings").classList.add("workspace");
    $("settingsTabs").setAttribute("aria-label", tr("Settings"));
  }
  function relabel() {
    if (!panes.size) return;
    $("settingsTabs").setAttribute("aria-label", tr("Settings"));
    for (const [key, { button, heading }] of panes) {
      const title = tr(names[key]);
      const icon = button.querySelector("svg");
      button.replaceChildren(icon, title);
      heading.textContent = title;
    }
    if ($("languageHint").title)
      $("languageHint").title = tr("Voice options depend on your connection.");
  }
  function show(name) {
    if (!panes.size) return;
    for (const [key, { page, button }] of panes) {
      button.setAttribute("aria-pressed", String(key === name));
      page.hidden = key !== name;
      if (key === name) {
        page.scrollTop = 0;
        button.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    }
    if (name === "History") $("activity").open = true;
    if (
      name === "Voice" &&
      $("replyOptions").hidden &&
      $("voiceOptions").hidden
    ) {
      $("languageHint").title = tr("Voice options depend on your connection.");
    }
  }
  return { attach, show, relabel };
})();
