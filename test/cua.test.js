const test = require("node:test");
const assert = require("node:assert/strict");
const { nativeStep, makeInput, modelTool } = require("../app/cua-actions");
const { validate } = require("../app/commands");
const { appArgs, appsFrom, embeddedEntry } = require("../app/cua");
const path = require("node:path");
const { fileURLToPath } = require("node:url");
const ReplyAudio = require("../app/speaker");
const { google, router } = require("../app/gemini-wire");
const Live = require("../app/realtime");
const { EventEmitter } = require("node:events");
test("the packaged embedded SDK imports from physically unpacked dependencies", () => {
  const resources = path.resolve("Resources with spaces");
  assert.equal(
    embeddedEntry(path.resolve("opendive")),
    "@trycua/cua-driver/embedded",
  );
  assert.equal(
    fileURLToPath(embeddedEntry(path.join(resources, "app.asar"))),
    path.join(
      resources,
      "app.asar.unpacked",
      "node_modules",
      "@trycua",
      "cua-driver",
      "dist",
      "embedded.js",
    ),
  );
  const { mac } = require("../package.json").build;
  assert.ok(mac.asarUnpack.includes("node_modules/@trycua/**"));
  assert.ok(mac.asarUnpack.includes("node_modules/@ubjs/**"));
});
test("launch resolution uses only a driver-supplied native target across systems", () => {
  for (const key of [
    "path",
    "launch_path",
    "bundle_id",
    "desktop_id",
    "aumid",
  ]) {
    const item = { name: "My app", [key]: "osIdentifier" };
    assert.deepEqual(appArgs(item, { [key]: {}, name: {} }), {
      [key]: "osIdentifier",
    });
    assert.deepEqual(appsFrom({ apps: [item, { name: "not launchable" }] }), [
      item,
    ]);
  }
  for (const text of [
    "cmd.exe",
    "/bin/sh",
    "hello && start",
    "https://example.org",
    "a\nb",
  ])
    assert.throws(() => validate([{ action: "launch", text }]));
});
test("desktop coordinates map to physical pixels and always stay inside the display", () => {
  for (const size of [
    { width: 3840, height: 1080 },
    { width: 2560, height: 1600 },
    { width: 1920, height: 1080 },
  ]) {
    for (const a of ["click", "right_click", "double_click", "move"]) {
      const [tool, args] = makeInput(
        { action: a },
        { x: 0.999999, y: 0.5 },
        size,
      );
      assert.equal(tool, "click");
      assert.deepEqual(args, {
        scope:
          a === "move" && process.platform === "win32" ? "window" : "desktop",
        x: size.width - 1,
        y: size.height / 2,
        ...(a === "move" && { button: "none" }),
        ...(a === "double_click" && { count: 2 }),
        ...(a === "right_click" && { button: "right" }),
      });
    }
  }
  assert.throws(() =>
    makeInput(
      { action: "click" },
      { x: -0.01, y: 0.1 },
      { width: 1080, height: 720 },
    ),
  );
});
test("Windows points using the Cua overlay only, with no physical pointer fallback", async () => {
  const calls = [];
  const cua = {
    connect: async () => new Map(),
    cursor: async () => {},
    call: async (n, args) => {
      if (n === "get_desktop_state") {
        assert.deepEqual(args, { metadata_only: "display" });
        return { width: 1920, height: 1080 };
      }
      calls.push([n, args]);
      throw Error("overlay unavailable");
    },
  };
  assert.deepEqual(
    makeInput(
      { action: "move" },
      { x: 0.25, y: 0.5 },
      { width: 1920, height: 1080 },
      "win32",
    ),
    ["click", { scope: "window", x: 480, y: 540, button: "none" }],
  );
  await assert.rejects(
    nativeStep(
      cua,
      { action: "move", x: 250, y: 500 },
      null,
      { width: 1920, height: 1080 },
      new AbortController().signal,
      async () => {},
    ),
    /overlay unavailable/,
  );
  assert.equal(calls.length, 1);
});
test("shortcut translation and Unicode are handed to Cua without shell expansion", () => {
  for (const platform of ["darwin", "linux", "win32"]) {
    const [tool, args] = makeInput(
      { action: "press", text: "primary+shift+v" },
      null,
      null,
      platform,
    );
    assert.equal(tool, "press_key");
    assert.deepEqual(args, {
      scope: "desktop",
      modifiers: [platform === "darwin" ? "cmd" : "ctrl", "shift"],
      key: "v",
    });
  }
  assert.equal(
    makeInput({ action: "type", text: "été 你好 🌊" })[1].text,
    "été 你好 🌊",
  );
  assert.equal(makeInput({ action: "press", text: "end" })[0], "press_key");
});
test("cancellation during driver warm-up prevents input and refusals never retry", async () => {
  const events = [];
  const driver = {
    connect: async () => {},
    cursor: async () => {},
    call: async (name) => {
      events.push(name);
      throw Error("refused");
    },
  };
  const run = (fn) =>
    nativeStep(
      driver,
      { action: "type", text: "hello" },
      null,
      null,
      undefined,
      fn,
    );
  await assert.rejects(
    run(() => {
      throw Error("cancelled");
    }),
    /cancelled/,
  );
  assert.equal(events.length, 0);
  await assert.rejects(
    run(() => {}),
    /refused/,
  );
  assert.deepEqual(events, ["type_text"]);
});
test("native model tools require review and administrative tools stay manual", async () => {
  const calls = [];
  const tools = new Map([
    ["list_windows", {}],
    ["run_script", {}],
    ["launch_app", {}],
  ]);
  const c = { connect: async () => tools, call: async (n) => calls.push(n) };
  const run = (tool, review = assert.fail) =>
    modelTool(
      c,
      { text: JSON.stringify({ tool }) },
      new AbortController().signal,
      review,
    );
  assert(!JSON.parse(await run("tools")).includes("run_script"));
  await assert.rejects(run("run_script"), /Apps & tools/);
  await assert.rejects(
    run("list_windows", () => {
      throw Error("cancelled");
    }),
    /cancelled/,
  );
  assert.equal(calls.length, 0);
  await run("list_windows", () => {});
  assert.deepEqual(calls, ["list_windows"]);
});
test("Live wires extract 24 kHz voice separately from the transcript and ignore images", () => {
  const data = "AAACAA==";
  const g = google("", "").read({
    serverContent: {
      outputTranscription: { text: "Hello" },
      modelTurn: {
        parts: [
          { inlineData: { mimeType: "audio/pcm;rate=24000", data } },
          { inlineData: { mimeType: "image/jpeg", data: "bad" } },
        ],
      },
    },
  });
  assert.deepEqual(g.pcm, [data]);
  assert.equal(g.delta, "Hello");
  assert.deepEqual(
    router("", "").read({ type: "response.output_audio.delta", delta: data })
      .pcm,
    [data],
  );
});
test("PCM chunks are contiguous and Stop immediately disconnects every node", () => {
  const starts = [],
    nodes = [];
  const ctx = {
    currentTime: 1,
    createBuffer(ch, n, hz) {
      assert.equal(hz, 24000);
      assert.equal(ch, 1);
      return { duration: n / hz, getChannelData: () => new Float32Array(n) };
    },
    createBufferSource() {
      let s = {
        connect() {},
        start(t) {
          starts.push(t);
        },
        stop() {
          s.stopped = true;
        },
        disconnect() {},
      };
      nodes.push(s);
      return s;
    },
  };
  const audio = new ReplyAudio(() => ctx);
  audio.play(Buffer.alloc(4800).toString("base64"));
  audio.play(Buffer.alloc(4800).toString("base64"));
  assert.equal(starts[1], starts[0] + 0.1);
  audio.stop();
  assert(nodes.every((n) => n.stopped));
  assert.equal(audio.nodes.size, 0);
});
test("voice settings are provider-specific and the Gemini default stays implicit", () => {
  const { replyVoice } = require("../app/providers");
  assert.equal(replyVoice({ apiVoice: "Kore" }, "api"), "marin");
  assert.equal(replyVoice({ geminiVoice: "Kore" }, "gemini"), "Kore");
  assert.equal(replyVoice({ geminiVoice: "Kore" }, "routerlive"), undefined);
  assert.equal(
    google("", "").setup().setup.generationConfig.speechConfig,
    undefined,
  );
  assert.equal(
    google("", "", "", "Kore").setup().setup.generationConfig.speechConfig
      .voiceConfig.prebuiltVoiceConfig.voiceName,
    "Kore",
  );
});
test("OpenAI Realtime uses voice only on request and ignores stale audio", async () => {
  class Socket extends EventEmitter {
    send(m) {
      this.sent = JSON.parse(m);
    }
  }
  const audio = [];
  const client = new Live(
    "test",
    { speaker: (d) => audio.push(d), replyVoice: "cedar", status: () => {} },
    Socket,
  );
  client.ws.emit("open");
  assert.deepEqual(client.ws.sent.session.output_modalities, ["audio"]);
  assert.equal(client.ws.sent.session.audio.output.voice, "cedar");
  client.id = "current";
  client.pending = true;
  for (const response_id of ["old", "current"])
    client.ws.emit(
      "message",
      JSON.stringify({
        type: "response.output_audio.delta",
        response_id,
        delta: "AAACAA==",
      }),
    );
  assert.deepEqual(audio, ["AAACAA=="]);
});

test("Windows click errors distinguish preflight from dispatch without retrying or leaking handles", async () => {
  const { Cua } = require("../app/cua");
  const post =
    "foreground_unavailable: exact target HWND 0x40162 or a verified same-process post-action window was not foreground after the click (actual foreground HWND 0xe0d26)";
  for (const text of [
    post,
    "foreground_unavailable: Windows did not activate exact target HWND 0x1234 (actual foreground HWND 0x5678); no mouse input was sent",
    "foreground_unavailable: exact target HWND 0x1234 disappeared before mouse input could be sent",
    "foreground_unavailable: other 0x1234",
  ]) {
    const c = new Cua(".");
    let calls = 0;
    c.tools = new Map(
      ["click", "get_desktop_state"].map((name) => [name, { inputSchema: {} }]),
    );
    c.connect = c.cursor = async () => {};
    const bounds = { width: 3840, height: 1080 };
    c.client = {
      callTool: async ({ name }) => {
        if (name === "get_desktop_state") return { structuredContent: bounds };
        calls++;
        return { isError: true, content: [{ type: "text", text }] };
      },
    };
    const run = () =>
      nativeStep(
        c,
        { action: "click", x: 500, y: 500 },
        null,
        bounds,
        new AbortController().signal,
        async () => {},
      );
    if (text === post)
      assert.deepEqual(await run(), {
        focusChanged: true,
        effect: "unverifiable",
      });
    else
      await assert.rejects(
        run(),
        (e) =>
          !e.message.includes("0x") &&
          (text.includes("other")
            ? /could not confirm focus/
            : /No click was sent/
          ).test(e.message),
      );
    assert.equal(calls, 1);
  }
});

test("Cua binds a verified center button to a local window snapshot and never falls back after input", async () => {
  const nativeWindow = { pid: 123, window_id: 456 };
  const item = {
    role: "button",
    x: 500,
    y: 500,
    nativeWindow,
    target: {
      control: { x: 400, y: 380, width: 200, height: 40, name: "Test" },
    },
  };
  const button = {
    label: "Test",
    role: "Button",
    frame: { x: 400, y: 380, w: 200, h: 40 },
    enabled: true,
    actions: ["invoke"],
    element_token: "s00000001:1",
  };
  const bounds = { width: 1000, height: 800 };
  for (const scenario of [
    "exact",
    "foreground",
    "unavailable",
    "stale",
    "moved",
    "ambiguous",
    "disabled",
    "cancel",
    "off-center",
    "right_click",
  ]) {
    const calls = [];
    const c = {
      connect: async () => {},
      cursor: async () => {},
      call: async (name, args) => {
        calls.push([name, args]);
        if (name === "get_desktop_state") return bounds;
        if (name === "get_window_state") {
          assert.equal(args.include_screenshot, false);
          assert.equal(args.window_id, nativeWindow.window_id);
          return {
            ...nativeWindow,
            pid: scenario === "stale" ? 124 : 123,
            ui_tree_revision: 777,
            elements:
              scenario === "ambiguous"
                ? [button, button]
                : scenario === "moved"
                  ? [{ ...button, frame: { ...button.frame, x: 10 } }]
                  : [{ ...button, enabled: scenario !== "disabled" }],
          };
        }
        if (scenario === "unavailable") throw Error("background_unavailable");
      },
    };
    const run = () =>
      nativeStep(
        c,
        {
          action: scenario === "right_click" ? scenario : "click",
          x: scenario === "off-center" ? 525 : 500,
          y: 500,
        },
        null,
        bounds,
        new AbortController().signal,
        async () => {
          if (scenario === "cancel") throw Error("cancelled");
        },
        item,
        scenario === "foreground",
      );
    if (["stale", "disabled", "cancel", "unavailable"].includes(scenario))
      await assert.rejects(run(), /changed|cancelled|background_unavailable/);
    else await run();
    const clicks = calls.filter(([n]) => n.includes("click"));
    if (["stale", "disabled", "cancel"].includes(scenario)) {
      assert.equal(clicks.length, 0);
      continue;
    }
    assert.equal(clicks.length, 1);
    if (["exact", "foreground", "unavailable"].includes(scenario))
      assert.deepEqual(clicks[0][1], {
        element_token: button.element_token,
        ui_tree_revision: 777,
        delivery_mode: scenario === "foreground" ? "foreground" : "background",
      });
    else assert.equal(clicks[0][1].scope, "desktop");
  }
});

test("a mismatched desktop aspect ratio blocks pointer input", async () => {
  const driver = {
    connect: async () => {},
    cursor: async () => {},
    call: async (name) => {
      assert.equal(name, "get_desktop_state");
      return { width: 1920, height: 1080 };
    },
  };
  await assert.rejects(
    nativeStep(
      driver,
      { action: "click", x: 500, y: 500 },
      null,
      { width: 3840, height: 1080 },
      null,
      assert.fail,
    ),
    /display changed/,
  );
});

test("native drag works in either direction and validates both endpoints before dispatch", async () => {
  const step = { action: "drag", x: 900, y: 25, toX: 0, toY: 1000 };
  assert.deepEqual(validate([step]), [step]);
  const props = Object.fromEntries(
    ["scope", "from_x", "from_y", "to_x", "to_y"].map((k) => [k, {}]),
  );
  const calls = [];
  const cua = {
    connect: async () =>
      new Map([["drag", { inputSchema: { properties: props } }]]),
    cursor: async () => {},
    call: async (name, args) => {
      if (name === "get_desktop_state") return { width: 3840, height: 2160 };
      calls.push([name, args]);
    },
  };
  const send = () =>
    nativeStep(
      cua,
      step,
      null,
      { width: 1920, height: 1080 },
      new AbortController().signal,
      async () => calls.push("checked"),
    );
  await send();
  assert.deepEqual(calls, [
    "checked",
    [
      "drag",
      { scope: "desktop", from_x: 3456, from_y: 54, to_x: 0, to_y: 2159 },
    ],
  ]);
  delete props.scope;
  await assert.rejects(send, /unavailable/);
  assert.equal(calls.length, 2);
  for (const wrong of [
    { toX: NaN },
    { y: null },
    { toY: 1001 },
    { x: -1 },
    { toX: 900, toY: 25 },
    { toX: "15" },
  ])
    assert.throws(() => validate([{ ...step, ...wrong }]));
  const { Recovery } = require("../app/tasks");
  const r = new Recovery();
  r.protect([step]);
  assert.throws(() => r.assertFresh({ ...step, toX: 40 }), /already sent/);
});

test("only definite MCP failures before input are recoverable and do not echo private details", async () => {
  const { Cua } = require("../app/cua");
  const c = new Cua(".");
  c.tools = new Map(
    ["get_window_state", "run_steps"].map((name) => [
      name,
      { inputSchema: {} },
    ]),
  );
  let text = "private data";
  c.client = {
    callTool: async () => ({
      isError: true,
      content: [{ type: "text", text }],
    }),
  };
  const safe = (e) =>
    e.code === "MCP_NO_INPUT" && !e.message.includes("private data");
  await assert.rejects(c.request("get_window_state"), safe);
  await assert.rejects(c.request("run_steps"), (e) => !safe(e));
  text = "run_steps rejected before running anything: private data";
  await assert.rejects(c.request("run_steps"), safe);
  c.client.callTool = async () => {
    throw Error("transport closed");
  };
  await assert.rejects(c.request("get_window_state"), /transport closed/);
});

test("an interrupted sequence can end only its own direct driver session", async (t) => {
  const { Cua } = require("../app/cua");
  const {
    StdioClientTransport,
  } = require("@modelcontextprotocol/sdk/client/stdio.js");
  const killed = [];
  t.mock.method(process, "kill", (pid) => killed.push(pid));
  for (const kind of ["replacement", "embedded", "closed", "read", "direct"]) {
    const driver = new Cua(".");
    const abort = new AbortController();
    const tool = kind === "read" ? "get_window_state" : "run_steps";
    driver.tools = new Map([[tool, { inputSchema: {} }]]);
    const transport = Object.create(StdioClientTransport.prototype, {
      pid: { value: kind === "closed" ? null : 3210 },
    });
    if (kind === "embedded") driver.host = {};
    const replacement = {};
    const client = (driver.client = {
      transport,
      async callTool() {
        if (kind === "replacement") driver.client = replacement;
        abort.abort();
        throw abort.signal.reason;
      },
    });
    let closed;
    driver.close = () => {
      closed = driver.client;
    };
    await assert.rejects(driver.request(tool, {}, abort.signal), {
      name: "AbortError",
    });
    assert.equal(closed, kind === "replacement" ? undefined : client);
    assert.deepEqual(killed, kind === "direct" ? [3210] : []);
  }
});

test("Windows keyboard delivery always uses the observed window and never retries globally", async () => {
  const target = { pid: 12, window_id: 34 };
  for (const [action, text, tool] of [
    ["press", "primary+l", "press_key"],
    ["press", "enter", "press_key"],
    ["type", "hello", "type_text"],
  ]) {
    const calls = [];
    const cua = {
      async connect() {
        return new Map([
          [
            tool,
            {
              inputSchema: {
                properties: {
                  target: {},
                  delivery_mode: { enum: ["foreground"] },
                },
              },
            },
          ],
        ]);
      },
      async cursor() {},
      async call(name, args) {
        calls.push(name);
        assert.equal(args.scope, undefined);
        if (text === "primary+l") {
          assert.deepEqual(args.modifiers, [
            process.platform === "darwin" ? "cmd" : "ctrl",
          ]);
          assert.equal(args.key, "l");
        }
        assert.deepEqual(args.target, { kind: "window", ...target });
        assert.equal(args.delivery_mode, "foreground");
        throw Error("refused");
      },
    };
    await assert.rejects(
      nativeStep(
        cua,
        { action, text },
        null,
        null,
        null,
        async () => {},
        null,
        true,
        target,
      ),
      /refused/,
    );
    assert.deepEqual(calls, [tool]);
  }
});

test("desktop cursor uses one session update while scoped browser sessions keep their own API", async () => {
  const { Cua } = require("../app/cua");
  let showCursor = true;
  const desktop = new Cua(".", "", () => ({
    showCursor,
    slow: true,
    cuaTheme: "default",
  }));
  const browser = desktop.browserSession("existing");
  const calls = [];
  desktop.request = browser.request = async (name, args) =>
    calls.push([name, args]);
  await desktop.cursor();
  await desktop.cursor();
  assert.equal(calls.length, 1);
  const [[name, options]] = calls;
  assert.equal(name, "set_agent_cursor");
  assert.equal(options.session, "OpenDive");
  assert.equal(options.enabled, true);
  assert.deepEqual(options.theme, { theme_id: "cua.default" });
  assert.equal(options.motion.glide_duration_ms, 540);
  assert.equal(options.motion.timing, "fixed");
  await browser.cursor();
  assert.deepEqual(
    calls.slice(1).map(([name]) => name),
    [
      "set_agent_cursor_enabled",
      "set_agent_cursor_theme",
      "set_agent_cursor_motion",
    ],
  );
  showCursor = false;
  await desktop.cursor();
  assert.deepEqual(calls.at(-1), [
    "set_agent_cursor",
    { session: "OpenDive", enabled: false },
  ]);
});

test("model display reads are metadata-only, even though the same driver tool can capture pixels", async () => {
  const tool = "get_desktop_state";
  const tools = new Map([
    [
      tool,
      {
        inputSchema: {
          properties: {
            metadata_only: { enum: ["display", "pointer"] },
            max_image_dimension: { type: "integer" },
          },
        },
      },
    ],
  ]);
  const driver = {
    connect: async () => tools,
    async call(name, args) {
      assert.equal(name, tool);
      assert.deepEqual(args, { metadata_only: "display" });
      return { width: 1200, height: 800 };
    },
  };
  const run = (args, review) =>
    modelTool(
      driver,
      { action: "cua", text: JSON.stringify({ tool, arguments: args }) },
      new AbortController().signal,
      review,
    );
  assert.match(await run({}, async () => {}), /1200/);
  for (const args of [
    { metadata_only: "pointer" },
    { max_image_dimension: 500 },
    { screenshot_out_file: "image.png" },
  ])
    await assert.rejects(run(args, assert.fail), /display|files/i);
});
