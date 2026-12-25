const test = require("node:test");
const assert = require("node:assert/strict");
const { actions, definitions, catalog, plan } = require("../app/driver-tools");
const { modelTool, windowTool } = require("../app/cua-actions");
const { Cua } = require("../app/cua");
test("invalid arguments return only safe guidance before dispatch", () => {
  const { planFeedback } = require("../app/commands");
  for (const step of [
    { action: "type" },
    { action: "cua", text: "private" },
    { action: "launch", text: "private.exe" },
    { action: "visit", text: "https://private.local/" },
    { action: "click", x: 10, y: -1 },
    { action: "scroll", x: 20, y: 30, dy: 3100 },
    { action: "drag", x: 10, y: 20 },
    { action: "copy_region", x: 10, y: 20, w: 1000, h: 10 },
  ]) {
    const args = { steps: [step] };
    assert.throws(() => actions(undefined, "desktop", args));
    const result = plan(undefined, "desktop", args);
    assert.equal(result.steps, undefined);
    assert.match(result.feedback, /No actions ran/);
    assert.doesNotMatch(result.feedback, /private/);
  }
  assert.throws(() => plan([], "unknown", {}), /Unknown/);
  assert.throws(() => planFeedback(Error("transport")), /transport/);
});

const entry = (name, properties = {}) => [
  name,
  { name, inputSchema: { properties } },
];
const tools = new Map([
  entry("click"),
  entry("run_script"),
  entry("get_window_state", {
    pid: { type: "integer" },
    session: { type: "string" },
  }),
  entry("run_steps", {
    app: { type: "string" },
    steps: {
      items: {
        properties: {
          args: { type: "object" },
          tool: { type: "string", enum: ["click"] },
        },
      },
    },
  }),
]);
const click = { tool: "click", args: { name: "Continue", role: "button" } };
const request = (args) => actions(definitions(tools), "run_steps", args)[0];
const valid = { app: "Fixture", steps: [click, click] };
test("only installed and supported native schemas reach models", async () => {
  const advertised = await catalog({
    available: true,
    connect: async () => tools,
  });
  assert.deepEqual(
    advertised.map((t) => t.name),
    ["get_window_state", "run_steps", "desktop"],
  );
  assert.deepEqual(Object.keys(advertised[0].parameters.properties), ["pid"]);
  assert.throws(() => actions(advertised, "run_script", {}), /Unknown/);
  assert.throws(() => actions(advertised, "verify_state", {}), /Unknown/);
  assert.deepEqual(
    (
      await catalog({
        available: true,
        connect: async () => {
          throw Error("offline");
        },
      })
    ).map((t) => t.name),
    ["desktop"],
  );
});
test("reject nested session, file, foreground and scope overrides before approval", async () => {
  for (const extra of [
    { steps: [] },
    { steps: Array(65).fill(click) },
    { app: " " },
    { app: undefined, pid: 1 },
    { steps: [{ tool: "run_script", args: {} }] },
    { delivery_mode: "foreground" },
    { steps: [{ ...click, expect: [{ window: "elsewhere" }] }] },
    ...[
      { session: "other" },
      { input_file: "test" },
      { delivery_mode: "foreground" },
      { foreground_fallback: true },
      { pid: 7 },
      { scope: "desktop" },
    ].map((args) => ({ steps: [{ ...click, args }] })),
  ]) {
    await assert.rejects(
      modelTool(
        { connect: async () => tools, call: assert.fail },
        request({ ...valid, ...extra }),
        new AbortController().signal,
        assert.fail,
      ),
      /background actions|other sessions/,
    );
  }
});
test("Stop during approval prevents native dispatch", async () => {
  const c = new AbortController();
  await assert.rejects(
    modelTool(
      { connect: async () => tools, call: assert.fail },
      request(valid),
      c.signal,
      () => c.abort(),
    ),
    { name: "AbortError" },
  );
});
test("a failed postcondition preserves the MCP report and never replays input", async () => {
  for (const foreground of [true, false])
    for (const failed of [false, true]) {
      const driver = Object.create(Cua.prototype);
      const schema = structuredClone(tools);
      schema.get("run_steps").inputSchema.properties.delivery_mode = {
        enum: ["foreground", "background"],
      };
      driver.tools = schema;
      driver.connect = async () => schema;
      let reviews = 0,
        calls = 0,
        ok;
      driver.client = {
        callTool: async ({ name, arguments: args }) => {
          assert.equal(name, "run_steps");
          assert.equal(
            args.delivery_mode,
            foreground ? "foreground" : "background",
          );
          assert.equal(args.observe.include_screenshot, false);
          assert.equal(args.steps.length, 2);
          calls++;
          return {
            isError: failed,
            structuredContent: {
              executed: failed ? 1 : 2,
              failed_step: failed ? 0 : null,
              steps: [{ phase: "expect" }],
              observation: { tree: "A".repeat(14000) },
            },
          };
        },
      };
      const output = await modelTool(
        driver,
        request(valid),
        new AbortController().signal,
        async (text) => {
          assert.match(text, /Continue/);
          reviews++;
        },
        (value) => (ok = value),
        foreground,
      );
      assert.equal(ok, !failed);
      assert.equal(reviews, 1);
      assert.equal(calls, 1);
      assert.equal(output.includes("Never replay"), failed);
      assert.match(output, /"phase":"expect"/);
      assert(output.length < 12200);
    }
});

test("window-local Cua sequences cannot receive normalized desktop points", async () => {
  const schema = definitions(tools).find(
    (t) => t.name === "run_steps",
  ).parameters;
  const props = schema.properties.steps.items.properties;
  assert(!("x" in props.args.properties));
  for (const args of [
    { ...click.args, element_token: "s00000001:4" },
    { x: 190, y: 368 },
    { ...click.args, x: 190, y: 368 },
    { role: "button" },
    {},
  ]) {
    const step = request({ ...valid, steps: [{ tool: "click", args }] });
    await assert.rejects(
      modelTool(
        { connect: async () => tools, call: assert.fail },
        step,
        new AbortController().signal,
        assert.fail,
      ),
      { code: "INVALID_BATCH_TARGET" },
    );
  }
});

test("live catalogs include direct verification and preserve discovery and original fields", async () => {
  const map = new Map([
    ...tools,
    entry("verify_state", { expect: { type: "array" } }),
    entry("list_windows", {
      app: { type: "string", description: "A long native explanation" },
    }),
  ]);
  const driver = { available: true, connect: async () => map };
  const live = await catalog(driver, true);
  assert.deepEqual(
    live.map((t) => t.name),
    [
      "list_windows",
      "get_window_state",
      "verify_state",
      "run_steps",
      "desktop",
    ],
  );
  assert.deepEqual(live[0].parameters.properties.app, { type: "string" });
  assert.equal(
    map.get("list_windows").inputSchema.properties.app.description,
    "A long native explanation",
  );
  const result = await modelTool(
    driver,
    { text: JSON.stringify({ tool: "tools" }) },
    new AbortController().signal,
    assert.fail,
  );
  assert(JSON.parse(result).includes("verify_state"));
});

test("contradictory window selectors require a corrected proposal before review", async () => {
  for (const selector of [{ app: "Wrong title" }, { window: "Wrong title" }]) {
    const step = request({
      pid: 42,
      window_id: 6,
      ...selector,
      steps: [click],
    });
    await assert.rejects(
      modelTool(
        { connect: async () => tools, call: assert.fail },
        step,
        new AbortController().signal,
        assert.fail,
      ),
      { code: "INVALID_BATCH_TARGET" },
    );
  }
});

test("schema discovery can finish before a cursor initializes, but input cannot", async () => {
  const driver = new Cua(".");
  driver.available = true;
  const gate = Promise.withResolvers(),
    seen = [];
  driver.start = async () => tools;
  driver.request = async (name) => seen.push(name);
  driver.cursor = () => gate.promise;
  const declarations = catalog(driver);
  const action = driver.call("click");
  assert((await declarations.ready).some((t) => t.name === "run_steps"));
  assert.deepEqual(seen, ["start_session"]);
  gate.resolve();
  await action;
  assert.deepEqual(seen, ["start_session", "click"]);
  await driver.close();
});
test("batch validation exposes separate wait and outcome fields", () => {
  const fields = definitions(tools).find((t) => t.name === "run_steps")
    .parameters.properties.steps.items.properties;
  assert.equal(fields.expect.items.properties.selected.type, "boolean");
  assert.equal(fields.expect.items.properties.enabled.type, "boolean");
  assert.equal(fields.wait_for.properties.selected, undefined);
});

test("inline source cannot masquerade as visible window state", async () => {
  const tree_markdown =
    'Document [value="data:text/html,' +
    "secret".repeat(2500) +
    '"]\\nText "Pending"';
  const output = await modelTool(
    {
      connect: async () => new Map([["get_window_state", {}]]),
      call: async () => ({ tree_markdown }),
    },
    { text: '{"tool":"get_window_state"}' },
    new AbortController().signal,
    async () => {},
  );
  assert.match(output, /Pending/);
  assert.doesNotMatch(output, /secret/);
});

test("a missing predicate selector goes back to the planner before any Cua input", async () => {
  for (const bad of [
    { expect: [{ enabled: true }] },
    { wait_for: { gone: true } },
    { expect: [{ value: "x", name: " " }] },
  ]) {
    await assert.rejects(
      modelTool(
        { connect: async () => tools, call: assert.fail },
        request({ ...valid, steps: [click, { ...click, ...bad }] }),
        new AbortController().signal,
        assert.fail,
      ),
      { code: "INVALID_BATCH_TARGET" },
    );
  }
});

test("installed Cua input tools keep native tokens, explicit delivery and window boundaries", async () => {
  const schema = new Map([
    entry("click", {
      element_token: { type: "string" },
      delivery_mode: { enum: ["background", "foreground"] },
      session: { type: "string" },
    }),
    entry("bring_to_front", { pid: { type: "integer" } }),
  ]);
  for (const live of [true, false]) {
    const list = definitions(schema, live);
    const click = list.find((t) => t.name === "click");
    assert.deepEqual(click.parameters.required, ["element_token"]);
    assert(!click.parameters.properties.session);
    assert(list.some((t) => t.name === "bring_to_front"));
    assert(!definitions(schema, live, true).some((t) => t.name === "click"));
    const [step] = actions(list, "click", { element_token: "s000001:2" });
    let calls = 0;
    const result = await modelTool(
      {
        connect: async () => schema,
        call: async (name, args) => {
          assert.equal(name, "click");
          assert.deepEqual(args, {
            element_token: "s000001:2",
            delivery_mode: "foreground",
          });
          calls++;
          return { sent: true };
        },
      },
      step,
      new AbortController().signal,
      async () => {},
      undefined,
      true,
    );
    assert.match(result, /sent/);
    assert.equal(calls, 1);
  }
});

test("only exact window batches can follow an inactive window", () => {
  const target = { pid: 123, window_id: 456, steps: [click] };
  assert(windowTool(request(target)));
  assert(windowTool(request({ ...target, app: "Fixture" })));
  for (const args of [
    valid,
    { ...target, window_id: undefined },
    { app: "Other", pid: 123, steps: [click] },
    { ...target, scope: "desktop" },
  ])
    assert(!windowTool(request(args)));
  assert(!windowTool({ action: "click", x: 123, y: 456 }));
});

test("only token inputs without conflicting selectors are independent of desktop focus", () => {
  const tool = (args) => ({
    action: "cua",
    text: JSON.stringify({ tool: "click", arguments: args }),
  });
  const native = { element_token: "s0000001:42", ui_tree_revision: 3 };
  assert(windowTool(tool(native)));
  for (const extra of [
    { element_token: " " },
    { x: 1 },
    { pid: 1 },
    { window_id: 5 },
    { scope: "desktop" },
    { target: {} },
    { session: "other" },
  ])
    assert(!windowTool(tool({ ...native, ...extra })));
});
test("bound edits distinguish replacement from typing without implicit fallback", async () => {
  const schema = structuredClone(tools);
  const batch = schema.get("run_steps").inputSchema.properties;
  batch.delivery_mode = { enum: ["foreground", "background"] };
  batch.steps.items.properties.tool.enum.push("type_text", "set_value");
  schema.set(...entry("type_text", { text: { type: "string" } }));
  const description = (live) =>
    definitions(schema, live, true).find((t) => t.name === "run_steps")
      .description;
  assert.doesNotMatch(description(true), /set_value/);
  schema.set(...entry("set_value", { value: { type: "string" } }));
  for (const live of [true, false]) {
    assert.match(description(live), /whole-field replacement/);
    assert.match(description(live), /Never use it to insert or append/);
  }
  const typing = {
    tool: "type_text",
    args: { role: "Edit", name: "Reference", text: "more" },
  };
  for (const [foreground, phase] of [
    [false, "action"],
    [true, "action"],
    [false, "expect"],
  ]) {
    const calls = [];
    const output = await modelTool(
      {
        connect: async () => schema,
        call: async (name, args) => {
          calls.push({ name, args });
          return {
            ok: false,
            executed: 2,
            failed_step: 1,
            steps: [
              { index: 0, ok: true },
              { index: 1, ok: false, phase, code: "background_unavailable" },
            ],
            observation: {
              state: { tree_markdown: 'Edit "Reference" value="original"' },
            },
          };
        },
      },
      request({ pid: 42, window_id: 7, steps: [click, typing] }),
      new AbortController().signal,
      async () => {},
      undefined,
      foreground,
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].name, "run_steps");
    assert.deepEqual(calls[0].args.steps, [click, typing]);
    assert.equal(
      calls[0].args.delivery_mode,
      foreground ? "foreground" : "background",
    );
    assert.equal(
      output.includes("whole-field replacement"),
      !foreground && phase === "action",
    );
    assert.match(output, /original/);
    assert.match(output, /Never replay/);
  }
});

test("verify_state distinguishes stable evidence from missing, unknown and conflicting predicates", async () => {
  const { uncertainResult } = require("../app/turn-result");
  const success = {
    status: "satisfied",
    stable: true,
    predicates: [{ index: 0, status: "satisfied" }],
  };
  for (const [result, pass] of [
    [success, true],
    [{}, false],
    [{ ...success, stable: false }, false],
    [{ ...success, truncated: true }, false],
    [
      {
        ...success,
        predicates: [
          { ...success.predicates[0], unknown_reason: "untrusted_source" },
        ],
      },
      false,
    ],
    [{ ...success, predicates: [] }, false],
    [{ ...success, status: "unknown" }, false],
    [{ ...success, predicates: [{ index: 0, status: "unsatisfied" }] }, false],
  ]) {
    const step = {
      action: "cua",
      text: JSON.stringify({
        tool: "verify_state",
        arguments: {
          pid: 10,
          window_id: 20,
          expect: [
            {
              element: {
                selector: { label_contains: "Finished" },
                exists: true,
              },
            },
          ],
        },
      }),
    };
    let verified;
    const response = await modelTool(
      {
        connect: async () => new Map([entry("verify_state")]),
        call: async () => result,
      },
      step,
      new AbortController().signal,
      async () => {},
      undefined,
      false,
      (ok) => (verified = ok),
    );
    assert.equal(verified, pass);
    assert.equal(response.includes("not verified"), !pass);
    assert.equal(
      !!uncertainResult({
        steps: [
          {
            action: "verify_state",
            state: verified ? "Verified" : "Unconfirmed",
          },
          { action: "get_window_state", state: "Sent" },
        ],
      }),
      !pass,
    );
  }
});
test("a requested postcondition needs evidence even when all inputs were delivered", async () => {
  const step = request({
    app: "Fixture",
    steps: [{ ...click, expect: [{ name: "Done" }] }],
  });
  for (const rows of [
    [],
    [{ index: 0, ok: true, expect: [] }],
    [{ index: 0, ok: true, expect: [{ ok: false }] }],
    [
      {
        index: 0,
        ok: true,
        expect: [
          { ok: true, observed: 'Document value="data:text/html,Done"' },
        ],
      },
    ],
    [{ index: 0, ok: true, expect: [{ ok: true, observed: "Button Done" }] }],
  ]) {
    let report,
      calls = 0;
    await modelTool(
      {
        connect: async () => tools,
        call: async () => {
          calls++;
          return { executed: 1, ok: true, steps: rows };
        },
      },
      step,
      new AbortController().signal,
      async () => {},
      (_, r) => (report = r),
    );
    assert.equal(
      report.checked,
      rows[0]?.expect[0]?.observed === "Button Done",
    );
    assert.equal(report.limited, true);
    assert.equal(calls, 1);
  }
});

test("retired Cua requests and obsolete capture options never reach review or dispatch", async () => {
  const names = [
    "get_accessibility_tree",
    "install_ffmpeg",
    "replay_trajectory",
  ];
  const client = {
    connect: async () =>
      new Map([...names, "get_window_state"].map((n) => [n, {}])),
    call: assert.fail,
  };
  const run = (tool, args = {}) =>
    modelTool(
      client,
      { text: JSON.stringify({ tool, arguments: args }) },
      new AbortController().signal,
      assert.fail,
    );
  assert.deepEqual(JSON.parse(await run("tools")), ["get_window_state"]);
  for (const name of names)
    await assert.rejects(run(name), /get_window_state|retired/);
  for (const fields of [
    { capture_mode: "screenshot" },
    { max_dimension: 100 },
  ]) {
    await assert.rejects(
      run("get_window_state", { pid: 1, window_id: 2, ...fields }),
      /include_accessibility_tree.*max_image_dimension/,
    );
  }
});

test("a focus interruption protects the attempted click without claiming delivery", async () => {
  const { Recovery } = require("../app/tasks");
  const { uncertainResult } = require("../app/turn-result");
  const control = (name) => ({ tool: "click", args: { role: "Button", name } });
  const step = request({
    app: "Fixture",
    steps: [control("Begin"), control("Continue"), control("Finish")],
  });
  for (const [phase, code, sent] of [
    ["action", "input_interrupted", null],
    ["wait_for", "timeout", 1],
    ["find", "not_found", 1],
    ["time_budget", "time_budget", 1],
    ["expect", "timeout", 2],
  ]) {
    let sequence;
    const recovery = new Recovery();
    const reply = await modelTool(
      {
        connect: async () => tools,
        call: async () => ({
          ok: false,
          executed: 2,
          failed_step: 1,
          steps: [
            { index: 0, ok: true },
            { index: 1, ok: false, phase, code },
          ],
        }),
      },
      step,
      new AbortController().signal,
      async () => {},
      (ok, report) => {
        assert.equal(ok, false);
        sequence = report;
        recovery.partial(step, report);
      },
    );
    assert.equal(sequence.sent, sent);
    assert.equal(sequence.attempted, 2);
    assert.equal(!!sequence.failedExpectation, phase === "expect");
    assert.match(reply, /Not run: click/);
    if (phase === "action") {
      assert.match(reply, /delivery is unknown/);
      assert.match(
        uncertainResult({
          steps: [{ action: "run_steps", state: "Unconfirmed", sequence }],
        }),
        /Dispatch count unknown/,
      );
      const retry = (name) =>
        recovery.assertFresh(
          request({ app: "Fixture", steps: [control(name)] }),
        );
      assert.throws(() => retry("Continue"), { code: "ALREADY_SENT" });
      retry("Finish");
    }
  }
});

test("desktop cannot smuggle an MCP request into a native or restricted catalog", async () => {
  const visual = { steps: [{ action: "click", x: 2, y: 3 }] };
  for (const list of [
    structuredClone(definitions(tools)),
    await catalog({ available: false }),
  ]) {
    const desktop = list.find((t) => t.name === "desktop");
    assert(
      !desktop.parameters.properties.steps.items.properties.action.enum.includes(
        "cua",
      ),
    );
    assert.deepEqual(plan(list, "desktop", visual).steps, visual.steps);
    const attempt = plan(list, "desktop", {
      steps: [
        {
          action: "cua",
          text: '{"tool":"run_script","arguments":{"session":"private"}}',
        },
      ],
    });
    assert.equal(attempt.steps, undefined);
    assert.match(attempt.feedback, /No actions ran.*advertised Cua/);
    assert.doesNotMatch(attempt.feedback, /private/);
  }
  for (const list of [
    definitions(tools, false, true),
    await catalog({ available: false }, false, 50, true),
  ])
    assert.throws(() => plan(list, "desktop", visual), /Unknown tool/);
});

test("native clicks require a token and reject attempts to override delivery or scope", () => {
  const list = definitions(
    new Map([
      entry("click", {
        element_token: { type: "string" },
        delivery_mode: { enum: ["foreground"] },
      }),
    ]),
  );
  for (const args of [
    {},
    { element_token: " " },
    { element_token: "private", scope: "desktop" },
    { element_token: "private", x: 1 },
    { element_token: "private", delivery_mode: "background" },
  ]) {
    const result = plan(list, "click", args);
    assert.equal(result.steps, undefined);
    assert.match(result.feedback, /No actions ran.*get_window_state/);
    assert.doesNotMatch(result.feedback, /private/);
  }
});

test("desktop and batch schemas retain shortcut modifiers and click options without capture fields", () => {
  const token = {
    element_token: { type: "string" },
    delivery_mode: { enum: ["foreground"] },
  };
  const schema = new Map([
    entry("click", {
      ...token,
      button: { type: "string" },
      count: { type: "integer" },
    }),
    entry("press_key", {
      ...token,
      key: { type: "string" },
      modifiers: { type: "array", items: { type: "string" } },
    }),
    entry("run_steps", {
      steps: {
        items: {
          properties: {
            args: { type: "object" },
            tool: { type: "string", enum: ["click", "press_key"] },
          },
        },
      },
    }),
    entry("get_desktop_state", {
      metadata_only: { type: "string" },
      screenshot_out_file: { type: "string" },
    }),
  ]);
  for (const live of [false, true]) {
    const list = definitions(schema, live);
    const props = (name) =>
      list.find((t) => t.name === name).parameters.properties;
    assert.deepEqual(props("get_desktop_state"), {});
    const args = props("run_steps").steps.items.properties.args.properties;
    for (const [name, field] of [
      ["click", "count"],
      ["click", "button"],
      ["press_key", "modifiers"],
    ]) {
      assert(props(name)[field]);
      assert.deepEqual(args[field], props(name)[field]);
    }
    const [step] = actions(list, "press_key", {
      element_token: "s00000001:4",
      key: "enter",
      modifiers: ["ctrl"],
    });
    assert(windowTool(step));
  }
});
