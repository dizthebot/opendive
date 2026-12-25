process.on("uncaughtException", (e) => {
  console.error(e);
  process.exitCode = 1;
});
// These independent suites share one Electron process. A slow renderer
// launch must not consume the time needed by the later audio assertions.
// Keep individual poll limits and a bounded watchdog for each phase.
let phase = "startup, controls and setup";
let started = performance.now();
const watchdog = setTimeout(() => {
  console.error("Smoke timeout in " + phase);
  process.exit(1);
}, 35000).unref();
function nextPhase(name) {
  console.log("Smoke:", phase, Math.round(performance.now() - started), "ms");
  if (!name) return clearTimeout(watchdog);
  phase = name;
  started = performance.now();
  watchdog.refresh();
}
const {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  nativeImage,
  session,
} = require("electron");
const { setTimeout: wait } = require("node:timers/promises");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const dir = fs.mkdtempSync(
  require("node:path").join(require("node:os").tmpdir(), "opendive-test-"),
);
app.setPath("userData", dir);
// Keep a login entry out of the real desktop config while the smoke test runs.
const xdg = require("node:path").join(dir, "xdg");
process.env.XDG_CONFIG_HOME = xdg;
app.getPreferredSystemLanguages = () => ["en-US"];
delete process.env.OPENAI_API_KEY;
delete process.env.AI_GATEWAY_API_KEY;
delete process.env.DEEPSEEK_API_KEY;
process.env.OPENDIVE_CUSTOM_API_KEY = "synthetic-gateway-key";
process.env.OPENDIVE_CUSTOM_BASE_URL = "https://gateway.example.com/team/v1/";
delete process.env.OPENROUTER_API_KEY;
delete process.env.TRUSTEDROUTER_API_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.HYPRLAND_INSTANCE_SIGNATURE;
// The screen is simulated here. Don’t ask GNOME to share the real one.
delete process.env.WAYLAND_DISPLAY;
delete process.env.OPENDIVE_WAYLAND_LOCAL;
if (process.platform === "linux") {
  const probe = require("node:path").join(__dirname, "smoke-wayland.js");
  for (const scenario of ["stale-hyprland", "no-display", "niri"]) {
    const { status, stderr, stdout } = require("node:child_process").spawnSync(
      process.execPath,
      [probe, dir, scenario],
      { encoding: "utf8", timeout: 8000 },
    );
    assert.equal(status, scenario === "niri" ? 0 : 1, scenario + "\n" + stderr);
    if (scenario === "niri") assert.match(stdout, /Local commands only/);
    else assert.match(stderr, /OPENDIVE_WAYLAND_LOCAL requires/);
  }
  console.log("Wayland local-only startup passed");
}
// Keep a reference to the same driver the command handler uses so tests
// can intercept all input, including the Linux factory's return value.
const driver =
  process.platform === "linux"
    ? require("../app/linux").linux()
    : require("../app/native");
if (process.platform === "linux") require("../app/linux").linux = () => driver;
// Every screen in this smoke test is a synthetic renderer frame. The native
// capture bridge is exercised separately against the packaged macOS app.
if (process.platform === "darwin") driver.captureScreen = undefined;
// Keep physical input on the host out of the simulated takeover scenarios.
if (process.platform === "win32") driver.mouseDown = () => false;
require("../app/codex").Server = class {
  async account() {
    return false;
  }
  close() {}
};
const start = performance.now();
// Keep local performance samples out of the public CI log.
const logTiming = (...args) => {
  if (!process.env.CI) console.log(...args);
};
// Deny display capture during the login-start check and count the requests.
// Wrapping here, before app/main registers its handler, keeps the real screen
// out of reach until a manual launch is expected to share it.
let denyDisplay = false;
let displayRequests = 0;
let displayWrapped = false;
app.whenReady().then(() => {
  const target = session.defaultSession;
  const register = target.setDisplayMediaRequestHandler.bind(target);
  target.setDisplayMediaRequestHandler = (handler) => {
    displayWrapped = true;
    return register((request, callback) => {
      if (!denyDisplay) return handler(request, callback);
      displayRequests++;
      callback({});
    });
  };
});
// Never dispatch actual pointer or keyboard input from synthetic desktop tests.
const { Cua } = require("../app/cua");
Cua.prototype.connect = async () => new Map();
Cua.prototype.cursor = async () => {};
Cua.prototype.call = async (name, args) => {
  if (name === "list_windows")
    return {
      windows: [
        {
          pid: 999999,
          window_id: 12,
          app_name: "Test Editor",
          title: "Synthetic",
          bounds: { x: 50, y: 10, width: 500, height: 300 },
        },
      ],
    };
  if (name === "get_desktop_state")
    return require("electron").screen.getPrimaryDisplay().bounds;
  if (name === "click") return driver.click(args);
  if (name === "scroll")
    return driver.scroll(
      args.amount * 120 * (args.direction === "down" ? 1 : -1),
    );
  if (name === "press_key") return driver.press(args.key);
  assert.fail("Unexpected native tool: " + name);
};
require("../app/main");
assert.equal(process.env.OPENDIVE_CUSTOM_API_KEY, undefined);
let whisperReady = true;
ipcMain.removeHandler("routerModels");
ipcMain.handle("routerModels", () => [
  { id: "google/gemini-4-neon", audio: true },
  { id: "anthropic/claude-haiku-5.5", audio: false },
]);
ipcMain.removeHandler("gatewayModels");
ipcMain.handle("gatewayModels", (_, id) => ({
  models: [
    { id: "google/vision" },
    { id: "google/gemini-4-neon-fast" },
    { id: "openai/gpt-5.4-mini" },
    ...(id === "trustedrouter" ? [{ id: "anthropic/claude-haiku-5.5" }] : []),
  ],
  speech:
    id === "custom" ||
    (["chatgpt", "openrouter", "trustedrouter"].includes(id) && whisperReady),
}));
ipcMain.removeHandler("localModels");
ipcMain.removeHandler("localSetup");
let guideData = {
  ollama: "qwen3-vl:4b-instruct",
  studio: "Qwen Local+adapter",
  speech: false,
};
ipcMain.handle("localSetup", () => guideData);
ipcMain.handle("localModels", (_, id) => ({
  models:
    id === "studio"
      ? ["Qwen Local+adapter"]
      : ["qwen3-vl:4b-instruct", "qwen3-vl:8b-instruct"],
  speech: id === "studio",
  error: "",
}));
app
  .whenReady()
  .then(async () => {
    if (process.platform === "darwin") {
      // Exercise the real native image transfer in Electron without requesting
      // screen access on CI. The bridge hands ownership of C memory to JS.
      const ffi = require("koffi");
      const { bindScreenCapture } = require("../app/screen-capture");
      const expected = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
      const pointer = ffi.alloc("uint8_t", expected.length);
      ffi.encode(pointer, "uint8_t", expected, expected.length);
      let freed = false;
      const captureScreen = bindScreenCapture({
        func(signature) {
          if (signature.startsWith("int opendive_capture_display"))
            return {
              async(_display, _edge, bytes, length, _message, _size, done) {
                bytes[0] = pointer;
                length[0] = expected.length;
                setImmediate(() => done(null, 0));
              },
            };
          return (value) => {
            assert.equal(value, pointer);
            ffi.free(value);
            freed = true;
          };
        },
      });
      assert.deepEqual(await captureScreen(1, 1440), expected);
      assert(freed);
      console.log("Native screenshot bytes copied and released in Electron");
    }
    let bar;
    for (let i = 0; i < 200; i++) {
      bar = BrowserWindow.getAllWindows().find(
        (w) => w.webContents.getURL().endsWith("bar.html") && w.isVisible(),
      );
      if (bar) break;
      await wait(50);
    }
    assert(bar, "Command window did not appear");
    // A login launch or a request for a different mode must leave this
    // session hidden. An explicit second launch in the same mode reveals it.
    bar.hide();
    const secondLaunch = (args, waylandOnly) =>
      app.emit("second-instance", {}, ["opendive", ...args], dir, {
        waylandOnly,
      });
    secondLaunch(["--login"], false);
    assert(!bar.isVisible());
    secondLaunch([], true);
    assert(!bar.isVisible());
    secondLaunch([], false);
    assert(bar.isVisible());
    await require("./smoke-controls")(bar);
    const run = (code) => bar.webContents.executeJavaScript(code);
    const check = async (code) => {
      for (let i = 0; i < 160; i++) {
        if (await run(code)) return;
        await wait(25);
      }
      throw Error(
        "Timeout waiting for " +
          code +
          " " +
          (await run("document.body.innerText")),
      );
    };
    assert(bar.isVisible());
    logTiming(
      "Visible after initial wait",
      Math.round(performance.now() - start),
      bar.getBounds(),
    );
    await check('!$("settings").hidden && $("provider").value==="gemini"');
    await check(
      '!$("replyOptions").hidden && $("speakReplies").checked && !$("geminiVoice").disabled',
    );
    if (await run('dive.invoke("activity").then(a=>a.windowSupport)')) {
      await run('$("listWindows").click()');
      await check('$("workWindow").options.length===2');
      await run('$("workWindow").selectedIndex=1;$("workWindow").onchange()');
      await check('workScope==="Test Editor"');
      assert.equal(
        await run('$("taskMode").textContent'),
        "Background · Test Editor",
      );
      await run('$("workWindow").selectedIndex=0;$("workWindow").onchange()');
      await check('workScope===""');
      console.log("Background target picker and exit passed");
    }
    if (await run('dive.invoke("activity").then(a=>a.guideSupport)')) {
      await run('refreshActivity("guide")');
      await run('dive.send("command","label Guide")');
      await check(
        'dive.invoke("activity").then(a=>a.entries[0]?.steps[0]?.state==="Shown")',
      );
      await run('dive.send("command","type test")');
      await check('$("answer").textContent.includes("Guide only explains")');
      await run("refreshActivity(false)");
      console.log("Guide marked the display and refused typing");
    }
    await run("refreshActivity(true)");
    await run('dive.send("command","scroll down")');
    await check('$("answer").textContent.includes("Nothing executed")');
    const history = await run('dive.invoke("activity")');
    assert(history.simulation);
    assert.equal(history.entries[0].steps[0].state, "Preview");
    assert.equal(history.entries[0].steps[0].action, "scroll");
    await run(
      'status("");dive.send("command","visit https://excalidraw.com/")',
    );
    await check(
      '$("answer").textContent.includes("excalidraw.com") && $("answer").textContent.includes("Nothing executed")',
    );
    assert.equal(
      (await run('dive.invoke("activity")')).entries[0].steps[0].state,
      "Preview",
    );
    await run("refreshActivity(false)");
    {
      const { shell } = require("electron");
      const open = shell.openExternal,
        originalCall = Cua.prototype.call;
      const urls = [];
      try {
        shell.openExternal = async (url) => urls.push(url);
        Cua.prototype.call = async function (name, args, ...rest) {
          if (name !== "launch_app")
            return originalCall.call(this, name, args, ...rest);
          assert.deepEqual(Object.keys(args), ["urls"]);
          urls.push(...args.urls);
        };
        await run(
          'status("");dive.send("command","visit https://excalidraw.com/")',
        );
        await check('$("answer").textContent.includes("Website requested")');
        assert.deepEqual(urls, ["https://excalidraw.com/"]);
        const activity = await run('dive.invoke("activity")');
        assert.equal(activity.entries[0].steps[0].state, "Sent");
        assert.doesNotMatch(JSON.stringify(activity), /excalidraw/i);
        console.log(
          "Explicit website command, simulation and redacted activity passed",
        );
      } finally {
        shell.openExternal = open;
        Cua.prototype.call = originalCall;
      }
    }
    assert.deepEqual(
      (await run('dive.invoke("activity","clear")')).entries,
      [],
    );
    await run('status("")');
    await run('$("geminiVoice").value="Kore"; $("geminiVoice").onchange()');
    assert.equal(
      await run('dive.invoke("settings").then(p=>p.geminiVoice)'),
      "Kore",
    );
    await run('$("speakReplies").click()');
    await check('!$("speakReplies").disabled && $("geminiVoice").disabled');
    assert.equal(
      await run('dive.invoke("settings").then(p=>p.speakReplies)'),
      false,
    );
    await run('$("speakReplies").click()');
    await check(
      '!$("geminiVoice").disabled && $("geminiVoice").value==="Kore"',
    );
    await check(
      '$("language").value==="auto" && $("language").options.length>150',
    );
    // Exercise the native height limit with a Preferences page that must scroll.
    await run('$("tabOptions").click()');
    assert.equal(await run('$("reviewMode").value'), "all");
    assert(
      await run(`(() => {
        const select = $("reviewMode");
        const [hint, risk] = select.getAttribute("aria-describedby").split(" ").map(id => document.getElementById(id));
        const warnings=Array.from(select.options, option=>{
          select.value=option.value;select.onchange();return hint.textContent;
        });
        select.value="all";select.onchange();
        return new Set(warnings).size===5 && warnings.slice(2).every(t=>t.includes("clipboard")) && risk.offsetHeight > 0 && select.querySelector('option[value="matters"]') && !$("voiceApproval").checked && select.offsetWidth > 0 && hint.offsetHeight > 0 &&
          select.closest("label").getBoundingClientRect().right <= innerWidth &&
          hint.textContent.includes("sensitive actions") && risk.textContent.includes("MCP");
      })()`),
    );
    const { screen } = require("electron");
    const matchDisplay = screen.getDisplayMatching;
    const display = screen.getDisplayMatching(bar.getBounds());
    try {
      screen.getDisplayMatching = () => ({
        ...display,
        workArea: { ...display.workArea, height: 514 },
      });
      await run(
        'document.querySelector("#optionsPage details").open = true; resizeBar()',
      );
      await check("innerWidth === 544 && Math.abs(innerHeight - 514) <= 1");
      await check(
        '$("settings").scrollWidth <= $("settings").clientWidth && [...$("settings").querySelectorAll("select")].every(s => !CSS.supports("appearance","base-select") || getComputedStyle(s).appearance === "base-select")',
      );
      await run('$("settings").scrollTop = $("settings").scrollHeight');
      assert(
        await run(
          '$("settings").scrollTop > 0 && $("save").getBoundingClientRect().bottom <= innerHeight',
        ),
      );
    } finally {
      screen.getDisplayMatching = matchDisplay;
      await run(
        'document.querySelector("#optionsPage details").open = false; resizeBar()',
      );
    }
    // People using local commands can skip onboarding entirely. This
    // preference must work without a saved connection or an API key.
    assert.equal(await run('$("shareControls").checked'), false);
    assert.equal(
      await run('dive.invoke("settings").then(p=>p.shareControls)'),
      false,
    );
    assert.equal(await run('$("pointerMode").value'), "adaptive");
    await run(
      '$("pointerMode").value="controller"; $("pointerMode").onchange()',
    );
    assert.equal(
      await run('dive.invoke("settings").then(p=>p.pointerMode)'),
      "controller",
    );
    assert.equal(
      JSON.parse(
        fs.readFileSync(
          require("node:path").join(dir, "preferences.json"),
          "utf8",
        ),
      ).pointerMode,
      "controller",
    );
    assert.equal(
      await run('$("windowsBar").hidden'),
      process.platform !== "win32",
    );
    assert(await run('$("replyCaptions").checked'));
    for (const enabled of [false, true]) {
      await run('$("replyCaptions").click()');
      await check('!$("replyCaptions").disabled');
      assert.equal(
        await run('dive.invoke("settings").then(p=>p.replyCaptions)'),
        enabled,
      );
    }
    if (process.platform === "win32") {
      const affinity = require("koffi")
        .load("user32.dll")
        .func("int GetWindowDisplayAffinity(void *, _Out_ uint32_t *)");
      for (const enabled of [true, false]) {
        for (const key of ["barInTaskbar", "captureBar"]) {
          await run('$("' + key + '").click()');
          await check('!$("' + key + '").disabled');
          assert.equal(
            await run('dive.invoke("settings").then(p=>p.' + key + ")"),
            enabled,
          );
        }
        const value = [0];
        assert(affinity(bar.getNativeWindowHandle().readBigUInt64LE(), value));
        assert.equal(value[0], enabled ? 0 : 0x11);
      }
      console.log(
        "Windows taskbar and native capture protection toggles passed",
      );
    }
    assert.equal(await run('$("showCursor").checked'), true);
    assert(
      await run(`(() => {
        const theme = $("cuaTheme");
        const style = getComputedStyle(theme);
        return theme.value === "sunset" && theme.offsetWidth > 0 &&
          style.borderRadius === getComputedStyle($("pointerMode")).borderRadius &&
          style.fontFamily.includes("DM Sans") &&
          theme.getBoundingClientRect().right <= innerWidth;
      })()`),
    );
    for (const theme of ["default", "sunset"]) {
      await run(`$("cuaTheme").value="${theme}"; $("cuaTheme").onchange()`);
      assert.equal(
        await run('dive.invoke("settings").then(p=>p.cuaTheme)'),
        theme,
      );
    }
    for (const enabled of [false, true]) {
      await run('$("showCursor").click()');
      await check('!$("showCursor").disabled');
      assert.equal(await run('$("cursorOptions").hidden'), !enabled);
      assert.equal(
        await run('dive.invoke("settings").then(p=>p.showCursor)'),
        enabled,
      );
    }
    // The login entry is opt-in and must be removable again. Linux writes an
    // autostart file; other platforms use Electron login items and skip here.
    assert.equal(await run('$("startAtLogin").checked'), false);
    if (process.platform === "linux") {
      const entry = require("node:path").join(
        xdg,
        "autostart",
        "opendive.desktop",
      );
      assert.equal(await run('$("startAtLogin").disabled'), false);
      await run('$("startAtLogin").checked=true;$("startAtLogin").onchange()');
      await check('!$("startAtLogin").disabled');
      assert.equal(
        await run('dive.invoke("settings").then(p=>p.startAtLogin)'),
        true,
      );
      assert.match(fs.readFileSync(entry, "utf8"), / --login$/m);
      await run('$("startAtLogin").checked=false;$("startAtLogin").onchange()');
      await check('!$("startAtLogin").disabled');
      assert.equal(
        await run('dive.invoke("settings").then(p=>p.startAtLogin)'),
        false,
      );
      assert.equal(fs.existsSync(entry), false);
      // A path that is not a folder must not stop the rest of Settings loading.
      const blocking = require("node:path").join(xdg, "autostart");
      fs.rmSync(blocking, { recursive: true, force: true });
      fs.writeFileSync(blocking, "not a folder");
      const broken = await run('dive.invoke("settings")');
      assert.equal(broken.startAtLogin, false);
      assert.match(broken.startAtLoginError, /autostart/);
      await run("openSettings()");
      assert.equal(await run('$("startAtLogin").disabled'), true);
      assert.match(await run('$("loginError").textContent'), /autostart/);
      await run('$("back").click()');
      fs.rmSync(blocking);
      const healed = await run('dive.invoke("settings")');
      assert.equal(healed.startAtLoginError, "");
      await run("openSettings()");
      assert.equal(await run('$("startAtLogin").disabled'), false);
      console.log("Start at login entry written and removed");
      console.log("Unreadable start at login status keeps settings usable");
    } else {
      assert.equal(await run('$("startAtLogin").disabled'), true);
      console.log("Start at login needs an installed app on this platform");
    }
    assert.equal(
      await run('dive.invoke("settings").then(p=>p.startedAtLogin)'),
      false,
    );
    await run('$("tabConnection").click()');
    console.log("Controller preference saved without a provider");
    for (let i = 0; i < 100 && bar.getBounds().height <= 300; i++)
      await wait(50);
    assert(bar.getBounds().height > 300);
    await check("window.innerWidth === 544");
    if (process.env.OPENDIVE_TEST_IMAGES)
      fs.writeFileSync(
        "/tmp/opendive-connect.png",
        (await bar.webContents.capturePage()).toPNG(),
      );
    await run('$("settings").requestSubmit()');
    await check(
      '$("setupError").textContent.includes("Google Gemini API key")',
    );
    assert.equal(await run("modelId()"), "gemini-4-live");
    // Review a suggestion without saving, enabling voice or moving a key.
    await run('$("key").value="unsaved";$("chooseSetup").click()');
    await check(
      'page==="Guide" && !$("guideChoices").hidden && $("settingsActions").hidden',
    );
    await run('$("settings").requestSubmit()');
    assert(await run('page==="Guide" && !voice && !stream'));
    await run('document.querySelector("[data-route=live]").click()');
    await check('$("guideModel").textContent==="gemini-4-live"');
    await run('$("useSetup").onclick()');
    assert(
      await run(
        'page==="Connection" && $("key").value==="unsaved" && !$("autoListen").checked',
      ),
    );
    await run('$("chooseSetup").click();suggest("live","routerlive")');
    await run('$("useSetup").onclick()');
    assert(
      await run(
        'selected()==="routerlive" && !$("key").value && modelId()==="google/gemini-3.8-live"',
      ),
    );
    await run(
      '$("autoListen").checked=true;$("shareControls").checked=true;$("modelList").value="google/gemini-live-1";$("modelList").onchange()',
    );
    assert(
      await run(
        '$("autoListen").checked && $("shareControls").checked && $("notice").textContent.includes("OpenRouter and Google")',
      ),
    );
    await run(
      '$("modelList").value="openai/gpt-realtime-2.1";$("modelList").onchange()',
    );
    assert(
      await run(
        '!$("autoListen").checked && !$("shareControls").checked && $("notice").textContent.includes("OpenRouter and OpenAI") && $("voiceNote").textContent.includes("OpenRouter and OpenAI")',
      ),
    );
    await run('$("tryPractice").click()');
    assert(
      await run('$("practice").textContent.includes("OpenRouter and OpenAI")'),
    );
    await run(
      '$("practice").close();$("modelList").value="google/gemini-3.8-live";$("modelList").onchange()',
    );
    assert(
      await run(
        '$("notice").textContent.includes("OpenRouter and Google") && !$("autoListen").checked',
      ),
    );
    await run('$("chooseSetup").click();suggest("local")');
    await check(
      '$("guideModel").textContent==="qwen3-vl:4b-instruct" && $("guideStatus").textContent.includes("Text only")',
    );
    await run('$("guideBack").click();$("guideBack").click()');
    assert(await run('selected()==="routerlive" && page==="Connection"'));
    guideData = { ollama: "", studio: "", speech: false };
    await run('$("chooseSetup").click();suggest("local")');
    await check('!$("guideInstall").hidden');
    await run('$("useSetup").onclick()');
    assert(
      await run('selected()==="ollama" && !modelId() && !$("model").hidden'),
    );
    await run('$("rescan").onclick()');
    assert.equal(await run("modelId()"), "qwen3-vl:4b-instruct");
    await run('$("chooseSetup").click();suggest("chat")');
    await check('$("guideStatus").textContent.includes("Sign in")');
    await run('$("guideBack").click();$("guideBack").click()');
    ipcMain.removeHandler("account");
    ipcMain.handle("account", () => {
      throw Error(
        "Install Codex CLI, then reopen Settings and sign in with ChatGPT.",
      );
    });
    await run('$("provider").value="chatgpt";loadProvider()');
    await check('!$("codexGuide").hidden && !$("login").hidden');
    ipcMain.removeHandler("account");
    ipcMain.handle("account", () => [
      { id: "native", audio: true, tiers: [] },
      ...Array.from({ length: 7 }, (_, i) => ({
        id: "extra-" + i,
        audio: false,
        tiers: [],
      })),
      { id: "vision", audio: false, tiers: [{ id: "priority", name: "Fast" }] },
    ]);
    await run('$("provider").value="chatgpt";loadProvider()');
    await check(
      '!$("chatVoice").hidden && !$("localVoice").checked && canSpeak()',
    );
    await check(
      '!$("setupOptions").open && $("setupOptions").contains($("chatVoice")) && $("modelList").clientWidth > 0',
    );
    await run('$("setupOptions").querySelector("summary").click()');
    await check('$("setupOptions").open && $("localVoice").clientWidth > 0');
    assert(
      await run(
        '$("modelList").options.length === 6 && !$("moreModels").hidden',
      ),
    );
    await run('$("moreModels").click()');
    assert(await run('$("modelList").options.length === 9'));
    await run(
      '$("modelList").value="extra-6";$("modelList").onchange();$("moreModels").click()',
    );
    assert(
      await run('modelId()==="extra-6" && $("modelList").options.length === 6'),
    );
    await run('$("moreModels").click()');
    await run(
      '$("modelList").value="vision";$("modelList").onchange();$("speed").value="priority"',
    );
    assert.equal(await run("canSpeak()"), false);
    await run('$("autoListen").checked=true;$("localVoice").click()');
    await check(
      'canSpeak() && !$("autoListen").checked && $("localState").textContent==="Whisper ready"',
    );
    whisperReady = false;
    await run('$("rescan").onclick()');
    assert(
      await run(
        '!canSpeak() && modelId()==="vision" && $("speed").value==="priority"',
      ),
    );
    await run('$("modelList").value="native";$("modelList").onchange()');
    assert.equal(await run("canSpeak()"), false);
    await run('$("localVoice").click()');
    await check('canSpeak() && $("localPanel").hidden');
    await run('$("chooseSetup").click();suggest("chat")');
    await check(
      '!$("useSetup").disabled && $("guideStatus").textContent.includes("Voice clips")',
    );
    await run('$("useSetup").onclick()');
    await check(
      'modelId()==="native" && !chatWhisper() && canSpeak() && !$("autoListen").checked && !voice',
    );
    whisperReady = true;
    await run('$("chooseSetup").click();suggest("chat")');
    await check(
      '!$("useSetup").disabled && $("guideStatus").textContent.includes("Whisper ready")',
    );
    await run('$("useSetup").onclick()');
    await check(
      'chatWhisper() && canSpeak() && !$("autoListen").checked && !voice',
    );
    console.log("Setup recommendations, key isolation and consent passed");
    nextPhase("workflows, settings and gateways");
    await run('$("provider").value="openrouter";loadProvider()');
    await check('$("codexGuide").hidden && !usesWhisper() && canSpeak()');
    await run(
      '$("autoListen").checked=true;$("modelList").value="anthropic/claude-haiku-5.5";$("modelList").onchange()',
    );
    await check(
      'usesWhisper() && canSpeak() && !$("localPanel").hidden && !$("autoListen").checked && $("notice").textContent.includes("Whisper")',
    );
    whisperReady = false;
    await run('$("rescan").onclick()');
    await check(
      'usesWhisper() && !canSpeak() && modelId().startsWith("anthropic/")',
    );
    await run(
      '$("modelList").value="google/gemini-4-neon";$("modelList").onchange()',
    );
    await check('!usesWhisper() && canSpeak() && $("localPanel").hidden');
    whisperReady = true;
    await run('$("provider").value="vercel";loadProvider()');
    assert(await run('$("chatVoice").hidden'));
    assert.equal(await run("modelId()"), "google/gemini-4-neon-fast");
    await run(
      '$("modelList").value="openai/gpt-5.4-mini"; $("modelList").onchange()',
    );
    assert.equal(await run("modelId()"), "openai/gpt-5.4-mini");
    assert.equal(await run("canSpeak()"), false);
    assert.equal(await run('$("localPanel").hidden'), false);
    await run('$("settings").requestSubmit()');
    await check(
      '$("setupError").textContent.includes("Vercel AI Gateway API key")',
    );
    await run('$("provider").value="deepseek";loadProvider()');
    await check('modelId()==="deepseek-flash" && !$("save").disabled');
    assert.equal(await run('$("localPanel").hidden'), false);
    assert.equal(await run('$("getKey").hidden'), false);
    assert.equal(await run('$("setupError").textContent'), "");
    await run('$("settings").requestSubmit()');
    await check('$("setupError").textContent.includes("DeepSeek API key")');
    whisperReady = true;
    await run('$("provider").value="trustedrouter";loadProvider()');
    await check('selected()==="trustedrouter" && canSpeak()');
    assert.equal(await run("modelId()"), "anthropic/claude-haiku-5.5");
    assert.equal(await run('$("autoListen").checked'), false);
    assert.equal(await run('$("getKey").hidden'), false);
    whisperReady = false;
    await run('$("rescan").onclick()');
    assert.equal(await run("canSpeak()"), false);
    await run('$("settings").requestSubmit()');
    await check(
      '$("setupError").textContent.includes("TrustedRouter API key")',
    );
    // Overlapping refreshes keep the model picked since the last save,
    // whether it's listed or a custom ID.
    for (const id of ["deepseek", "vercel", "trustedrouter"]) {
      await run(`$("provider").value="${id}";loadProvider()`);
      await check('$("modelList").value!==""');
      await run(
        '$("modelList").value="openai/gpt-5.4-mini";$("modelList").onchange();Promise.all([$("rescan").onclick(),$("rescan").onclick()])',
      );
      assert.equal(await run("modelId()"), "openai/gpt-5.4-mini", id);
      await run(
        '$("modelList").value="custom";$("modelList").onchange();$("model").value="vendor/next";Promise.all([$("rescan").onclick(),$("rescan").onclick()])',
      );
      assert.equal(await run("modelId()"), "vendor/next", id);
      assert.equal(await run('$("model").hidden'), false, id);
    }
    await run('$("provider").value="custom";loadProvider()');
    await check(
      '!$("customBase").hidden && $("modelList").hidden && !$("model").hidden && canSpeak()',
    );
    assert.equal(
      await run('$("baseUrl").value'),
      "https://gateway.example.com/team/v1",
    );
    assert(
      await run(
        '$("key").disabled && $("key").placeholder.includes("OPENDIVE_CUSTOM_API_KEY")',
      ),
    );
    assert(
      !(await run('JSON.stringify(prefs).includes("synthetic-gateway-key")')),
    );
    await run(
      '$("baseUrl").value="http://remote.example.com/v1";$("baseUrl").oninput();$("settings").requestSubmit()',
    );
    await check(
      '!$("connectionPage").hidden && $("setupError").textContent.includes("HTTPS")',
    );
    for (const [provider, model, label] of [
      ["gemini", "gemini-4-live", "Google Gemini"],
      ["routerlive", "google/gemini-3.8-live", "OpenRouter"],
    ]) {
      await run(
        `$("autoListen").checked=true;$("provider").value="${provider}";loadProvider()`,
      );
      assert.equal(await run("modelId()"), model);
      assert.equal(await run('$("keyLabel").textContent'), label + " API key");
      assert(
        await run(
          '!$("autoListen").checked && $("notice").textContent.includes("silence")',
        ),
      );
      await run('$("settings").requestSubmit()');
      await check(`$("setupError").textContent.includes("${label} API key")`);
    }
    await run('$("provider").value="api";loadProvider()');
    await run('$("key").value="fake-test";$("settings").requestSubmit()');
    await check('!$("permissionPage").hidden');
    await wait(150);
    if (process.env.OPENDIVE_TEST_IMAGES)
      fs.writeFileSync(
        "/tmp/opendive-perms.png",
        (await bar.webContents.capturePage()).toPNG(),
      );
    await run('$("back").click()');
    await check('$("settings").hidden');
    const send = (value) =>
      run(
        'document.getElementById("prompt").value=' +
          JSON.stringify(value) +
          ';document.getElementById("command").requestSubmit()',
      );
    // Hand the bar a known, local foreground target instead of a window
    // left behind by the approval test (or by the user's desktop).
    let fixture;
    if (process.platform === "win32" || process.platform === "darwin") {
      fixture = new BrowserWindow({
        width: 200,
        height: 100,
        show: false,
        skipTaskbar: true,
      });
      await fixture.loadURL("data:text/html,<title>Test</title>");
      fixture.show();
      if (process.platform === "darwin") {
        bar.blur();
        app.focus();
      }
      fixture.focus();
      if (process.platform === "darwin") {
        for (let i = 0; i < 20 && !fixture.isFocused(); i++) await wait(25);
      }
      assert(fixture.isFocused());
      const orig = driver.active,
        ofocus = driver.focus,
        ownFocus = driver.ownFocus;
      const mac = process.platform === "darwin";
      const handle = mac
        ? process.pid + 1
        : fixture.getNativeWindowHandle().readBigUInt64LE();
      driver.active = () =>
        fixture.isFocused()
          ? handle
          : mac && bar.isFocused()
            ? process.pid
            : null;
      if (mac) driver.ownFocus = () => bar.isFocused();
      driver.focus = (id) => {
        assert.equal(id, handle);
        fixture.focus();
      };
      fixture.once("closed", () => {
        driver.active = orig;
        driver.focus = ofocus;
        driver.ownFocus = ownFocus;
      });
      secondLaunch([], false);
      if (mac) {
        for (let i = 0; i < 20 && !bar.isFocused(); i++) await wait(25);
      }
      assert(bar.isFocused());
      if (!mac && Number(require("node:os").release().split(".")[2]) >= 19041)
        assert(bar.isContentProtected());
      await wait(180);
      await run('if(!$("settings").hidden)$("back").click()');
      await check('$("settings").hidden');
    }
    const t = performance.now();
    await send("label Hello");
    await check('document.getElementById("answer").textContent==="Done"');
    if (fixture) {
      assert(fixture.isFocused());
      assert(bar.isVisible());
    }
    logTiming(
      "Label dispatch observed within",
      Math.round(performance.now() - t),
      "ms",
    );
    const overlay = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().endsWith("overlay.html"),
    );
    // The bar and overlay receive separate IPC messages. The bar can display
    // Done before the overlay renderer has inserted the label.
    const waitForLabel = (text) =>
      overlay.webContents.executeJavaScript(`new Promise((resolve, reject) => {
        const expected = ${JSON.stringify(text)}
        const observer = new MutationObserver(check)
        const timer = setTimeout(() => {
          observer.disconnect()
          reject(Error("Missing overlay label " + expected))
        }, 4000)
        function check() {
          if (document.body.innerText !== expected) return
          observer.disconnect()
          clearTimeout(timer)
          resolve(true)
        }
        observer.observe(document.body, { childList: true, subtree: true })
        check()
      })`);
    await waitForLabel("Hello");
    const caption = {
      action: "caption",
      streaming: true,
      x: 606,
      above: 342,
      below: 454,
      left: 12,
      right: 628,
      top: 12,
      bottom: 468,
      text: "A long reply that changes while the bar is in the corner. ".repeat(
        5,
      ),
    };
    overlay.webContents.send("mark", caption);
    assert(
      await overlay.webContents.executeJavaScript(`new Promise((resolve) => {
      const deadline = performance.now() + 4000;
      function check() {
        const el = document.querySelector(".caption");
        if (!el && performance.now() < deadline) return setTimeout(check, 25);
        if (!el) return resolve(false);
        const b = el.getBoundingClientRect();
        resolve(b.left >= 12 && b.right <= 628 && b.bottom === 342 &&
          b.height <= 114 && getComputedStyle(el).pointerEvents === "none" &&
          document.querySelector(".label")?.textContent === "Hello");
      }
      check();
    })`),
    );
    overlay.webContents.send("mark", { action: "caption", text: "" });
    await waitForLabel("Hello");
    console.log("Reply caption placement and independent dismissal passed");
    // Two identically named controls, without reading the user's windows.
    const { Guard } = require("../app/controls/guard");
    const { controlMap } = require("../app/controls/map");
    const originalMap = Guard.prototype.map;
    try {
      Guard.prototype.map = async () =>
        controlMap(
          {
            window: "test",
            controls: [0, 960].map((x) => ({
              id: String(x),
              x,
              y: 0,
              width: 40,
              height: 12,
              role: "button",
              name: "Save",
            })),
          },
          { x: 0, y: 0, width: 1000, height: 800 },
        );
      await send("show numbers");
      await check('$("answer").textContent.includes("hide numbers")');
      await waitForLabel("1\n2");
      assert(
        await overlay.webContents.executeJavaScript(`
        [...document.querySelectorAll(".number")].every(el=>{
          const b=el.getBoundingClientRect()
          return b.left>=0 && b.right<=innerWidth && b.top>=0 && b.bottom<=innerHeight
        })`),
      );
      await send("hide numbers");
      await check('$("answer").textContent==="Numbers hidden."');
      assert(!overlay.isVisible());
      await send("click two");
      await check('$("answer").textContent.includes("No matching number")');
    } finally {
      Guard.prototype.map = originalMap;
    }
    assert(
      await overlay.webContents.executeJavaScript(`
      [[500,400],[0,0],[1000,1000],[5,998],[995,1]].every(([x,y])=>{
        const el=document.createElement("div");
        el.className="label";
        el.style.left=x/10+"vw";
        el.style.top=y/10+"vh";
        document.body.append(el);
        placeLabel(el,{x,y,text:"Start timer"});
        const label=el.firstChild.getBoundingClientRect();
        const inside=label.left>=7 && label.right<=innerWidth-7 &&
          label.top>=7 && label.bottom<=innerHeight-7;
        const visible=label.bottom<y*innerHeight/1000 ||
          label.top>y*innerHeight/1000;
        el.remove();
        return inside && visible;
      })`),
    );
    // Level and upright lines are thinner than their stroke. Don't clip them.
    const line = { action: "line", x: 300, y: 300 };
    overlay.webContents.send("mark", { ...line, w: 400, h: 1 });
    overlay.webContents.send("mark", { ...line, w: 1, h: 400 });
    assert(
      await overlay.webContents.executeJavaScript(`new Promise((resolve) => {
        function check() {
          const lines = [...document.querySelectorAll(".line line")];
          if (lines.length < 2) return setTimeout(check, 25);
          resolve(lines.every((line) => {
            const b = line.ownerSVGElement.getBoundingClientRect();
            const x = b.left + b.width / 2, y = b.top + b.height / 2;
            const level = b.width > b.height;
            return [-2, 2].every((d) => line ===
              document.elementFromPoint(level ? x : x + d, level ? y + d : y));
          }));
        }
        check();
      })`),
    );
    overlay.webContents.send("clear");
    assert(
      await overlay.webContents.executeJavaScript(
        '!document.querySelector("template")',
      ),
    );
    const times = [];
    for (let i = 0; i < 20; i++) {
      const begin = performance.now();
      await send("label Test" + i);
      await waitForLabel("Test" + i);
      times.push(performance.now() - begin);
    }
    if (process.env.OPENDIVE_SAMPLE_TIMES)
      logTiming(
        JSON.stringify({ labelMs: times.map((t) => Number(t.toFixed(3))) }),
      );
    times.sort((a, b) => a - b);
    logTiming(
      "Warm submit to overlay DOM (20 samples), median",
      ((times[9] + times[10]) / 2).toFixed(1),
      "ms, p95",
      times[18].toFixed(1),
      "ms",
    );
    // Save and run through the real command bar before configuring a model.
    await send('save workflow badge ["label Ready"]');
    await check('$("answer").textContent==="Saved badge"');
    await send("run workflow badge");
    await check('$("answer").textContent==="Workflow complete"');
    await waitForLabel("Ready");
    await send("delete workflow badge");
    await check('$("answer").textContent==="Deleted badge"');
    console.log("Offline workflow save, replay and deletion passed");
    await send("What is this?");
    await check('!$("settings").hidden && $("prompt").value==="What is this?"');
    assert.equal(await run('$("pointerMode").value'), "controller");
    for (const id of ["studio", "minicpm", "ollama"]) {
      await run('$("provider").value="' + id + '";loadProvider()');
      await check(
        '!$("localPanel").hidden && $("api").hidden && !$("save").disabled',
      );
      assert.equal(await run("canSpeak()"), id !== "ollama");
      if (id === "ollama") {
        await run(
          '$("modelList").value="custom";$("modelList").onchange();$("model").value="local";const scan=$("rescan").onclick();$("model").value="local:vision";scan',
        );
        assert.equal(await run("modelId()"), "local:vision");
        assert.equal(await run('$("model").hidden'), false);
        await run(
          '$("modelList").value="qwen3-vl:8b-instruct";$("modelList").onchange();Promise.all([$("rescan").onclick(),$("rescan").onclick()])',
        );
        assert.equal(await run("modelId()"), "qwen3-vl:8b-instruct");
      }
      if (id === "studio") {
        assert.equal(await run("modelId()"), "Qwen Local+adapter");
        await run('$("language").value="ig";$("language").onchange()');
        await check(
          '!canSpeak() && !$("micRow").hidden && $("languageHint").textContent.includes("Text only")',
        );
        await run('$("language").value="ar";$("language").onchange()');
        await check(
          'canSpeak() && $("languageExamples").textContent.includes("مرر")',
        );
      }
      if (id === "minicpm") {
        // CI desktops can have their microphone disabled. Exercise both
        // states in the renderer without requesting real device access.
        await run("window.savedMic = prefs.permissions.mic");
        try {
          for (const [permission, expected] of [
            ["restricted", "Text + screen"],
            ["settings", "Text + screen"],
            ["granted", "Live audio + video"],
          ]) {
            await run(`prefs.permissions.mic="${permission}";refreshVoice()`);
            assert.equal(await run('$("capability").textContent'), expected);
            assert.equal(
              await run(
                '$("modelPath").textContent.includes("Microphone blocked")',
              ),
              permission !== "granted",
            );
          }
        } finally {
          await run(
            "prefs.permissions.mic = window.savedMic; delete window.savedMic; refreshVoice()",
          );
        }
      }
    }
    await run('$("settings").requestSubmit();$("settings").requestSubmit()');
    await check('$("settings").hidden');
    assert.equal(
      await run('dive.invoke("settings").then(p=>p.provider)'),
      "ollama",
    );
    assert.equal(
      await run('dive.invoke("settings").then(p=>p.models.ollama)'),
      "qwen3-vl:8b-instruct",
    );
    await check('input.lang==="ar" && input.placeholder.includes("مرر")');
    await run('input.value="  ";preview("   ");clearPreview()');
    await check(
      'input.matches(":placeholder-shown") && input.placeholder.includes("مرر") && input.clientWidth>100',
    );
    assert.equal(
      await run('dive.invoke("settings").then(p=>p.language)'),
      "ar",
    );
    assert.equal(
      await run('dive.invoke("settings").then(p=>p.pointerMode)'),
      "controller",
    );
    assert(!overlay.isVisible());
    // Exercise the real renderer and the frameless native window together.
    // An invisible 544px window could still intercept desktop clicks.
    await check(
      'panel.classList.contains("deck") && innerWidth===472 && innerHeight>=140 && innerHeight<=210 && $("modeToggle").clientWidth>0 && $("modes").hidden',
    );
    await check(
      'panel.scrollWidth<=panel.clientWidth && $("talkKey").getBoundingClientRect().bottom<=innerHeight',
    );
    await run('$("modeToggle").click()');
    await check(
      '!$("modes").hidden && $("modeToggle").getAttribute("aria-expanded")==="true" && $("modes").getBoundingClientRect().bottom<=innerHeight && $("modes").clientWidth>0',
    );
    await run(
      'document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}))',
    );
    await check(
      '$("modes").hidden && document.activeElement===$("modeToggle")',
    );
    await run(
      '$("modeToggle").click();document.querySelector("[data-mode=preview]").click()',
    );
    await check(
      'simulating && $("modes").hidden && $("modeToggle").getAttribute("aria-expanded")==="false" && document.querySelector("[data-mode=preview]").getAttribute("aria-pressed")==="true"',
    );
    await run(
      '$("modeToggle").click();document.querySelector("[data-mode=drive]").click()',
    );
    await check(
      '!simulating && document.querySelector("[data-mode=drive]").getAttribute("aria-pressed")==="true"',
    );
    if (await run('dive.invoke("activity").then(d=>d.windowSupport)')) {
      await run(
        '$("modeToggle").click();document.querySelector("[data-mode=window]").click()',
      );
      await check(
        '!$("scopePicker").hidden && $("windowChoices").children.length===1',
      );
      await run(
        '$("filterWindow").value="missing";$("filterWindow").oninput()',
      );
      await check('!$("windowChoices").children.length');
      await run(
        '$("filterWindow").value="editor";$("filterWindow").oninput();$("windowChoices").firstElementChild.click()',
      );
      await check(
        'workScope==="Test Editor" && !$("scopePicker").offsetWidth && document.querySelector("[data-mode=window]").getAttribute("aria-pressed")==="true"',
      );
      await run(
        '$("modeToggle").click();document.querySelector("[data-mode=drive]").click()',
      );
      await check("!workScope && !simulating && !guiding");
    }
    // Cover both layouts and the native bounds. A textarea-only assertion
    // misses the response panel opening for an intermediate speech status.
    const checkTranscript = async () => {
      const measure = async () => {
        await run(
          "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))",
        );
        return {
          bounds: bar.getBounds(),
          controls: await run(
            '["prompt","stop","micToggle"].map(id=>{const r=$(id).getBoundingClientRect();return [r.x,r.y,r.width,r.height]})',
          ),
        };
      };
      await run(
        'voice=true;audioReady=true;busy=true;status("Listening…");refresh()',
      );
      await measure();
      const initial = await measure();
      for (const phase of [
        'status("Transcribing locally…");preview("Ouvre")',
        'preview("Ouvre le document ".repeat(80))',
        'status("Thinking…");preview("Ouvre le document\\nmaintenant")',
        'preview("");status("Listening…")',
      ]) {
        await run(phase);
        assert.deepEqual(await measure(), initial);
      }
      await run('status("First",false,true)');
      await measure();
      const reply = await measure();
      await run('status("First sentence. ".repeat(200),false,true)');
      assert.deepEqual(await measure(), reply);
      assert(await run('$("answer").scrollHeight > $("answer").clientHeight'));
      await run('voice=false;audioReady=false;busy=false;status("");refresh()');
      await measure();
    };
    await checkTranscript();
    await run('status("Ready");companion.paint()');
    assert(await run('$("insertReply").hidden'));
    await run('status("");$("layoutSwitch").click()');
    await check("innerWidth === 472 && innerHeight <= 86");
    await checkTranscript();
    assert.equal(bar.getBounds().width, 472);
    await check(
      '["#sun","#prompt","#identity","#go"].every(selector=>{ const r=document.querySelector(selector).getBoundingClientRect();return r.left>=8 && r.right<=innerWidth-8 && r.bottom<=innerHeight-8 && r.top>=8 })',
    );
    await check('!$("identity").hidden && $("activeModel").clientWidth > 0');
    // The full editing surface is a real, bounded multiline field. Voice
    // previews stay compact, and IME confirmation and Shift+Enter never submit.
    const promptHeight = await run("input.getBoundingClientRect().height");
    assert(promptHeight >= 28);
    if (process.env.OPENDIVE_TEST_IMAGES)
      fs.writeFileSync(
        "/tmp/opendive-prompt-empty.png",
        (await bar.webContents.capturePage()).toPNG(),
      );
    await run('preview("A long spoken preview ".repeat(12))');
    assert.equal(
      await run("input.getBoundingClientRect().height"),
      promptHeight,
    );
    await run(
      'preview("");input.value="First line\\nSecond line\\nThird line";input.oninput()',
    );
    await check(
      "input.getBoundingClientRect().height > 28 && innerHeight > 86",
    );
    assert(
      await run(
        'input.value.includes("\\n") && input.scrollHeight <= input.clientHeight + 1',
      ),
    );
    if (process.env.OPENDIVE_TEST_IMAGES)
      fs.writeFileSync(
        "/tmp/opendive-prompt-draft.png",
        (await bar.webContents.capturePage()).toPNG(),
      );
    await run('input.value="Long request ".repeat(300);input.oninput()');
    assert(
      await run(
        "input.getBoundingClientRect().height <= 88 && input.scrollHeight > input.clientHeight",
      ),
    );
    assert(
      await run(
        'input.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter",shiftKey:true,cancelable:true})) && input.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter",isComposing:true,cancelable:true}))',
      ),
    );
    await run('input.value="";input.oninput()');
    await check("innerHeight <= 86");
    await run(
      'input.value="label PromptReady";input.oninput();input.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter",cancelable:true}))',
    );
    await check('input.value==="" && $("answer").textContent===wording.done');
    await waitForLabel("PromptReady");
    await run('$("dismiss").click()');
    await check("innerHeight <= 86");
    await run(
      'displayModel("ollama", "very-long-id-".repeat(30)); status("مرحبا ".repeat(200))',
    );
    await check("innerHeight > 200 && innerHeight < 310 && innerWidth === 472");
    await check(
      'panel.scrollWidth <= panel.clientWidth && $("answer").scrollHeight > $("answer").clientHeight && $("activeModel").title === $("activeModel").textContent',
    );
    const richReply =
      "Found [two documents](https://example.com/search?q=report).\n\n- **Monday** — First report\n- **Tuesday** — Second report\n\nUse `open downloads`.";
    await run("status(" + JSON.stringify(richReply) + ")");
    await check(
      'document.querySelectorAll("#answer li strong").length===2 && document.querySelector("#answer a").hostname==="example.com" && document.querySelector("#answer code").textContent==="open downloads"',
    );
    const untrusted =
      '<img src="bad" onerror="alert(1)"> [bad](javascript:alert) [file](file:///local) ![test](https://example.com/x.png) [spoof](https://user@example.com)';
    await run(
      'status("**Result**\\n\\nBon",false,true); window.stableBlock=$("answer").firstChild; status("**Result**\\n\\nBonjour",false,true)',
    );
    assert(
      await run(
        '$("answer").firstChild===window.stableBlock && $("answer").getAttribute("aria-busy")==="true" && $("answer").textContent.endsWith("Bonjour")',
      ),
    );
    await run('status("**Result**\\n\\nBonjour")');
    assert(await run('$("answer").getAttribute("aria-busy")==="false"'));
    await run("status(" + JSON.stringify(untrusted) + ")");
    assert(
      await run(
        '!document.querySelector("#answer img,#answer a,#answer script")',
      ),
    );
    await run('status("مرحبا ".repeat(200))');
    await check("innerHeight > 200 && innerHeight < 310");
    // Streaming replies send the full text so far, then the final answer.
    const atEnd =
      '$("answer").scrollHeight - $("answer").clientHeight - $("answer").scrollTop <= 1';
    const appendReply =
      'status($("answer").textContent + "مرحبا ".repeat(100))';
    assert(await run(atEnd));
    const reading = await run(
      '$("answer").scrollTop = 40; $("answer").scrollTop',
    );
    await run(appendReply);
    assert.equal(await run('$("answer").scrollTop'), reading);
    await run('status($("answer").textContent)');
    assert.equal(await run('$("answer").scrollTop'), reading);
    await run('$("answer").scrollTop = $("answer").scrollHeight');
    await run(appendReply);
    assert(await run(atEnd));
    await run('$("answer").scrollTop = 40; status("New reply ".repeat(100))');
    assert(await run(atEnd));
    await run('$("dismiss").click()');
    await check('innerHeight <= 86 && $("response").hidden');
    // Send keyboard events only into this isolated Chromium renderer.
    const debuggerApi = bar.webContents.debugger;
    debuggerApi.attach();
    try {
      await debuggerApi.sendCommand("Emulation.setFocusEmulationEnabled", {
        enabled: true,
      });
      const key = async (key, code, text = "") => {
        for (const type of ["keyDown", "keyUp"])
          await debuggerApi.sendCommand("Input.dispatchKeyEvent", {
            type,
            key,
            code: key,
            windowsVirtualKeyCode: code,
            text: type === "keyDown" ? text : "",
          });
      };
      await run("input.focus()");
      await check("!input.value && !voice && !busy");
      await key("Tab", 9);
      await check('document.activeElement===$("gear")');
      await key("Enter", 13, "\r");
      await check(
        'innerWidth === Math.min(764, screen.availWidth) && !$("settings").hidden && $("tabVoice").clientWidth > 0',
      );
      await run('$("tabVoice").click()');
      await check(
        '$("language").clientWidth>0 && $("tabVoice").getAttribute("aria-pressed")==="true"',
      );
      await check(
        '$("paneVoice").contains($("chatVoice")) && $("connectionPage").contains($("speedOptions")) && $("setupOptions").hidden',
      );
      await run('$("tabOptions").click()');
      await check(
        '$("driverHint").clientWidth > 0 && $("optionsPage").contains($("studio"))',
      );
      await run('$("uiLanguage").value="fr";$("uiLanguage").onchange()');
      await check(
        'document.documentElement.lang==="fr" && !$("simulate").disabled',
      );
      assert(
        await run(`[...$("settingsTabs").querySelectorAll("button")].every(
        tab => tab.offsetHeight === $("tabOptions").offsetHeight && tab.scrollWidth <= tab.clientWidth
      )`),
        "French settings labels should fit in equal-height rows",
      );
      // Exercise the picker without enumerating or selecting real windows.
      assert(
        await run(`(() => {
        renderActivity({entries: [], windowSupport: true});
        const field = $("workWindow"), height = field.offsetHeight;
        const title = "Long document title ".repeat(12);
        field.add(new Option(title, "fixture", true, true));
        const value = field.querySelector("selectedcontent");
        return height > 0 && field.offsetHeight === height &&
          field.scrollWidth <= field.clientWidth && value.textContent === title &&
          value.scrollWidth > value.clientWidth;
      })()`),
        "Long window titles should leave room for the picker arrow",
      );
      await bar.webContents.executeJavaScript(
        '$("workWindow").showPicker()',
        true,
      );
      await check('$("workWindow").matches(":open")');
      await key("Escape", 27);
      await check('!$("workWindow").matches(":open") && !$("settings").hidden');
      await run('$("uiLanguage").value="auto";$("uiLanguage").onchange()');
      await check(
        'document.documentElement.lang==="en" && !$("simulate").disabled',
      );
      console.log("French settings layout and work area picker passed");
      await run('$("tabSafety").click()');
      await check(
        '$("reviewMode").clientWidth>0 && $("reviewHint").clientHeight>0',
      );
      await run('$("tabHistory").click()');
      await check('$("activity").open && $("activity").clientWidth>0');
      await key("Escape", 27);
      await check('$("settings").hidden && document.activeElement===input');
      await key("Tab", 9);
      await key("Tab", 9);
      await check('document.activeElement===$("layoutSwitch")');
      await key("Tab", 9);
      await check('document.activeElement===$("go") && !voice && !busy');
      console.log(
        "Keyboard-only settings round trip and microphone focus passed",
      );
      await run("input.focus()");
    } finally {
      debuggerApi.detach();
    }
    await check(
      "innerWidth === 472 && innerHeight <= 86 && document.activeElement === input",
    );
    console.log(
      "Compact bar, long reply, model label and settings round trip passed",
    );
    await send("label مرحبًا");
    await check('$("answer").textContent==="تم"');
    await waitForLabel("مرحبًا");
    assert.equal(
      await overlay.webContents.executeJavaScript(
        "getComputedStyle(document.querySelector('.label span')).direction",
      ),
      "rtl",
    );
    console.log("Language selection and RTL labels passed");
    console.log("Settings, overlay and offline error passed");
    if (process.platform !== "darwin") fixture?.destroy();
    // macOS asks for microphone permission before checking the voice service.
    if (process.platform !== "darwin") {
      const originalFetch = global.fetch;
      const { shell } = require("electron");
      const originalOpen = shell.openExternal;
      let guide;
      const requests = [];
      try {
        shell.openExternal = async (url) => {
          guide = url;
        };
        assert.notEqual(shell.openExternal, originalOpen);
        global.fetch = async (url) => {
          requests.push(url);
          if (requests.length === 1) throw new TypeError("offline");
          return Response.json({
            status: requests.length === 3 ? "ok" : "loading",
          });
        };
        await run("beginVoice()");
        await check(
          '!$("whisperHelp").hidden && $("answer").textContent.includes("Cannot reach") && $("whisperGuide").offsetWidth > 0 && $("whisperCheck").getBoundingClientRect().bottom <= innerHeight',
        );
        await run('$("whisperGuide").onclick()');
        assert.equal(
          guide,
          "https://github.com/elreco/opendive/blob/main/docs/local.md#add-voice-with-whisper",
        );
        guide = null;
        await run('$("whisperCheck").click()');
        await check('$("answer").textContent.includes("did not report ready")');
        await run('$("whisperCheck").click()');
        await check(
          '$("whisperHelp").hidden && $("answer").textContent.includes("Whisper ready")',
        );
        assert(await run("!voice && !stream && !busy && !display"));
        assert.equal(guide, null, "Refresh must not open a browser");
        const { endpoint } = require("../app/local-services");
        assert.deepEqual(
          requests,
          Array(3).fill(endpoint("whisper") + "/health"),
        );
        if (process.platform === "win32") {
          const target = new BrowserWindow({ width: 240, height: 120 });
          const dialog = new BrowserWindow({ show: false });
          const active = driver.active;
          const press = driver.press;
          const blur = bar.blur;
          const focus = driver.focus;
          const typing = driver.typing;
          const cursor = screen.getCursorScreenPoint;
          const transcript = Promise.withResolvers();
          const keys = [];
          const speak = () => {
            for (let i = 0; i < 17; i++)
              ipcMain.emit(
                "audio",
                {
                  sender: bar.webContents,
                  senderFrame: bar.webContents.mainFrame,
                },
                Buffer.alloc(640, i < 4 ? 8 : 0),
              );
          };
          try {
            driver.press = (key) => keys.push(key);
            const ready = async (url) =>
              url.endsWith("/health")
                ? Response.json({ status: "ok" })
                : transcript.promise;
            global.fetch = ready;
            target.focus();
            assert(target.isFocused());
            // Restrict the foreground adapter to our test windows.
            const handle = target.getNativeWindowHandle().readBigUInt64LE();
            const other = dialog.getNativeWindowHandle().readBigUInt64LE();
            driver.active = () =>
              target.isFocused() ? handle : dialog.isFocused() ? other : null;
            driver.focus = (win) => {
              assert.equal(win, handle);
              target.focus();
            };
            secondLaunch([], false);
            assert(bar.isFocused());
            assert(await run('dive.invoke("voice")'));
            assert(target.isFocused(), "Voice did not return to the target");
            await run('dive.send("stop")');

            // Simulate a failed first handoff and different OS fallback targets.
            const setFocusable = bar.setFocusable;
            let fallback;
            bar.blur = () => {};
            bar.setFocusable = (value) => {
              if (!value) fallback?.();
            };
            driver.focus = () => 0;
            let transcriptions = 0;
            global.fetch = async (url) => {
              if (url.endsWith("/health"))
                return Response.json({ status: "ok" });
              transcriptions++;
              return Response.json({ text: "Press down" });
            };
            for (const next of [dialog, null]) {
              target.focus();
              secondLaunch([], false);
              assert(bar.isFocused());
              fallback = () => {
                if (next) next.show();
                else driver.active = () => null;
              };
              const session = await run('dive.invoke("voice")');
              assert.equal(driver.active(), next ? other : null);
              speak();
              assert.equal(session, undefined);
              await check(
                '$("answer").textContent.startsWith("Paused · Focus") && !busy',
              );
              assert.equal(transcriptions, 0);
              assert.deepEqual(keys, []);
              if (next) dialog.hide();
            }

            global.fetch = ready;
            driver.active = () => (target.isFocused() ? handle : null);
            target.focus();
            secondLaunch([], false);
            fallback = () => target.focus();
            bar.once("hide", assert.fail);
            assert(await run('dive.invoke("voice")'));
            assert(bar.isVisible() && !bar.isFocused());
            bar.off("hide", assert.fail);
            bar.setFocusable = setFocusable;
            assert(target.isFocused());

            // Hold transcription open while the user returns to the bar.
            driver.typing = () => false;
            screen.getCursorScreenPoint = () => ({ x: 1, y: 1 });
            speak();
            await check('$("answer").textContent==="Transcribing locally…"');
            secondLaunch([], false);
            assert(bar.isFocused());
            await check(
              '$("answer").textContent==="Paused · Focus the intended window and try again."',
            );
          } finally {
            bar.blur = blur;
            driver.press = press;
            driver.active = active;
            driver.focus = focus;
            driver.typing = typing;
            screen.getCursorScreenPoint = cursor;
            await run('dive.send("stop")');
            transcript.resolve(Response.json({ text: "" }));
            dialog.destroy();
            target.destroy();
          }
        }
      } finally {
        shell.openExternal = originalOpen;
        global.fetch = originalFetch;
      }
      console.log(
        "Whisper recovery checks only local health and leaves voice off",
      );
    }
    // Use real settings IPC in this isolated profile. No custom server is contacted.
    await run("openSettings()");
    await run('$("provider").value="custom";loadProvider()');
    await run(
      '$("model").value="@org/vision+local";$("autoListen").checked=true;save(false)',
    );
    await check(
      '$("settings").hidden && $("activeModel").textContent.includes("@org/vision+local")',
    );
    await run("openSettings()");
    await check('$("autoListen").checked && $("key").disabled');
    await run('$("baseUrl").value+="/";$("baseUrl").oninput()');
    assert(await run('$("autoListen").checked && $("key").disabled'));
    await run(
      '$("baseUrl").value="https://gateway.example.com/other/v1";$("baseUrl").oninput()',
    );
    assert(
      await run(
        '!$("autoListen").checked && $("autoListen").disabled && !$("key").disabled',
      ),
    );
    await run(
      '$("key").value="unsaved";$("baseUrl").value="http://127.0.0.1:8081/v1/";$("baseUrl").oninput()',
    );
    assert.equal(await run('$("key").value'), "");
    await run('$("rescan").click()');
    await check('canSpeak() && modelId()==="@org/vision+local"');
    await run("save(false)");
    await run("openSettings()");
    assert(
      await run(
        '!$("autoListen").checked && !$("autoListen").disabled && !$("key").disabled',
      ),
    );
    assert.equal(await run('$("baseUrl").value'), "http://127.0.0.1:8081/v1");
    await run('$("back").click()');
    console.log(
      "Custom gateway validation, credential isolation and keyless save passed",
    );
    nextPhase("capture, pointer and clipboard");
    // Exercise video, downsampling, cropping and recording without capturing the user's desktop.
    bar.hide();
    const proof = await run(`(async()=>{
    navigator.mediaDevices.getDisplayMedia=async()=>{
      const canvas=document.createElement('canvas')
      canvas.width=1920;canvas.height=1080
      const ctx=canvas.getContext('2d')
      const timer=setInterval(()=>ctx.fillRect(0,0,100,100),40)
      setTimeout(()=>clearInterval(timer),2000)
      return canvas.captureStream(24)
    }
    const frame=await media('frame')
    const crop=await media('crop',{x:0,y:0,w:500,h:500})
    const previousTrack=display.getVideoTracks()[0], voiceVersion=version
    const data=await media('record',1,true)
    const isolated = previousTrack.readyState==='ended' && !display && !opening && version===voiceVersion
    release()
    return [frame.slice(0,15),crop.slice(0,14),data.byteLength, isolated]
  })()`);
    bar.showInactive();
    assert.equal(proof[0], "data:image/jpeg");
    assert.equal(proof[1], "data:image/png");
    assert(proof[2] > 100);
    assert.equal(
      proof[3],
      true,
      "Recording must release both screens and leave voice running",
    );
    await require("./smoke-capture")(run, check);
    // Route a synthetic screenshot through the real command without replacing
    // the user's clipboard. Verify the PNG carried by Electron's ClipboardItem.
    // This test records a canvas. Keep actual pointer and keyboard activity
    // on the developer's desktop out of this isolated media check.
    const originalCursor = screen.getCursorScreenPoint;
    const originalTyping = driver.typing;
    const originalWrite = clipboard.write;
    const originalActive = driver.active;
    const originalOwnFocus = driver.ownFocus;
    let items;
    const intercept = async (entries) => {
      items = entries;
    };
    try {
      assert.equal(typeof originalWrite, "function");
      // Exercise the actual action guard with simulated controller drift.
      let offset = 12;
      let firstRead = true;
      screen.getCursorScreenPoint = () => {
        const x = firstRead ? 1 : 1 + offset;
        firstRead = false;
        return { x, y: 1 };
      };
      driver.typing = () => false;
      clipboard.write = intercept;
      assert.equal(clipboard.write, intercept);
      // The canvas and input are synthetic. A hosted Windows desktop can
      // briefly keep the hidden bar in the foreground. Real HWND handoff
      // is exercised independently by check-windows-focus.js.
      if (process.platform === "win32") {
        driver.active = () => 1n;
        driver.ownFocus = () => false;
      }
      bar.hide();
      await send("screenshot");
      await check('$("answer").textContent==="Screenshot copied"');
      const png = await items[0].getType("image/png");
      const bytes = Buffer.from(await png.arrayBuffer());
      assert.deepEqual(nativeImage.createFromBuffer(bytes).getSize(), {
        width: 1920,
        height: 1080,
      });
      firstRead = true;
      offset = 17;
      items = null;
      await send("screenshot");
      await check('$("answer").textContent==="Paused · Pointer moved"');
      assert.equal(items, null);
      console.log(
        "Controller drift accepted and deliberate takeover stopped input",
      );
      // Submit a real local action without moving or clicking on the real desktop.
      const saved = {
        click: driver.click,
        move: driver.move,
        physicalCursor: driver.physicalCursor,
      };
      const { systemPreferences } = require("electron");
      const trusted = systemPreferences.isTrustedAccessibilityClient;
      try {
        const { x, y } = screen.getPrimaryDisplay().bounds;
        const point = { x: x + 115, y: y + 100 };
        screen.getCursorScreenPoint = () => point;
        if (process.platform === "darwin")
          systemPreferences.isTrustedAccessibilityClient = () => true;
        if (process.platform === "win32") {
          driver.physicalCursor = () => screen.dipToScreenPoint(point);
        }
        let clicks = 0;
        driver.move = assert.fail;
        driver.click = () => {
          assert(!overlay.isVisible());
          clicks++;
        };
        await run('$("answer").textContent=""');
        await send("click");
        await check('!busy && $("answer").textContent===wording.done');
        assert.equal(clicks, 1);
        assert(!overlay.isVisible());
        await run('dive.invoke("showCursor", false)');
        assert(!overlay.isVisible());
        await run('$("answer").textContent=""');
        await send("click");
        await check('!busy && $("answer").textContent===wording.done');
        assert.equal(clicks, 2);
        assert(!overlay.isVisible());
        await run('dive.invoke("showCursor", true)');
        console.log("Cua click dispatch does not create an Electron cursor");
      } finally {
        Object.assign(driver, saved);
        if (process.platform === "darwin")
          systemPreferences.isTrustedAccessibilityClient = trusted;
      }
      await require("./smoke-workflows")({ bar, driver, send, check });
    } finally {
      screen.getCursorScreenPoint = originalCursor;
      driver.typing = originalTyping;
      clipboard.write = originalWrite;
      driver.active = originalActive;
      driver.ownFocus = originalOwnFocus;
      bar.showInactive();
    }
    console.log("Screenshot clipboard item passed");
    const { patchMatches } = require("../app/controls/review");
    const image = (left) => {
      const width = 640,
        height = 360;
      const pixels = Buffer.alloc(width * height * 4, 255);
      for (let row = 160; row < 200; row++) {
        for (let column = left; column < left + 40; column++)
          pixels.writeUInt32LE(0xff000000, 4 * (row * width + column));
      }
      return nativeImage
        .createFromBitmap(pixels, { width, height })
        .toDataURL();
    };
    const drag = { action: "drag", x: 150, y: 500, toX: 850, toY: 500 };
    assert(patchMatches(image(270), image(320), drag));
    assert(!patchMatches(image(270), image(80), drag));
    assert(!patchMatches(image(270), image(540), drag));
    console.log("Both drag endpoints are checked independently");
    // The target did not move, but the application repainted the middle.
    const dragFeedback = new Guard({
      access: { close() {} },
      bounds: () => null,
      patchMatches,
      read: async () => image(320),
      delay: async () => {},
    });
    await dragFeedback.observe(image(270));
    assert.match(await dragFeedback.after(drag, false), /screen changed/);
    assert(dragFeedback.observedChange && !dragFeedback.confirmedChange);
    const field = { x: 0.4, y: 0.4, width: 0.2, height: 0.2 };
    const typing = { action: "type", text: "hello" };
    assert(patchMatches(image(0), image(80), typing, field));
    assert(!patchMatches(image(0), image(300), typing, field));
    // Same physical button, different pixels in the surrounding preview.
    const button = {
      role: "button",
      x: 500,
      y: 500,
      w: 120,
      h: 100,
      left: 440,
      top: 450,
      target: {},
    };
    const near = { action: "click", x: 500, y: 500 };
    const initial = image(400),
      animated = image(410);
    assert(!patchMatches(initial, animated, near));
    const neighboringMotion = new Guard({
      access: { close() {}, run: async () => true },
      read: async () => animated,
      delay: async () => {},
      patchMatches,
      approve: assert.fail,
    });
    await neighboringMotion.recheck(
      { frame: initial, item: button, target: button.target },
      near,
      { check: async () => {} },
    );
    assert(
      !patchMatches(initial, image(300), near, {
        x: 0.44,
        y: 0.45,
        width: 0.12,
        height: 0.1,
      }),
    );
    const samples = [image(40), image(80), image(300)];
    const feedback = new Guard({
      access: { close() {} },
      bounds: () => null,
      read: () => samples.shift(),
      delay: async () => {},
      patchMatches,
    });
    const centerClick = { action: "click", x: 500, y: 500 };
    await feedback.observe(image(0));
    assert.match(
      await feedback.after(centerClick, true),
      /Remaining actions were skipped/,
    );
    assert.match(await feedback.after(centerClick, false), /screen changed/);
    console.log("Local click feedback ignores motion elsewhere");
    nextPhase("voice, permissions and shutdown");
    // Test launch and teardown with a synthetic microphone and no external provider.
    ipcMain.removeHandler("voice");
    let rate = 24000,
      testLive = false;
    let voiceCalls = 0;
    ipcMain.handle("voice", async () => {
      voiceCalls++;
      await run(`(()=>{
        const source=new AudioContext()
        const dest=source.createMediaStreamDestination()
        navigator.mediaDevices.getUserMedia=async()=>dest.stream
      })()`);
      return {
        capture: false,
        rate,
        liveSession: testLive ? "fixture" : undefined,
      };
    });
    // Persist the opt-in, then reload the actual renderer to test cold initialization.
    await run(
      'dive.invoke("save",{provider:"chatgpt",model:"test-model",preferences:"",language:"auto",autoListen:true})',
    );
    // A login launch must not start the microphone, screen sharing or Codex,
    // even when automatic listening is already saved from a manual launch.
    const saved = await run('dive.invoke("settings")');
    assert.equal(saved.autoListen, true);
    let settingsCalls = 0;
    ipcMain.removeHandler("settings");
    ipcMain.handle("settings", () => {
      settingsCalls++;
      return { ...saved, startedAtLogin: true };
    });
    // Count voice calls in the handler and deny display requests until the
    // manual launch. Both survive the reload, unlike renderer instrumentation.
    let warmCalls = 0;
    ipcMain.once("warm", () => warmCalls++);
    denyDisplay = true;
    displayRequests = 0;
    const voiceBefore = voiceCalls;
    let loaded = new Promise((resolve) =>
      bar.webContents.once("did-finish-load", resolve),
    );
    bar.reload();
    await loaded;
    await wait(1200);
    assert.equal(settingsCalls, 1);
    assert.equal(warmCalls, 0);
    assert.equal(voiceCalls, voiceBefore);
    // displayWrapped proves the deny handler is installed, so a zero count
    // below means the login launch never asked for the screen.
    assert.equal(displayWrapped, true);
    assert.equal(displayRequests, 0);
    assert.equal(await run("!voice && !stream && !context"), true);
    assert.equal(await run('$("state").textContent'), "");
    // Answering the shortcut after a quiet start still offers voice, and a
    // manual launch keeps honoring automatic listening.
    denyDisplay = false;
    ipcMain.removeHandler("settings");
    ipcMain.handle("settings", () => saved);
    console.log("Login launch stays quiet with automatic listening saved");
    loaded = new Promise((resolve) =>
      bar.webContents.once("did-finish-load", resolve),
    );
    bar.reload();
    await loaded;
    await check('voice && $("state").textContent==="Listening"');
    assert.ok(voiceCalls > voiceBefore, "manual launch should call voice");
    await run('$("stop").click()');
    await check("!voice && !stream && !context");
    console.log("Automatic listening with synthetic audio and Stop passed");
    // Complete an actual local WebRTC handshake without using desktop pixels,
    // the physical microphone, an API key, or any remote inference.
    testLive = true;
    ipcMain.removeHandler("liveOffer");
    ipcMain.handle("liveOffer", async (_, id, sdp) => {
      assert.equal(id, "fixture");
      assert.match(sdp, /m=video /);
      return run(`(async()=>{
        const remote=window.qaPeer=new RTCPeerConnection();
        remote.ondatachannel=({channel})=>{
          channel.onopen=()=>channel.send(JSON.stringify({type:"session.started"}));
        };
        await remote.setRemoteDescription({type:"offer",sdp:${JSON.stringify(sdp)}});
        await remote.setLocalDescription(await remote.createAnswer());
        if(remote.iceGatheringState!=="complete") await new Promise(resolve=>{
          remote.onicegatheringstatechange=()=>{if(remote.iceGatheringState==="complete")resolve()};
        });
        return remote.localDescription.sdp;
      })()`);
    });
    await run(`{
      prefs.liveVideo=true;
      window.originalDisplay=navigator.mediaDevices.getDisplayMedia;
      navigator.mediaDevices.getDisplayMedia=async()=>{
        const canvas=window.qaCanvas=document.createElement("canvas");
        window.qaDraw=setInterval(()=>canvas.getContext("2d").fillRect(0,0,50,50),100);
        window.qaDisplay=canvas.captureStream(10);
        return qaDisplay;
      };
      void 0;
    }`);
    await run("beginVoice()");
    await check(
      'voice && audioReady && broadcastPeer && $("sharingMode").textContent==="Live screen"',
    );
    await run('$("stop").click()');
    await check(
      '!voice && !broadcastPeer && !stream && qaDisplay.getTracks().every(t=>t.readyState==="ended")',
    );
    await run(
      "clearInterval(qaDraw);qaPeer.close();prefs.liveVideo=false;navigator.mediaDevices.getDisplayMedia=originalDisplay;void 0",
    );
    testLive = false;
    console.log("GPT-Live loopback and capture teardown passed");
    // Simulate a worklet rejecting after Stop and a successful restart.
    await run(`{
      const original = AudioWorklet.prototype.addModule;
      AudioWorklet.prototype.addModule = function () {
        AudioWorklet.prototype.addModule = original;
        return new Promise((_,reject)=>{ window.abortOld = () => reject(Error("stale worklet")); });
      };
      window.oldStart = beginVoice(); void 0;
    }`);
    await check('typeof window.abortOld==="function"');
    await run('$("stop").click()');
    await check("!voice && !stream && !context");
    await run("beginVoice()");
    await run("window.abortOld(); window.oldStart");
    await run('dive.invoke("settings")');
    await check('voice && stream && context?.state==="running"');
    await run('$("stop").click()');
    await check("!voice && !stream && !context");
    // Exercise both Live sample rates through the actual renderer worklet.
    for (const [provider, sampleRate] of [
      ["gemini", 16000],
      ["routerlive", 24000],
    ]) {
      rate = sampleRate;
      const block = new Promise((resolve) =>
        ipcMain.once("audio", (_, data) => resolve(data.byteLength)),
      );
      await run(`prefs.provider="${provider}";beginVoice()`);
      await check(
        'voice && !$("sharing").hidden && $("sharingMode").textContent==="Live screen" && $("state").textContent==="Listening"',
      );
      await run('status("Listening…")');
      await check(
        'innerHeight <= 86 && !$("stop").hidden && $("response").hidden && $("state").clientWidth >= $("state").scrollWidth && $("sharing").clientWidth > 0 && $("micToggle").getBoundingClientRect().right <= innerWidth',
      );
      assert.equal(await block, (rate / 50) * 2);
      await run('$("micToggle").click();$("fold").click()');
      await check(
        'innerWidth===306 && innerHeight<=74 && voice && !stream.getAudioTracks()[0].enabled && $("stop").clientWidth>0 && $("stop").clientWidth===$("stop").clientHeight && $("compactText").innerText==="Live screen" && $("compactText").clientWidth>0 && panel.scrollWidth<=panel.clientWidth',
      );
      await run(
        'document.dispatchEvent(new KeyboardEvent("keydown",{ctrlKey:true,key:"d"}))',
      );
      await check(
        'innerWidth===472 && voice && stream.getAudioTracks()[0].enabled && !$("prompt").hidden',
      );
      await run('$("stop").click()');
      await check("!voice && !stream && !context");
    }
    console.log("Gemini Live indicators, PCM rates and Stop passed");
    ipcMain.removeHandler("permissions");
    let inputAccess = "allow";
    let mic = "allow";
    let prompts = 0;
    let inputPrompts = 0;
    ipcMain.handle("permissions", (_, action) => {
      if (action === "input") inputPrompts++;
      if (action === "mic") {
        prompts++;
        mic = "ready";
      }
      return {
        input: inputAccess,
        screen: "ready",
        mic,
        detail: "Test device",
      };
    });
    await run(
      'prefs.platform="darwin"; $("settings").hidden=false; tabs("Permissions")',
    );
    await check(
      '!$("micRow").hidden && $("micPerm").textContent.includes("Allow")',
    );
    await run('$("checkAll").click()');
    await check('!checking && !$("setupError").hidden');
    assert.equal(inputPrompts, 1);
    assert.equal(
      prompts,
      0,
      "Wait for the first system permission before asking for the next one",
    );
    inputAccess = "ready";
    await run('window.dispatchEvent(new Event("focus"))');
    await check('$("inputPerm").textContent.includes("Ready")');
    await run('$("checkAll").click()');
    await check('$("micPerm").textContent.includes("Ready")');
    assert.equal(prompts, 1);
    mic = "settings";
    await run('window.dispatchEvent(new Event("focus"))');
    await check(
      '$("micPerm").textContent.includes("Settings") && !$("micPerm").disabled',
    );
    assert.equal(prompts, 1);
    console.log("Microphone permission request and revocation refresh passed");
    const { messagesFor } = require("../app/i18n");
    await run(
      `setUiLanguage("ko-KR", ${JSON.stringify(messagesFor("ko"))}); applyLanguage(prefs); refreshVoice(); refreshPermissions()`,
    );
    await check(
      'document.documentElement.lang==="ko" && $("micPerm").textContent==="설정 ↗"',
    );
    assert.equal(await run('$("micRow").hidden'), false);
    assert.equal(
      await run('$("prompt").placeholder'),
      "OpenDive에 요청하세요…",
    );
    assert.equal(
      await run(
        '$("provider").querySelector("option[value=custom]").textContent',
      ),
      "OpenAI 호환 API",
    );
    console.log("Korean settings and microphone recovery passed");
    console.log("Synthetic capture, crop and recording passed");
    await run("openSettings()");
    assert.equal(await run('$("quit").textContent'), "OpenDive 종료");
    assert.equal(
      await run(`(() => {
        const header = $("settings").querySelector("header");
        const quit = $("quit").getBoundingClientRect();
        const back = $("back").getBoundingClientRect();
        return quit.width > 0 && quit.right <= back.left &&
          header.scrollWidth <= header.clientWidth;
      })()`),
      true,
    );
    const quitting = new Promise((resolve) =>
      app.once("before-quit", (event) => {
        event.preventDefault();
        resolve();
      }),
    );
    await run('$("quit").click()');
    await quitting;
    console.log("Settings Quit OpenDive reaches app shutdown");
    nextPhase();
    app.exit(process.exitCode || 0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
