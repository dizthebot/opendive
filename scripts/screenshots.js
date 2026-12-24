// Render only the isolated OpenDive windows. Never capture the user's desktop.
const { app, BrowserWindow, nativeTheme } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opendive-gallery-"));
app.setPath("userData", dir);
app.commandLine.appendSwitch("force-device-scale-factor", "1");
app.setVersion(require("../package.json").version);
app.getPreferredSystemLanguages = () => ["en-US"];
for (const name of [
  "OPENAI_API_KEY",
  "AI_GATEWAY_API_KEY",
  "OPENDIVE_CUSTOM_API_KEY",
  "OPENDIVE_CUSTOM_BASE_URL",
  "OPENROUTER_API_KEY",
  "GEMINI_API_KEY",
  "HYPRLAND_INSTANCE_SIGNATURE",
  "OPENDIVE_MODEL",
])
  delete process.env[name];
const output =
  process.argv[2] || path.resolve(__dirname, "../docs/screenshots");
fs.mkdirSync(output, { recursive: true });
// Deterministic sample provider metadata. No real key, login, prompt or audio.
require("../app/codex").Server = class {
  async account() {
    return true;
  }
  async request() {
    return {
      data: [
        {
          model: "gpt-6.3-astra",
          serviceTiers: [{ id: "priority", name: "Fast" }],
          inputModalities: ["image", "audio"],
          isDefault: true,
        },
        {
          model: "gpt-6.1-terra",
          serviceTiers: [],
          inputModalities: ["image"],
        },
      ],
    };
  }
  close() {}
};
require("../app/openrouter").catalog = async () => [
  { id: "google/gemini-4-neon", audio: true },
];
require("../app/vercel").gatewayModels = async () => [
  { id: "google/gemini-4-neon-fast" },
  { id: "openai/gpt-5.4-mini" },
];
require("../app/local-services").ready = async () => true;
require("../app/local-services").discover = async (provider) => ({
  models: provider === "studio" ? ["Qwen4-35B-A3B-4bit"] : [],
  speech: true,
  error: "",
});
require("../app/main");
app
  .whenReady()
  .then(async () => {
    nativeTheme.themeSource = "dark";
    let bar;
    for (let i = 0; i < 80; i++) {
      await wait(150);
      bar = BrowserWindow.getAllWindows().find(
        (w) =>
          w.webContents.getURL().endsWith("bar.html") &&
          !w.webContents.isLoading(),
      );
      if (bar) break;
    }
    if (!bar)
      throw Error(
        "Bar missing " +
          BrowserWindow.getAllWindows().map((w) => w.webContents.getURL()),
      );
    await wait(900);
    const run = (code) => bar.webContents.executeJavaScript(code);
    async function shot(name, code) {
      await run(code);
      await wait(300);
      const png = await bar.webContents.capturePage();
      if (png.isEmpty()) throw Error("Empty capture: " + name);
      fs.writeFileSync(path.join(output, name + ".png"), png.toPNG());
      console.log(name, png.getSize());
    }
    await shot("connect", '$("tabConnection").click()');
    await shot("choose", '$("chooseSetup").click()');
    await shot("suggestion", 'suggest("chat")');
    await run('$("guideBack").click();$("guideBack").click()');
    await shot(
      "languages",
      '$("language").value="ar";$("language").onchange()',
    );
    await run('$("language").value="auto";$("language").onchange()');
    await shot("permissions", '$("tabPermissions").click()');
    await shot(
      "gemini",
      '$("tabConnection").click();$("provider").value="gemini";loadProvider()',
    );
    nativeTheme.themeSource = "light";
    await shot(
      "openrouter-neon",
      '$("tabConnection").click();$("provider").value="openrouter";loadProvider()',
    );
    await shot("vercel", '$("provider").value="vercel";loadProvider()');
    await shot(
      "custom",
      `(async () => {
        $("provider").value="custom";
        await loadProvider();
        $("baseUrl").value="https://gateway.example.com/v1";
        $("baseUrl").oninput();
        $("model").value="team/vision";
      })()`,
    );
    await shot("studio", '$("provider").value="studio";loadProvider()');
    nativeTheme.themeSource = "dark";
    await shot("minicpm", '$("provider").value="minicpm";loadProvider()');
    nativeTheme.themeSource = "light";
    await run("prefs.onboarded=true;openSettings(prefs)");
    await shot("settings-connection", '$("tabConnection").click()');
    await shot("preferences", '$("tabOptions").click()');
    await shot(
      "activity",
      'renderActivity({simulation:true,entries:[{at:new Date(2026,0,1,16,24,7),elapsed:1250,status:"Simulated",provider:"local",steps:[{action:"scroll",ms:4,state:"Preview"}]}]});$("tabHistory").click();$("activity").open=true',
    );
    await run(
      '$("activity").open=false;renderActivity({simulation:false,entries:[]})',
    );
    await shot("cursor", '$("tabCursor").click()');
    await shot("safety", '$("tabSafety").click()');
    await shot("voice", '$("tabVoice").click()');
    await shot("memory", '$("tabMemory").click()');
    await run('$("tabCursor").click()');
    const bounds = await run(
      'const b=$("slow").getBoundingClientRect();[b.left,b.top,b.right,b.bottom].map(x=>x*devicePixelRatio)',
    );
    console.log("Checkbox bounds in pixels", bounds);
    await shot(
      "command",
      'prefs.onboarded=true;closeSettings();$("identity").hidden=false;displayModel("chatgpt","gpt-6.3-astra");input.value="When’s my design review?";refresh();input.blur()',
    );
    await shot(
      "toolbar",
      '$("layoutSwitch").click();input.value="Save the diagram";refresh();input.blur()',
    );
    await run('$("layoutSwitch").click()');
    nativeTheme.themeSource = "dark";
    await shot(
      "listening",
      'input.value="";voice=true;audioReady=true;prefs.liveVideo=true;refresh();status("Thursday at 2 pm.");input.blur()',
    );
    await shot("compact", 'status("");foldBar(true);input.blur()');
    await shot(
      "steer",
      'foldBar(false);voice=false;editable=busy=true;progress={index:2,action:"get_browser_state",state:"Checking"};renderActivity({guideSupport:true,windowSupport:true,entries:[{at:Date.now(),provider:"ChatGPT",status:"Running",steps:[{action:"get_browser_state",state:"Verified",duration:182,ms:0},{action:"browser_click",state:"Checking",ms:182}]}]});taskStrip();refresh();status("Checking the two delivered orders…");input.blur()',
    );
    await shot(
      "simulation",
      'progress=null;editable=busy=false;renderActivity({simulation:true,guideSupport:true,windowSupport:true,entries:[]});taskStrip();refresh();status("**Simulation · Nothing executed**\\n1. scroll down");input.blur()',
    );
    app.quit();
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
