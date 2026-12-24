const { BrowserWindow, ipcMain, dialog, shell } = require("electron");
const path = require("node:path");
const links = {
  reference: "https://cua.ai/docs/cua-driver/reference",
  platforms: "https://cua.ai/docs/cua-driver/concepts/platform-support",
  themes:
    "https://github.com/trycua/cua/blob/cua-driver-rs-v0.85.0/libs/cua-driver/docs/cursor-themes.md",
};
function studio(
  cua,
  active,
  getI18n = () => ({
    locale: "en",
    messages: null,
    tr: (text, values = {}) =>
      text.replace(/\{([a-z]+)\}/g, (token, key) =>
        Object.hasOwn(values, key) ? String(values[key]) : token,
      ),
  }),
) {
  let win,
    apps = [],
    operation;
  const tr = (text, values) => getI18n().tr(text, values);
  const trusted = (e) =>
    win &&
    !win.isDestroyed() &&
    e.sender === win.webContents &&
    e.senderFrame === win.webContents.mainFrame;
  ipcMain.handle("studio:request", async (e, command, value) => {
    if (!trusted(e)) throw Error("Invalid sender");
    if (command === "help" && Object.hasOwn(links, value))
      return shell.openExternal(links[value]);
    if (command === "cancel") {
      operation?.abort();
      return;
    }
    if (operation || active())
      throw Error(tr("Stop the current action or voice session first."));
    const owner = win;
    const controller = (operation = new AbortController());
    const signal = controller.signal;
    try {
      const tools = await cua.connect();
      signal.throwIfAborted();
      if (command === "catalog") {
        const { locale, messages } = getI18n();
        const result = {
          locale,
          messages,
          version: cua.version,
          themeError: cua.themeError,
          platform: process.platform,
          tools: [...tools.values()].map(
            ({ name, inputSchema, description }) => ({
              name,
              inputSchema,
              description,
            }),
          ),
        };
        return result;
      }
      if (command === "apps") {
        apps = await cua.apps(signal);
        return apps
          .map(({ name, running, kind }, index) => ({
            name,
            running,
            kind,
            index,
          }))
          .sort((a, b) => a.name.localeCompare(b.name));
      }
      if (command === "launch" && Number.isInteger(value) && apps[value]) {
        const app = apps[value];
        const res = await cua.launch(app, signal);
        return res.summary || tr("Launch requested.");
      }
      if (
        command !== "run" ||
        !tools.has(value?.name) ||
        typeof value.args !== "string" ||
        value.args.length > 100000
      )
        throw Error(tr("Invalid tool request"));
      const args = JSON.parse(value.args);
      if (!args || Array.isArray(args) || typeof args !== "object")
        throw Error(tr("Expected an object"));
      const name = value.name;
      const { response } = await dialog.showMessageBox(owner, {
        type: "question",
        title: "OpenDive · Cua Driver",
        message: tr("Run {name} on this computer?", { name }),
        detail:
          tr(
            "The driver can read data and change apps or files. Only run arguments you understand.",
          ) +
          "\n\n" +
          JSON.stringify(args, null, 2),
        buttons: [tr("Cancel"), tr("Run once")],
        cancelId: 0,
        defaultId: 0,
        noLink: true,
      });
      if (response !== 1) return { text: tr("Cancelled.") };
      signal.throwIfAborted();
      if (active()) throw Error(tr("Another action is running"));
      const r = await cua.call(name, args, signal, true);
      if (
        name === "end_session" &&
        (!args.session || args.session === "OpenDive")
      )
        cua.close();
      const blocks = r.content || [];
      return {
        text: r.structuredContent
          ? JSON.stringify(r.structuredContent, null, 2)
          : blocks
              .filter((b) => b.type === "text")
              .map((b) => b.text)
              .join("\n"),
        images: blocks
          .filter(
            (b) =>
              b.type === "image" &&
              /^image\/(?:png|jpeg|webp)$/.test(b.mimeType),
          )
          .map((b) => "data:" + b.mimeType + ";base64," + b.data),
        error: r.isError,
      };
    } finally {
      if (operation === controller) operation = null;
    }
  });
  return {
    running: () => !!operation,
    cancel: () => operation?.abort(),
    refreshLanguage() {
      if (!win || win.isDestroyed()) return;
      const { locale, messages } = getI18n();
      win.setTitle(tr("OpenDive · Apps & tools"));
      win.webContents.send("studio:i18n", { locale, messages });
    },
    open() {
      if (win && !win.isDestroyed()) {
        win.show();
        return;
      }
      win = new BrowserWindow({
        width: 850,
        height: 640,
        minWidth: 660,
        minHeight: 475,
        show: false,
        backgroundColor: "#211923",
        titleBarStyle: "hidden",
        ...(process.platform === "darwin"
          ? { trafficLightPosition: { x: 16, y: 15 } }
          : {
              titleBarOverlay: {
                color: "#211923",
                symbolColor: "#ffede2",
                height: 44,
              },
            }),
        autoHideMenuBar: true,
        title: tr("OpenDive · Apps & tools"),
        icon: path.join(__dirname, "../assets/icon.png"),
        webPreferences: {
          preload: path.join(__dirname, "studio-preload.js"),
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
        },
      });
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("will-navigate", (e) => e.preventDefault());
      win.webContents.once("did-finish-load", () => {
        if (!win || win.isDestroyed()) return;
        const { locale, messages } = getI18n();
        win.webContents.send("studio:i18n", { locale, messages });
      });
      win.once("ready-to-show", () => win?.show());
      win.once("closed", () => {
        operation?.abort();
        apps = [];
        win = null;
      });
      win.loadFile(path.join(__dirname, "studio.html"));
    },
  };
}
module.exports = studio;
