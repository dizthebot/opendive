const test = require("node:test");
const assert = require("node:assert/strict");
const w = require("../app/workspace");
const { modelTool } = require("../app/cua-actions");
const { definitions, actions } = require("../app/driver-tools");
const target = {
  pid: 999999,
  window_id: 42,
  app_name: "Editor",
  bounds: { x: -1200, y: 0, width: 900, height: 600 },
};
const step = (tool, args) => ({
  action: "cua",
  text: JSON.stringify({ tool, arguments: args }),
});
test("the picker identifies an app on a negative-origin monitor and omits our own and minimized windows", () => {
  const data = {
    windows: [
      target,
      { ...target, minimized: true },
      { ...target, pid: process.pid },
      { ...target, is_on_screen: false },
    ],
  };
  assert.deepEqual(
    w.choices(data, (b) => (b.x < 0 ? "Screen 2" : "Screen 1")),
    [
      {
        pid: target.pid,
        window_id: 42,
        app_name: "Editor",
        label: "Screen 2 · Editor",
      },
    ],
  );
  assert.doesNotMatch(w.instructions(target), /Editor/);
  assert.match(
    w.summary(
      step("run_steps", {
        steps: [{ tool: "click", expect: [{}] }, { tool: "type_text" }],
      }),
      target,
    ),
    /1. click · check result\n2. type text/,
  );
});
test("target identity is verified again after review and cancellation wins", async () => {
  const signal = new AbortController();
  const check = (window) =>
    w.confirmTarget(
      { call: async () => ({ windows: [window] }) },
      target,
      signal.signal,
    );
  await check(target);
  for (const change of [
    { window_id: 3 },
    { app_name: "Other" },
    { pid: 53 },
    { minimized: true },
    { is_on_screen: false },
  ])
    await assert.rejects(check({ ...target, ...change }), /unavailable/);
  signal.abort();
  await assert.rejects(check(target), { name: "AbortError" });
});
test("window mode binds exact identifiers and rejects all other routes", () => {
  const request = w.restricted(
    step("get_window_state", { query: "Save" }),
    target,
  );
  assert.deepEqual(JSON.parse(request.text).arguments, {
    query: "Save",
    pid: target.pid,
    window_id: 42,
  });
  for (const command of [
    { action: "click" },
    step("browser_click", {}),
    step("get_window_state", { window_id: 53 }),
    step("run_steps", { app: "Editor" }),
    step("run_steps", { delivery_mode: "foreground" }),
    step("get_window_state", { include_screenshot: true }),
    step("run_script", {}),
  ])
    assert.throws(() => w.restricted(command, target), /Background window/);
});
test("browser declarations and trusted delivery are bound to driver capabilities", async () => {
  const tools = new Map(
    [
      "browser_click",
      "get_browser_state",
      "browser_type",
      "browser_navigate",
      "get_window_state",
    ].map((name) => [
      name,
      {
        inputSchema: {
          properties: {
            target_id: { type: "string" },
            tab_id: { type: "string" },
            ref: { type: "string" },
          },
        },
      },
    ]),
  );
  const full = definitions(tools, false, false, true);
  assert.deepEqual(
    definitions(tools, false, true).map((f) => f.name),
    ["get_window_state"],
  );
  const args = { target_id: "t", tab_id: "tab", ref: "p1:5" };
  let sent = [];
  const driver = {
    connect: async () => tools,
    call: async (name, params) => {
      sent.push(params);
      return {};
    },
  };
  const call = (s, session = true) =>
    modelTool(
      driver,
      s,
      new AbortController().signal,
      async () => {},
      undefined,
      false,
      undefined,
      session ? { access: driver } : undefined,
    );
  assert.deepEqual(JSON.parse(await call(step("tools"), false)), [
    "get_window_state",
  ]);
  await assert.rejects(
    call(step("get_browser_state", { pid: 1, window_id: 42 }), false),
  );
  await assert.rejects(call(step("browser_click", args), false));
  assert.equal(sent.length, 0);
  await call(actions(full, "browser_click", args)[0]);
  assert.deepEqual(sent[0], {
    ...args,
    input_route: "trusted",
    delivery_mode: "background",
  });
  await call(step("get_browser_state", { pid: 1, window_id: 42 }));
  assert.equal(sent[1].include_screenshot, false);
  for (const s of [
    step("browser_click", { ...args, delivery_mode: "foreground" }),
    step("browser_type", { ...args, ref: "" }),
    step("browser_click", { ...args, x: 1 }),
    step("browser_navigate", { ...args, url: "file:///etc/hosts" }),
    step("get_browser_state", { pid: 1 }),
    step("get_browser_state", { ...args, window_id: 42 }),
  ])
    await assert.rejects(call(s));
  assert.equal(sent.length, 2);
});
test("personal notes are bounded, scoped to one provider and removable", () => {
  const { saveConfig, defaults } = require("../app/providers");
  const prefs = {
    provider: "deepseek",
    model: defaults.deepseek,
    preferences: "",
    memory: "P".repeat(900),
  };
  const save = (config, p) =>
    saveConfig(config, p, null, { DEEPSEEK_API_KEY: "sk-env" });
  const config = save({ memories: { chatgpt: "keep" } }, prefs);
  assert.equal(config.memories.deepseek.length, 800);
  const erased = save(config, { ...prefs, memory: "" });
  assert.deepEqual(erased.memories, { chatgpt: "keep" });
});
test("partial work generates safe advice and a bounded execution record", () => {
  const steps = Array.from({ length: 7 }, (_, i) => ({
    action: i ? "click" : "type",
    text: "secret",
    state: "Unconfirmed",
    sequence: { sent: 1, total: 2 },
  }));
  const record = w.nextStep({ steps });
  assert.doesNotMatch(record, /type|secret/);
  assert.match(record, /1\/2 sent/);
  assert.match(w.diagnostic({ steps }), /already run/);
  assert.match(
    w.diagnostic({ steps: [], status: "Stopped · Background" }),
    /window/,
  );
});
test("50 distinct two-step fixtures have exactly one valid choice at each stage", () => {
  const all = require("../scripts/bench-tasks").cases();
  assert.equal(new Set(all.map((t) => t.request)).size, 50);
  for (const t of all) {
    assert.equal(t.names.filter((n) => n === t.name).length, 1);
    assert.equal(t.controls.filter((n) => n === t.action).length, 1);
  }
});
