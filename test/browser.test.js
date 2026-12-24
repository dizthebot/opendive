const assert = require("node:assert/strict");
const test = require("node:test");
const { Access, bind, prepare, fields } = require("../app/browser");
const { translate } = require("../app/i18n");
const { saveConfig } = require("../app/providers");
const { definitions } = require("../app/driver-tools");
const { modelTool } = require("../app/cua-actions");
const { restricted } = require("../app/workspace");
const w = { pid: 51, window_id: 94, app_name: "chrome.exe" };
const ids = { target_id: "target", tab_id: "tab" };
const state = {
  binding_quality: "exact",
  mutation_allowed: true,
  target_id: "target",
  tabs: [{ tab_id: "tab", active: true }],
};
const target = bind({ ...w, ...state }, state.tabs[0]);
const step = (tool, args = {}) => ({
  action: "cua",
  text: JSON.stringify({ tool, arguments: args }),
});
function fixture() {
  const sent = [];
  const driver = {
    browserMode: "existing",
    ready: true,
    connect: async () => new Map(Object.keys(fields).map((k) => [k, {}])),
    browserSession(mode) {
      assert.equal(mode, "existing");
      return driver;
    },
    async disconnectBrowser() {
      sent.push(["disconnect"]);
    },
    async call(tool, args, signal, raw) {
      signal.throwIfAborted();
      sent.push([tool, args]);
      if (tool === "list_windows") return { windows: [w] };
      if (tool === "browser_prepare")
        return (
          driver.prep ?? {
            prepared: true,
            prepared_pid: w.pid,
            action: "attached_existing_profile",
          }
        );
      if (tool === "get_browser_state") {
        if (raw)
          return (
            driver.probe ?? {
              structuredContent: {
                refusal: { code: "browser_consent_required" },
              },
            }
          );
        return driver.state ?? state;
      }
      return { status: "ok" };
    },
  };
  return {
    driver,
    sent,
    access: new Access(driver),
    signal: new AbortController().signal,
  };
}
const request = { pid: w.pid, window_id: w.window_id };
test("stored profile permission is explicit, separate from Never ask and reset on provider change", () => {
  const form = {
    provider: "chatgpt",
    model: "gpt-6.3-astra",
    preferences: "",
    reviewMode: "automatic",
  };
  const save = (config, autoBrowser) =>
    saveConfig(config, { ...form, autoBrowser }, null, {});
  assert.equal(save({}).autoBrowser, false);
  assert.equal(save({}, "true").autoBrowser, false);
  assert.equal(save({}, true).autoBrowser, true);
  assert.equal(save({ provider: "api" }, true).autoBrowser, false);
});
test("bind on demand, prepare on Cua setup refusal, reuse without a second prompt and disconnect", async () => {
  const { access, driver, signal, sent } = fixture();
  assert.equal(sent.length, 0);
  const result = await access.call("get_browser_state", request, signal);
  assert.equal(result.target_id, ids.target_id);
  assert.deepEqual(sent.find(([n]) => n === "browser_prepare")[1].strategy, {
    kind: "existing_profile",
  });
  driver.probe = { structuredContent: state };
  await access.call("get_browser_state", request, signal);
  assert.equal(sent.filter(([n]) => n === "browser_prepare").length, 1);
  await access.close();
  await assert.rejects(access.call("browser_click", ids, signal));
});
test("do not widen an ambiguous, denied, stale or mismatched attachment", async () => {
  for (const bad of [
    { ...state, binding_quality: "weak" },
    { ...state, mutation_allowed: false },
    { refusal: { code: "browser_consent_revoked" } },
    {
      refusal: { code: "browser_requires_setup" },
      next_call: { tool: "browser_prepare", arguments: { ...request, pid: 1 } },
    },
  ]) {
    const { access, driver, signal, sent } = fixture();
    driver.probe = { structuredContent: bad };
    await assert.rejects(access.call("get_browser_state", request, signal));
    await assert.rejects(
      access.call("get_browser_state", request, signal),
      /refused/,
    );
    assert.ok(!sent.some(([n]) => n === "browser_prepare"));
  }
  const { access, signal, sent } = fixture();
  await assert.rejects(
    access.call("get_browser_state", { ...request, pid: 1 }, signal),
  );
  assert.equal(sent.length, 1);
});
test("setup failures are localized, omit private details and never retry during the same turn", async () => {
  for (const [code, reason] of [
    ["browser_binding_ambiguous", /identifier la fenêtre/],
    ["browser_wrong_target_refused", /identifier la fenêtre/],
    ["browser_consent_required", /Autoriser ou Annuler/],
    ["browser_consent_denied", /refusé ou révoqué/],
    ["background_unavailable", /premier plan/],
    ["other", /Réglages → Espace de travail/],
  ]) {
    const { driver, signal, sent } = fixture();
    const access = new Access(driver, null, (text) => translate("fr", text));
    driver.prep = {
      refusal: {
        code,
        detail: { message: "private", next_call: { tool: "browser_prepare" } },
      },
    };
    await assert.rejects(
      access.call("get_browser_state", request, signal),
      (error) => {
        assert.match(error.message, reason);
        assert.doesNotMatch(error.message, /private|browser_prepare|Cua/);
        return true;
      },
    );
    await assert.rejects(
      access.call("get_browser_state", request, signal),
      /refusée/,
    );
    await assert.rejects(access.call("browser_click", ids, signal), /refusée/);
    assert.deepEqual(
      sent.map(([name]) => name),
      ["list_windows", "get_browser_state", "browser_prepare", "disconnect"],
    );
  }
});
test("a conflicting nested setup suggestion cannot widen the selected profile", async () => {
  const { driver, signal, access, sent } = fixture();
  const next = {
    tool: "browser_prepare",
    arguments: { ...request, strategy: { kind: "existing_profile" } },
  };
  driver.probe = {
    structuredContent: {
      next_call: next,
      refusal: {
        code: "browser_requires_setup",
        detail: {
          next_call: { ...next, arguments: { ...next.arguments, pid: 100 } },
        },
      },
    },
  };
  await assert.rejects(access.call("get_browser_state", request, signal));
  assert.ok(!sent.some(([name]) => name === "browser_prepare"));
});
test("a lost browser connection stops the turn without offering setup to the model", async () => {
  const { driver, signal, access, sent } = fixture();
  await access.call("get_browser_state", request, signal);
  driver.state = {
    refusal: {
      code: "browser_consent_revoked",
      detail: { next_call: { tool: "browser_prepare" } },
    },
  };
  await assert.rejects(
    access.call("get_browser_state", ids, signal),
    /revoked/,
  );
  await assert.rejects(
    access.call("get_browser_state", request, signal),
    /refused/,
  );
  assert.equal(sent.at(-1)[0], "disconnect");
  assert.equal(sent.filter(([name]) => name === "browser_prepare").length, 1);
});
test("browser MCP errors keep the structured refusal for the session handler", async () => {
  const { Cua } = require("../app/cua");
  const child = new Cua(".").browserSession("existing");
  const refusal = { code: "browser_consent_required" };
  const result = {
    isError: true,
    structuredContent: { refusal, prepared: true },
    content: [{ type: "text", text: "private" }],
  };
  child.client = { callTool: async () => result };
  child.tools = new Map(
    ["get_browser_state", "browser_prepare"].map((name) => [
      name,
      { inputSchema: {} },
    ]),
  );
  for (const name of child.tools.keys()) {
    assert.deepEqual(await child.request(name, {}), { refusal });
    assert.equal(await child.request(name, {}, undefined, true), result);
  }
});
test("the isolated session never accepts a path, tab override, grant or desktop tool", async () => {
  for (const s of [
    step("browser_prepare"),
    step("get_browser_state", ids),
    step("get_browser_state", { include_screenshot: true }),
    step("browser_download", { destination_root: "/" }),
    step("browser_set_input_files", { files: ["secret"] }),
    step("browser_pointer", { input_route: "dom_event" }),
    step("browser_dialog", { action: "accept" }),
    step("run_script"),
  ])
    assert.throws(() => restricted(s, target));
  const { driver, signal, sent } = fixture();
  driver.browserMode = "isolated";
  await prepare(driver, null, signal);
  assert.deepEqual(sent[0], [
    "browser_prepare",
    { allow_launch: true, profile: { mode: "isolated_new" } },
  ]);
});
test("scope and schema match for streaming and text adapters", () => {
  const tools = new Map(
    Object.entries(fields).map(([name, keys]) => [
      name,
      {
        inputSchema: {
          properties: Object.fromEntries(
            [
              ...keys,
              "session",
              "target_id",
              "tab_id",
              "files",
              "destination_root",
              "pid",
              "window_id",
            ].map((k) => [k, { type: "string" }]),
          ),
          required: ["target_id", "tab_id", "session"],
        },
      },
    ]),
  );
  for (const live of [true, false]) {
    for (const optIn of [undefined, false, "true"]) {
      assert.deepEqual(
        definitions(tools, live, false, optIn).map((t) => t.name),
        ["desktop"],
      );
    }
    const list = definitions(tools, live, "browser");
    assert.equal(list.length, Object.keys(fields).length);
    for (const t of list)
      assert.deepEqual(Object.keys(t.parameters.properties), fields[t.name]);
    const auto = definitions(tools, live, false, true);
    assert.equal(auto.filter((t) => t.name === "browser_click").length, 1);
    assert.ok(!auto.some((t) => t.name === "browser_motion_policy"));
    assert.ok(!definitions(tools, live, true, true).length);
  }
});
test("long pages retain action refs and snapshots never include desktop pixels", async () => {
  const { driver, signal, sent } = fixture();
  driver.state = {
    mode: "snapshot",
    content_refs: ["x".repeat(15000)],
    refs: [{ ref: "p1:5", name: "Verify" }],
    outline: "observed",
  };
  const result = await modelTool(
    driver,
    restricted(step("get_browser_state", { query: "Verify" }), target),
    signal,
    async () => {},
    null,
    false,
    null,
    target.browser,
  );
  assert.match(result, /p1:5/);
  assert.match(result, /observed/);
  assert.ok(result.length < 500);
  assert.deepEqual(sent[0][1], {
    ...ids,
    query: "Verify",
    snapshot_format: "semantic_v2",
    include_screenshot: false,
  });
});
test("file selection is local, cancellation and Stop never dispatch, deep links stay HTTPS", async () => {
  const { driver, signal, sent } = fixture();
  const call = (tool, args, choose) =>
    modelTool(
      driver,
      restricted(step(tool, args), target),
      signal,
      async () => {},
      null,
      false,
      null,
      { ...target.browser, choose },
    );
  await assert.rejects(
    call("browser_download", { ref: "p1:4" }, async () => null),
  );
  for (const url of [
    "https://alice:pw@host.com/a",
    "https://127.0.0.1/",
    "file:///tmp",
    "chrome://inspect",
    "https://localhost/a",
  ])
    await assert.rejects(call("browser_navigate", { url }));
  assert.equal(sent.length, 0);
  await call("browser_navigate", { url: "https://example.com/a?b=1" });
  await call("browser_set_input_files", { ref: "p1:4" }, async () => ({
    files: ["local"],
  }));
  assert.deepEqual(sent[1][1].files, ["local"]);
  const controller = new AbortController();
  await assert.rejects(
    modelTool(
      driver,
      restricted(step("browser_click", { ref: "p1:4" }), target),
      controller.signal,
      async () => controller.abort(),
      null,
      false,
      null,
      target.browser,
    ),
  );
  assert.equal(sent.length, 2);
});

test("desktop discovery only uses scoped tab commands on opt-in and never exposes raw CDP", async () => {
  const { catalog } = require("../app/driver-tools");
  const desktop = new Map([
    ["browser_cdp", {}],
    ["get_browser_state", { inputSchema: { properties: { pid: {} } } }],
  ]);
  const tabs = new Map([
    [
      "browser_click",
      { inputSchema: { properties: { ref: { type: "string" } } } },
    ],
    [
      "get_browser_state",
      { inputSchema: { properties: { tab_id: { type: "string" } } } },
    ],
  ]);
  let probes = 0;
  const driver = {
    available: true,
    connect: async () => desktop,
    browserTools: async () => {
      probes++;
      return tabs;
    },
  };
  const tools = async (optIn) =>
    (await catalog(driver, false, 1000, false, optIn)).map((t) => t.name);
  assert.deepEqual(await tools(false), ["desktop"]);
  assert.equal(probes, 0);
  assert.deepEqual((await tools(true)).sort(), [
    "browser_click",
    "desktop",
    "get_browser_state",
  ]);
  assert.equal(probes, 1);
  driver.browserTools = async () => {
    throw Error("unavailable");
  };
  assert.deepEqual(await tools(true), ["desktop"]);
  for (const scope of [undefined, target.browser]) {
    await assert.rejects(
      modelTool(
        driver,
        step("browser_cdp"),
        AbortSignal.timeout(1000),
        assert.fail,
        null,
        false,
        null,
        scope,
      ),
      /Apps & tools/,
    );
  }
});
