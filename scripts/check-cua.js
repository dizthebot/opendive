const path = require("node:path");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { setTimeout: wait } = require("node:timers/promises");
// Launch with the packaged Electron executable in Node mode. The production
// module must run from app.asar so its SDK resolution matches the installed app.
const packagedMac = process.argv[2] === "--packaged-mac";
const packaged = process.argv[2] === "--packaged";
const resources = path.resolve(path.dirname(process.execPath), "../Resources");
if (packagedMac) {
  assert.equal(process.platform, "darwin");
  assert.equal(process.arch, process.argv[3]);
  assert.ok(process.versions.electron);
}
const { Cua } = require(
  packagedMac ? path.join(resources, "app.asar/app/cua.js") : "../app/cua",
);
const root = packagedMac
  ? path.join(resources, "cua")
  : packaged
    ? path.resolve(process.argv[3])
    : process.argv[2] ||
      path.join(__dirname, "../vendor", process.platform + "-" + process.arch);
const client = new Cua(
  root,
  packagedMac || packaged
    ? path.join(root, "notices/sunset.cua-theme")
    : path.join(__dirname, "../packaging/cua/sunset.cua-theme"),
);
async function test() {
  assert(client.available, "Run npm run driver before checking Cua.");
  const exeGuards = {
    windowsHide: true,
    env: { ...process.env, DO_NOT_TRACK: "1" },
  };
  execFileSync(
    client.exe,
    ["cursor-theme", "inspect", client.themeFile],
    exeGuards,
  );
  const tools = await client.connect();
  console.log(
    "Cua Driver",
    client.version,
    "·",
    tools.size,
    "MCP tools on",
    process.platform,
    process.arch,
  );
  assert.equal(client.version, require("./cua-runtime.json").version);
  for (const name of [
    "list_apps",
    "list_windows",
    "launch_app",
    "click",
    "drag",
    "press_key",
    "type_text",
    "get_desktop_state",
    "get_window_state",
    "run_steps",
    "verify_state",
    "scroll",
    "set_agent_cursor",
    "get_agent_cursor_state",
    "check_permissions",
    "start_session",
    "end_session",
    "get_browser_state",
    "browser_prepare",
  ])
    assert(tools.has(name), "Missing " + name);
  // OpenDive uses MCP's individual tool schemas, not the SDK's typed input.
  // Check the fields that preserve the selected target and capture limits.
  const parameters = {
    drag: ["scope", "from_x", "from_y", "to_x", "to_y"],
    get_window_state: [
      "pid",
      "window_id",
      "include_screenshot",
      "include_accessibility_tree",
    ],
    run_steps: ["steps", "pid", "window_id"],
    start_session: ["session"],
    browser_prepare: [
      "pid",
      "window_id",
      "strategy",
      "profile",
      "allow_launch",
    ],
    get_browser_state: ["pid", "window_id"],
    set_agent_cursor: ["enabled", "theme", "motion", "session"],
    press_key: ["key", "modifiers", "scope"],
    click: ["count", "button", "scope", "x", "y"],
    get_desktop_state: ["metadata_only"],
  };
  if (process.platform === "win32") {
    parameters.launch_app = ["urls"];
    for (const name of ["type_text", "press_key"]) {
      parameters[name] = [
        ...(parameters[name] || []),
        "target",
        "delivery_mode",
      ];
      assert(
        tools
          .get(name)
          ?.inputSchema.properties.delivery_mode?.enum?.includes("foreground"),
        "Missing exact foreground delivery for " + name,
      );
    }
  }
  for (const [name, keys] of Object.entries(parameters))
    for (const key of keys)
      assert(
        tools.get(name)?.inputSchema.properties[key],
        "Missing " + name + " parameter " + key,
      );
  assert(
    tools
      .get("get_desktop_state")
      .inputSchema.properties.metadata_only.enum.includes("display"),
  );
  assert(
    tools.get("click").inputSchema.properties.button.enum.includes("none"),
  );
  const browser = client.browserSession("catalog");
  try {
    const browserTools = await browser.connect();
    assert.equal(
      browser.version,
      require("./cua-browser-runtime.json").version,
    );
    for (const action of [
      "browser_prepare",
      ...Object.keys(require("../app/browser").fields),
    ])
      assert(browserTools.has(action), "Missing scoped command " + action);
    assert(browserTools.get("get_browser_state").inputSchema.properties.tab_id);
    console.log("Typed browser driver", browser.version, "verified");
  } finally {
    await browser.close();
  }
  console.log("Checking permissions");
  await client.call("check_permissions");
  console.log("Checking cursor");
  const state = async () => client.call("get_agent_cursor_state");
  if (client.overlayError) {
    console.warn(client.overlayError);
    assert.equal(process.platform, "darwin");
    assert.match(client.overlayError, /Window Server/);
    console.warn("No graphical session. Native cursor rendering unverified.");
    return;
  }
  let cursor;
  for (let i = 0; i < 20; i++) {
    cursor = await state();
    if (cursor.theme?.id === "app.opendive.halo") break;
    await wait(100);
  }
  assert.equal(cursor.theme?.id, "app.opendive.halo");
  const display = await client.call(
    "get_desktop_state",
    { metadata_only: "display" },
    undefined,
    true,
  );
  assert(!display.isError);
  assert(
    display.structuredContent?.width > 0 &&
      display.structuredContent?.height > 0,
  );
  assert(!display.content.some((block) => block.type === "image"));
  console.log("Native theme, permissions and command catalog passed.");
  const apps = await client.apps();
  console.log("Launchable apps", apps.length);
  for (const app of apps) assert.equal(typeof app.name, "string");
  for (const key of [
    "click",
    "type_text",
    "scroll",
    "get_desktop_state",
    "launch_app",
  ]) {
    const s = tools.get(key).inputSchema;
    console.log(key, Object.keys(s.properties).join(","), s.required || []);
  }
}
test()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => client.close());
