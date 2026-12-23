const $ = (id) => document.getElementById(id);
let catalog,
  apps,
  mode = "overview",
  current,
  running = false,
  localeReady = false,
  statusKey = "";
const call = window.studio;
document.body.classList.toggle("mac", window.studioPlatform === "darwin");
const views = ["overview", "apps", "tools"];
function status(text, key = "") {
  statusKey = key;
  $("status").textContent = text;
}
function output(text) {
  const pre = document.createElement("pre");
  pre.textContent = text;
  $("output").append(pre);
}
function applyCatalogLabels() {
  if (!catalog) return;
  $("connection").textContent = tr("Connected");
  $("version").textContent = "Cua Driver " + catalog.version;
  $("tools").textContent = tr("Advanced tools · {count}", {
    count: catalog.tools.length,
  });
  $("hint").textContent =
    (catalog.themeError ? tr("Custom theme unavailable. ") : "") +
    tr(
      {
        win32: "Some elevated windows and background gestures are unavailable.",
        darwin:
          "Allow Accessibility and Screen Recording for OpenDive in System Settings.",
        linux:
          "Wayland support depends on your compositor. GNOME may require the Cua Shell helper.",
      }[catalog.platform] || "",
    );
}
function show(item, button) {
  if (running) return;
  current = item;
  for (const b of $("items").children)
    b.setAttribute("aria-pressed", String(button === b));
  $("detail").scrollTop = 0;
  $("output").replaceChildren();
  status("");
  $("heading").textContent = item?.name || tr("No matches");
  $("tool").hidden = !item || mode !== "tools";
  $("run").hidden = !item;
  if (!item) {
    $("desc").textContent = tr("Try a different search.");
    return;
  }
  if (mode === "apps") {
    $("desc").textContent = [
      item.kind,
      item.running ? tr("Running") : tr("Installed"),
    ]
      .filter(Boolean)
      .join(" · ");
    $("run").textContent = tr("Open app");
  } else {
    $("desc").textContent = item.description;
    $("schema").textContent = JSON.stringify(item.inputSchema, null, 2);
    const fields = item.inputSchema.properties || {};
    const args = {};
    for (const k of item.inputSchema.required || []) {
      const f = fields[k] || {};
      args[k] =
        k === "session"
          ? "OpenDive"
          : (f.default ??
            f.enum?.[0] ??
            { boolean: false, array: [], object: {}, integer: 0, number: 0 }[
              f.type
            ] ??
            "");
    }
    $("args").value = JSON.stringify(args, null, 2);
    $("run").textContent = tr("Review & run");
  }
}
function updateCount() {
  const count = $("items").childElementCount;
  $("count").textContent =
    count === 1
      ? tr("{count} result", { count })
      : tr("{count} results", { count });
}
function filter() {
  const q = $("search").value.trim().toLowerCase().replaceAll(" ", "_");
  const rows = (mode === "tools" ? catalog?.tools : apps) || [];
  $("items").replaceChildren();
  let first;
  for (const item of rows) {
    if (!item.name.toLowerCase().replaceAll(" ", "_").includes(q)) continue;
    const b = document.createElement("button");
    b.textContent = item.name;
    b.onclick = () => show(item, b);
    $("items").append(b);
    first ??= item;
  }
  updateCount();
  $("items").scrollTop = 0;
  show(first, $("items").firstChild);
}
function lock(flag) {
  running = flag;
  for (const id of ["search", "refresh", ...views, "args", "run"])
    $(id).disabled = flag;
  for (const b of document.querySelectorAll("[data-view]")) b.disabled = flag;
  $("cancel").hidden = !flag;
}
function applyLocale({ locale, messages }) {
  localeReady = true;
  setUiLanguage(locale, messages);
  document.title = tr("OpenDive · Apps & tools");
  $("search").placeholder =
    mode === "apps"
      ? tr("Find an installed application")
      : tr("Find a tool, e.g. scroll");
  if (catalog) applyCatalogLabels();
  else
    $("connection").textContent = running
      ? tr("Connecting…")
      : tr("Unavailable");
  if (statusKey) $("status").textContent = tr(statusKey);
  for (const img of $("output").querySelectorAll("img"))
    img.alt = tr("Cua Driver result");
  if (mode === "overview") return;
  updateCount();
  if (!current) {
    $("heading").textContent = tr("No matches");
    $("desc").textContent = tr("Try a different search.");
    return;
  }
  if (mode === "apps") {
    $("desc").textContent = [
      current.kind,
      current.running ? tr("Running") : tr("Installed"),
    ]
      .filter(Boolean)
      .join(" · ");
    $("run").textContent = tr("Open app");
  } else {
    $("run").textContent = tr("Review & run");
  }
}
async function load(next) {
  if (running) return;
  mode = next;
  current = apps = catalog = null;
  $("count").textContent = "";
  $("summary").hidden = mode !== "overview";
  document.querySelector("main").hidden = document.querySelector(
    ".search",
  ).hidden = mode === "overview";
  for (const id of views)
    $(id).setAttribute("aria-pressed", String(mode === id));
  $("search").value = "";
  $("search").placeholder =
    mode === "apps"
      ? tr("Find an installed application")
      : tr("Find a tool, e.g. scroll");
  $("items").replaceChildren();
  $("heading").textContent = "";
  $("desc").textContent = "";
  $("tool").hidden = $("run").hidden = true;
  $("output").replaceChildren();
  lock(true);
  status(
    mode === "overview" ? "" : tr("Loading…"),
    mode === "overview" ? "" : "Loading…",
  );
  $("connection").textContent = tr("Connecting…");
  $("connection").classList.remove("online");
  $("version").textContent = "Cua Driver";
  $("hint").textContent = "";
  try {
    catalog = await call("catalog");
    if (catalog?.locale && !localeReady) {
      localeReady = true;
      setUiLanguage(catalog.locale, catalog.messages);
      document.title = tr("OpenDive · Apps & tools");
      $("search").placeholder =
        mode === "apps"
          ? tr("Find an installed application")
          : tr("Find a tool, e.g. scroll");
    }
    $("connection").classList.add("online");
    applyCatalogLabels();
    if (mode === "apps") apps = await call("apps");
    status("");
  } catch (e) {
    if (!catalog) $("connection").textContent = tr("Unavailable");
    status(
      tr(
        e.message.replace(
          /^Error invoking remote method 'studio:request': Error: /,
          "",
        ),
      ),
    );
  } finally {
    lock(false);
    if (mode !== "overview") {
      $("search").disabled = !(mode === "apps" ? apps : catalog);
      if (!$("search").disabled) filter();
      $("search").focus();
    }
  }
}
for (const id of views) $(id).onclick = () => load(id);
for (const b of document.querySelectorAll("[data-view]"))
  b.onclick = () => load(b.dataset.view);
$("refresh").onclick = () => load(mode);
$("search").oninput = filter;
$("cancel").onclick = () => call("cancel");
for (const b of document.querySelectorAll("[data-help]"))
  b.onclick = () => call("help", b.dataset.help);
$("run").onclick = async () => {
  if (!current || running) return;
  lock(true);
  status(tr("Waiting for Cua Driver…"), "Waiting for Cua Driver…");
  $("output").replaceChildren();
  try {
    if (mode === "apps") status(await call("launch", current.index));
    else {
      const args = $("args").value;
      JSON.parse(args);
      const r = await call("run", { name: current.name, args });
      const key = r.error ? "Tool refused the request" : "Result";
      status(tr(key), key);
      output(r.text);
      for (const url of r.images || []) {
        const img = document.createElement("img");
        img.src = url;
        img.alt = tr("Cua Driver result");
        $("output").append(img);
      }
      $("output").scrollIntoView({ block: "start" });
    }
  } catch (e) {
    status(tr(e.message));
  } finally {
    lock(false);
  }
};
window.onStudioI18n?.(applyLocale);
load(mode);
