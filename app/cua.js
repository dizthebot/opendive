const path = require("node:path");
const fs = require("node:fs");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { pathToFileURL } = require("node:url");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const {
  StdioClientTransport,
} = require("@modelcontextprotocol/sdk/client/stdio.js");
const label = "OpenDive";
const sunset = "app.opendive.halo";
const env = { DO_NOT_TRACK: "1" };
for (const k of [
  "DISPLAY",
  "XAUTHORITY",
  "XDG_RUNTIME_DIR",
  "XDG_SESSION_TYPE",
  "XDG_CURRENT_DESKTOP",
  "DBUS_SESSION_BUS_ADDRESS",
  "WAYLAND_DISPLAY",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_DATA_DIRS",
  "LOCALAPPDATA",
  "APPDATA",
  "PROGRAMDATA",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "ProgramW6432",
  "TEMP",
  "TMP",
  "TMPDIR",
  "LANG",
  "LC_ALL",
])
  if (process.env[k]) env[k] = process.env[k];
if (process.platform === "linux" && env.WAYLAND_DISPLAY)
  env.CUA_DRIVER_RS_ENABLE_WAYLAND = "1";
const launchNames = {
  __proto__: null,
  chrome: ["Google Chrome"],
  edge: ["Microsoft Edge"],
  vscode: ["Visual Studio Code"],
  word: ["Microsoft Word"],
  teams: ["Microsoft Teams"],
  notepad: ["Bloc-notes Windows", "Bloc-notes", "Notepad"],
  notes:
    process.platform === "win32"
      ? ["Bloc-notes Windows", "Bloc-notes", "Notepad"]
      : ["Notes"],
  calculator: ["Calculatrice Windows", "Calculatrice", "Calculator"],
  files: ["File Explorer", "Explorateur de fichiers", "Finder"],
  settings: ["Settings", "Paramètres", "System Settings"],
  textedit: ["TextEdit", "Notepad", "Bloc-notes"],
};
const normalize = (s) =>
  s.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu, " ");
function appsFrom(data) {
  return (
    Array.isArray(data) ? data : data.apps || data.applications || []
  ).filter(
    (a) =>
      typeof a.name === "string" &&
      a.name.trim() &&
      (a.launch_path || a.bundle_id || a.path || a.desktop_id || a.aumid),
  );
}
function resolveApp(apps, query) {
  for (const possible of [query, ...(launchNames[normalize(query)] || [])]) {
    const matches = apps.filter(
      (a) => normalize(a.name) === normalize(possible),
    );
    if (matches.length > 1)
      throw Error("Multiple matches. Choose the app under Apps & tools.");
    if (matches.length) return matches[0];
  }
}
// Exact names win. Only consider whole names with an optional publisher
// and version. Do not rank arbitrary substrings or discard + and #.
function suggestApp(apps, query) {
  function key(s) {
    return normalize(s)
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/[\s.-]/gu, "");
  }
  const q = key(query);
  if (!/^[\p{L}\d+#]{3,}$/u.test(q)) return;
  const matches = apps.filter(({ name }) => {
    if (/\b(uninstall|désinstaller|remove|setup|installer)\b/iu.test(name))
      return false;
    const product = normalize(name).replace(
      /^(microsoft|adobe|google|apple|mozilla|windows) /u,
      "",
    );
    return (
      [name, product, product.replace(/\s+v?\d+(\.\d+)*$/u, "")].some(
        (n) => key(n) === q,
      ) ||
      (q === "code" && normalize(name) === "visual studio code")
    );
  });
  if (matches.length > 1)
    throw Error("Multiple matches. Use the full app name.");
  return matches[0];
}
function appArgs(app, properties) {
  for (const key of [
    "aumid",
    "launch_path",
    "bundle_id",
    "desktop_id",
    "path",
    "name",
  ])
    if (properties[key] && app[key]) return { [key]: app[key] };
  throw Error("No native launch target for this app.");
}
function unpack(result, name) {
  // A failed postcondition can follow a delivered click. Keep the driver's
  // per-step record so the agent can inspect the result without retrying.
  if (
    name === "run_steps" &&
    result.isError &&
    Array.isArray(result.structuredContent?.steps)
  )
    return { ...result.structuredContent, ok: false };
  if (result.isError) {
    const text =
      result.content.find((b) => b.type === "text")?.text || "Request refused";
    // Only explicit MCP tool failures with no possible side effect may
    // be handed back for replanning. Transport failures remain ambiguous.
    if (
      [
        "get_window_state",
        "verify_state",
        "list_windows",
        "get_browser_state",
      ].includes(name) ||
      (name === "run_steps" &&
        text.startsWith("run_steps rejected before running anything:"))
    ) {
      throw Object.assign(
        Error(
          name === "run_steps"
            ? "Cua rejected run_steps before execution. No step ran. Check the target and arguments against the tool schema."
            : "Cua could not read the requested state with " +
                name +
                ". Check the target and arguments. No input was sent.",
        ),
        { code: "MCP_NO_INPUT" },
      );
    }
    // The pinned Windows driver rejects this revision *before* dispatch.
    // Never infer that from an arbitrary error mentioning a stale target.
    if (
      name === "click" &&
      /^click refused: the window's tree changed since ui_tree_revision \d+ \(now \d+\)\. Read it again with get_window_state \(since: <snapshot_id>\) and plan the action from that read\.$/.test(
        text.trim(),
      )
    ) {
      throw Object.assign(Error("Paused · The target changed. Ask again."), {
        code: "CUA_NO_MOUSE_INPUT",
      });
    }
    if (/^foreground_unavailable:/.test(text)) {
      // Windows SendInput checks foreground both BEFORE and AFTER
      // injection. Only the exact postcondition proves dispatch, not effect.
      if (
        ["click", "right_click", "double_click"].includes(name) &&
        /^foreground_unavailable: exact target HWND 0x[\da-f]+ or a verified same-process post-action window was not foreground after the click \(actual foreground HWND 0x[\da-f]+\)$/i.test(
          text.trim(),
        )
      ) {
        const error = Error(
          "Click sent. Another window took focus. Check the result before continuing.",
        );
        error.code = "CUA_CLICK_SENT_FOCUS_CHANGED";
        throw error;
      }
      if (
        /no mouse input was sent|disappeared before mouse input could be sent/.test(
          text,
        )
      )
        throw Object.assign(
          Error(
            "Paused · Windows could not activate the target. No click was sent.",
          ),
          { code: "CUA_NO_MOUSE_INPUT" },
        );
      throw Object.assign(
        Error(
          "Windows could not confirm focus. Check the result before continuing.",
        ),
        { code: "CUA_TOOL_ERROR" },
      );
    }
    throw Object.assign(Error("Cua Driver · " + text.slice(0, 600)), {
      code: "CUA_TOOL_ERROR",
    });
  }
  if (result.structuredContent) return result.structuredContent;
  const text = result.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}
function embeddedEntry(appRoot = path.dirname(__dirname)) {
  if (path.basename(appRoot) !== "app.asar")
    return "@trycua/cua-driver/embedded";
  // The SDK resolves its dynamic library relative to its own modules. Import
  // from real unpacked files so native dlopen receives a filesystem path.
  return pathToFileURL(
    path.join(
      path.dirname(appRoot),
      "app.asar.unpacked",
      "node_modules",
      "@trycua",
      "cua-driver",
      "dist",
      "embedded.js",
    ),
  ).href;
}
class Cua {
  constructor(root, themeFile, prefs = () => ({})) {
    this.exe = path.join(
      root,
      process.platform === "win32" ? "cua-driver.exe" : "cua-driver",
    );
    this.themeFile = themeFile;
    this.prefs = prefs;
    this.available = fs.existsSync(this.exe);
  }
  async connect() {
    if (this.retired)
      throw Error("Browser disconnected. Reconnect in Preferences.");
    if (!this.available)
      throw Error(
        "Cua Driver missing. Run npm run driver or reinstall OpenDive.",
      );
    if (!this.ready) {
      // Declarations can be sent as soon as listTools completes. Calls
      // still wait for the session and cursor, even when discovery is fast.
      const discovery = (this.discovery = this.start());
      this.ready = discovery
        .then(async (tools) => {
          if (this.discovery !== discovery) throw Error("Session ended");
          await this.request("start_session", { session: label });
          if (this.discovery !== discovery) throw Error("Session ended");
          await this.cursor();
          if (this.discovery !== discovery) throw Error("Session ended");
          return tools;
        })
        .catch((e) => {
          if (this.discovery === discovery) this.close();
          throw e;
        });
    }
    return this.ready;
  }
  async start() {
    const client = (this.client = new Client({
      name: "OpenDive",
      version: require("../package.json").version,
    }));
    // The default tools are packed. Discovery and per-tool permissions
    // require the full catalog, as provided by the embedded macOS host.
    let config = {
      command: this.exe,
      args: [
        "mcp",
        "--direct",
        "--legacy-mcp",
        ...(this.browserMode === "existing"
          ? ["--grant", "existing-profile"]
          : []),
      ],
      env,
    };
    // macOS overlays require the driver's AppKit service on the main thread.
    if (process.platform === "darwin" && !this.browserMode) {
      const { EmbeddedCuaDriverHost } = await import(embeddedEntry());
      if (this.client !== client) throw Error("Session ended");
      const host = (this.host = new EmbeddedCuaDriverHost(
        this.exe,
        "app.opendive.desktop",
      ));
      const { mcp } = await host.start();
      if (this.client !== client) throw Error("Session ended");
      config = {
        command: mcp.command,
        args: mcp.args,
        env: {
          ...env,
          ...Object.fromEntries(
            mcp.environment.map(({ name, value }) => [name, value]),
          ),
        },
      };
    }
    const transport = new StdioClientTransport({
      ...config,
      stderr: "ignore",
    });
    client.onclose = () => {
      if (client === this.client) {
        this.close();
      }
    };
    await client.connect(transport, { timeout: 15000 });
    const tools = new Map();
    let cursor;
    do {
      const page = await client.listTools({ cursor });
      for (const t of page.tools) tools.set(t.name, t);
      cursor = page.nextCursor;
    } while (cursor);
    if (this.client !== client) throw Error("Session ended");
    this.tools = tools;
    this.version = client.getServerVersion()?.version;
    return tools;
  }
  async cursor() {
    const {
      showCursor = true,
      slow = false,
      cuaTheme = "sunset",
    } = this.prefs();
    const style = JSON.stringify([showCursor, slow, cuaTheme]);
    if (style === this.style) return;
    try {
      const options = { session: label, enabled: showCursor };
      if (showCursor) {
        this.themeError = false;
        if (cuaTheme === "sunset") {
          try {
            const cli = (...args) =>
              promisify(execFile)(this.exe, ["cursor-theme", ...args], {
                windowsHide: true,
                timeout: 8000,
                env: {
                  ...require("@modelcontextprotocol/sdk/client/stdio.js").getDefaultEnvironment(),
                  ...env,
                },
              });
            if (!(await cli("list")).stdout.split(/\s+/).includes(sunset))
              await cli("install", this.themeFile);
          } catch {
            this.themeError = true;
          }
        }
        const theme =
          cuaTheme === "sunset" && !this.themeError ? sunset : "cua.default";
        options.theme = { theme_id: theme };
        options.motion = {
          style: "signature_arc",
          idle_hide_ms: 4000,
          timing: "fixed",
          glide_duration_ms: slow ? 540 : 180,
          effects: { ripple: "on", glow: "on" },
        };
      }
      if (this.browserMode) {
        // The isolated tab driver still uses the three pre-0.86 tools.
        await this.request("set_agent_cursor_enabled", {
          session: label,
          enabled: showCursor,
        });
        if (showCursor) {
          await this.request("set_agent_cursor_theme", {
            session: label,
            ...options.theme,
          });
          await this.request("set_agent_cursor_motion", {
            session: label,
            ...options.motion,
          });
        }
      } else {
        await this.request("set_agent_cursor", options);
      }
    } catch (e) {
      // A host without a graphical session can still inspect the catalog.
      if (!/agent cursor overlay is unavailable/i.test(e.message)) throw e;
      this.themeError = true;
      this.overlayError = e.message;
    }
    this.style = style;
  }
  async request(name, args, signal, raw = false) {
    signal?.throwIfAborted();
    if (!this.client || !this.tools.has(name))
      throw Error("Cua tool unavailable on this system: " + name);
    const params = { ...args };
    if (
      this.tools.get(name).inputSchema.properties?.session &&
      !Object.hasOwn(params, "session")
    )
      params.session = label;
    const client = this.client;
    try {
      const result = await client.callTool(
        { name, arguments: params },
        undefined,
        {
          signal,
          timeout:
            name === "browser_prepare"
              ? 150000
              : name === "check_permissions"
                ? 90000
                : 30000,
        },
      );
      signal?.throwIfAborted();
      // The dedicated browser session handles connection refusals locally.
      // Keep their structured reason even when MCP also marks a tool error.
      if (
        !raw &&
        this.browserMode &&
        result.isError &&
        result.structuredContent?.refusal &&
        (name === "browser_prepare" ||
          (this.browserMode === "existing" && name === "get_browser_state"))
      )
        return { refusal: result.structuredContent.refusal };
      return raw ? result : unpack(result, name);
    } catch (e) {
      if (client === this.client && (signal?.aborted || e.code === -32001)) {
        // The MCP SDK closes stdin, then waits up to two seconds before
        // terminating the child. A direct run_steps can still send clicks
        // in that interval. Stop only our live direct transport, never an
        // embedded host, the target app, or a replacement session.
        if (
          name === "run_steps" &&
          !this.host &&
          client.transport instanceof StdioClientTransport
        ) {
          const pid = client.transport.pid;
          if (Number.isSafeInteger(pid) && pid > 1 && pid !== process.pid) {
            try {
              process.kill(pid, "SIGTERM");
            } catch (error) {
              if (error.code !== "ESRCH")
                console.warn("Cua sequence termination failed", error.code);
            }
          }
        }
        this.close();
      }
      throw e;
    }
  }
  async call(name, args = {}, signal, raw = false) {
    await this.connect();
    signal?.throwIfAborted();
    return this.request(name, args, signal, raw);
  }
  async apps(signal) {
    return appsFrom(await this.call("list_apps", {}, signal));
  }
  // Never upgrade the shared desktop runtime. A browser grant must not
  // survive a transport loss or be reused by Studio or an external agent.
  browserSession(mode) {
    // The 0.85 desktop runtime replaced tab controls with raw CDP. Keep
    // scoped sessions on the final driver with typed, ref-based actions.
    const child = new Cua(
      path.join(path.dirname(this.exe), "browser"),
      this.themeFile,
      this.prefs,
    );
    child.browserMode = mode;
    return child;
  }
  browserTools() {
    // Discover schemas without a profile grant, cursor or browser session.
    // Only the explicit connection flow in Access may request a grant.
    if (!this.tabCatalog) {
      const probe = this.browserSession("catalog");
      this.tabCatalog = probe
        .start()
        .then((tools) => {
          const { fields } = require("./browser");
          return new Map(
            [...tools].filter(([name]) => Object.hasOwn(fields, name)),
          );
        })
        .catch((error) => {
          this.tabCatalog = null;
          throw error;
        })
        .finally(() => probe.close());
    }
    return this.tabCatalog;
  }
  async disconnectBrowser() {
    if (!this.browserMode) return;
    this.retired = true;
    if (this.client && this.tools)
      await this.request("end_session", {}).catch(() => {});
    await this.close();
  }
  async launch(app, signal) {
    await this.connect();
    return this.request(
      "launch_app",
      appArgs(app, this.tools.get("launch_app").inputSchema.properties),
      signal,
    );
  }
  close() {
    if (this.browserMode) this.retired = true;
    const c = this.client;
    this.ready = this.discovery = null;
    this.client = null;
    this.style = null;
    const host = this.host;
    this.host = null;
    if (!c && !host) return this.closing;
    this.closing = (async () => {
      await c?.close().catch(() => {});
      if (host) {
        try {
          await host.stop();
        } finally {
          host.uniffiDestroy();
        }
      }
    })().catch(() => {});
    return this.closing;
  }
}
module.exports = {
  Cua,
  resolveApp,
  suggestApp,
  appArgs,
  appsFrom,
  normalize,
  embeddedEntry,
};
