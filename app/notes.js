// Drafts stay local until the user saves Settings. Window discovery only runs
// when the user expands this section, and never changes the selected target.
const notesEditor = (() => {
  let value = () => undefined;
  let relabel = () => {};
  const element = (parent, tag, text = "") => {
    const node = document.createElement(tag);
    if (tag === "button") node.type = "button";
    node.textContent = text;
    parent.append(node);
    return node;
  };
  function load(settings) {
    const root = $("appNotes");
    root.open = false;
    root.replaceChildren();
    const saved = settings.appNotes || { enabled: false, apps: [] };
    const summary = element(root, "summary");
    const summaryLabel = document.createTextNode(tr("App notes"));
    const badge = document.createElement("span");
    summary.append(summaryLabel, badge);
    const label = element(root, "label");
    label.className = "row";
    const toggleLabel = document.createTextNode(
      tr("Share notes with the model"),
    );
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.checked = saved.enabled;
    label.append(toggleLabel, toggle);
    const hint = element(
      root,
      "p",
      tr(
        "Stored locally. Your model only receives notes for the app selected in Background mode, matched by name. Avoid secrets. Changing models turns sharing off.",
      ),
    );
    const picker = element(root, "div");
    picker.className = "notesPicker";
    const select = element(picker, "select");
    select.setAttribute("aria-label", tr("Choose an app"));
    const refresh = element(picker, "button", tr("Refresh"));
    const status = element(root, "p");
    status.setAttribute("role", "status");
    const list = element(root, "div");
    const add = element(root, "button", tr("+ Add a note"));
    const drafts = new Map(
      saved.apps.map(({ name, lines }) => [name, [...lines]]),
    );
    let active = "",
      running = [],
      noticeKey = "";
    value = () => {
      const apps = [];
      for (const [name, values] of drafts) {
        const lines = values.map((line) => line.trim()).filter(Boolean);
        if (lines.length) apps.push({ name, lines });
      }
      return { enabled: toggle.checked, apps };
    };
    const update = () => {
      const apps = value().apps;
      const full = apps.length >= 10;
      const capped = full && !apps.some((a) => a.name === active);
      badge.textContent = toggle.checked ? apps.length + " / 10" : tr("Off");
      status.textContent = capped
        ? tr("Limit of 10 apps. Clear one to add another.")
        : noticeKey
          ? tr(noticeKey)
          : "";
      status.hidden = !status.textContent;
      add.hidden = !active || capped || drafts.get(active)?.length >= 5;
    };
    toggle.onchange = update;
    function render(focusIndex) {
      list.replaceChildren();
      const rows = drafts.get(active) || [];
      rows.forEach((text, index) => {
        const row = element(list, "div");
        row.className = "notesLine";
        const input = element(row, "input");
        input.type = "text";
        input.autocomplete = "off";
        input.maxLength = 200;
        input.placeholder = tr("Use short paragraphs");
        input.setAttribute(
          "aria-label",
          tr("Note {number} · {app}", { number: index + 1, app: active }),
        );
        input.value = text;
        input.oninput = () => {
          rows[index] = input.value;
          update();
        };
        input.onkeydown = (event) => {
          if (event.key !== "Enter" || event.isComposing) return;
          event.preventDefault();
          if (input.value.trim() && !add.hidden) add.click();
        };
        const remove = element(row, "button", "×");
        remove.setAttribute(
          "aria-label",
          tr("Remove note {number}", { number: index + 1 }),
        );
        remove.onclick = () => {
          rows.splice(index, 1);
          render(Math.min(index, rows.length - 1));
          if (!rows.length) add.focus();
        };
        if (focusIndex === index) input.focus();
      });
      update();
    }
    add.onclick = () => {
      const rows = drafts.get(active);
      if (!rows || add.hidden) return;
      const blank = rows.findIndex((line) => !line.trim());
      if (blank < 0) rows.push("");
      render(blank < 0 ? rows.length - 1 : blank);
    };
    function choose(name) {
      if (active && !drafts.get(active).some((line) => line.trim()))
        drafts.delete(active);
      active = name;
      if (name && !drafts.has(name)) drafts.set(name, []);
      render();
      if (name && !drafts.get(name).length && !add.hidden) add.click();
    }
    select.onchange = () => choose(select.value);
    function choices() {
      const names = [...new Set([...drafts.keys(), ...running])];
      names.sort((a, b) => a.localeCompare(b));
      const placeholder = tr("Choose an app");
      select.setAttribute("aria-label", placeholder);
      select.replaceChildren(new Option(placeholder, ""));
      for (const name of names) select.add(new Option(name, name));
      select.value = active;
      update();
    }
    relabel = () => {
      if (!root.contains(select)) return;
      summaryLabel.data = tr("App notes");
      toggleLabel.data = tr("Share notes with the model");
      hint.textContent = tr(
        "Stored locally. Your model only receives notes for the app selected in Background mode, matched by name. Avoid secrets. Changing models turns sharing off.",
      );
      const placeholder = tr("Choose an app");
      select.setAttribute("aria-label", placeholder);
      if (select.options.length) select.options[0].textContent = placeholder;
      refresh.textContent = tr("Refresh");
      add.textContent = tr("+ Add a note");
      render();
    };
    refresh.onclick = async () => {
      refresh.disabled = true;
      try {
        const apps = await dive.invoke("windows", "appNotes");
        if (!root.contains(select)) return;
        running = apps.filter(
          (name) =>
            typeof name === "string" &&
            name.trim() &&
            name === name.trim() &&
            name.length <= 256 &&
            !/[\p{Cc}\p{Cf}]/u.test(name),
        );
        noticeKey = running.length ? "" : "Open an app and refresh.";
      } catch {
        noticeKey =
          "Couldn’t list running apps. Saved notes are still editable.";
      } finally {
        refresh.disabled = false;
        if (root.contains(select)) choices();
      }
    };
    root.ontoggle = () => {
      if (root.open && !refresh.disabled) refresh.click();
    };
    choices();
    if (saved.apps.length) {
      select.value = saved.apps[0].name;
      choose(select.value);
    }
  }
  return { load, relabel: () => relabel(), value: () => value() };
})();
