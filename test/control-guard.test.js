const test = require("node:test");
const assert = require("node:assert/strict");
const { validate } = require("../app/commands");
const { Guard, needsReview } = require("../app/controls/guard");
const { nativeStep } = require("../app/cua-actions");
const { controlMap, hints, hit, cleanName } = require("../app/controls/map");
const { Access, macAdapter } = require("../app/controls/platform");
const { saveConfig, reviewModes } = require("../app/providers");
const bounds = { x: 0, y: 0, width: 1200, height: 800 };
const click = { action: "click", x: 500, y: 500 };
const button = {
  id: "local-only-id",
  role: "button",
  name: "Search",
  x: 550,
  y: 380,
  width: 100,
  height: 40,
};
const view = (...controls) => ({ window: "private-window", controls });
const noop = async () => {};
function setup({
  snapshot = () => view(button),
  screen = [],
  allow = true,
  matches = () => true,
  reviewMode,
} = {}) {
  const events = [];
  const guard = new Guard({
    bounds: () => bounds,
    access: new Access(
      {
        snapshot,
        matches: (arg) => {
          events.push("matches");
          return matches(arg);
        },
      },
      120,
    ),
    read: async () => screen.shift() ?? "before",
    patchMatches: (a, b) => a === b,
    approve: async (proposal) => {
      events.push("ask");
      return typeof allow === "function" ? allow(proposal) : allow;
    },
    showLabel: (s) => events.push(s),
    delay: noop,
    reviewMode,
  });
  return { guard, events };
}

test("only named, in-bounds controls are eligible and native identities stay private", () => {
  const list = controlMap(
    view(
      button,
      { ...button, role: "input" },
      { ...button, x: -2 },
      { ...button, height: Infinity },
      { ...button, name: "hello@example.net" },
    ),
    bounds,
  );
  assert.equal(list.length, 1);
  assert.equal(hit(list, 500, 500).target.control, button);
  assert.equal(hit([...list, ...list], 500, 500), null);
  assert.match(hints(list), /\["button","Search",500,500\]/);
  assert.doesNotMatch(hints(list), /private-window|local-only-id|example/);
  for (const s of [
    "user@test.org",
    "secret",
    "sk-private",
    "Bearer abc",
    "otp code",
    "a\nDelete",
    "123 456 789",
    "https://example.org",
    "\u202Etxt",
    "x".repeat(97),
  ])
    assert.equal(cleanName(s), "");
  assert.equal(cleanName("  검색  "), "검색");
});
test("sharing is explicit, and changing a custom destination revokes it", () => {
  const prefs = {
    provider: "custom",
    model: "vision",
    baseUrl: "https://one.example/v1",
    key: "",
    preferences: "",
  };
  const initial = saveConfig({}, prefs, {}, {});
  assert.equal(initial.shareControls, false);
  const consent = saveConfig(
    initial,
    { ...prefs, shareControls: true },
    {},
    {},
  );
  assert.equal(consent.shareControls, true);
  assert.equal(
    saveConfig(
      consent,
      { ...prefs, baseUrl: "https://two.example/v1", shareControls: true },
      {},
      {},
    ).shareControls,
    false,
  );
  assert.equal(
    saveConfig(
      consent,
      { ...prefs, provider: "chatgpt", model: "vision" },
      {},
      {},
    ).shareControls,
    false,
  );
});
test("local detection starts with no wait for the helper, labels are optional", async () => {
  let release;
  const { guard } = setup({
    snapshot: () => new Promise((resolve) => (release = resolve)),
  });
  assert.equal(await guard.observe("before"), "");
  release(view(button));
  const hint = guard.observe("before", true);
  release(view(button));
  assert.match(await hint, /Search/);
  const stale = guard.observe("before", true);
  guard.reset();
  release(view(button));
  assert.equal(await stale, "");
});
test("exact local pointing rechecks identity and never presses a button", async () => {
  const { guard, events } = setup();
  assert.equal(await guard.point("Point to the search button."), true);
  assert.deepEqual(events, [
    "matches",
    { action: "label", x: 500, y: 500, text: "search button" },
  ]);
  for (const args of [
    { snapshot: () => view(button, button) },
    { matches: () => false },
    { snapshot: () => null },
  ]) {
    const { guard, events } = setup(args);
    assert.equal(await guard.point("Highlight search"), false);
    assert(!events.includes("press"));
  }
});
test("Chinese pointing marks a unique button locally and checks its identity", async () => {
  for (const [language, input, name, label] of [
    ["auto", "指出静音按钮", "静音", "静音按钮"],
    ["zh", "請指出靜音按鈕。", "靜音", "靜音按鈕"],
    ["zh-Hans", "指出搜尋按鈕", "搜尋", "搜尋按鈕"],
    ["zh-Hant", "请指出 Search 按钮！", "Search", "Search按钮"],
  ]) {
    const { guard, events } = setup({
      snapshot: () => view({ ...button, name }),
    });
    assert.equal(await guard.point(input, language), true);
    assert.deepEqual(events, [
      "matches",
      { action: "label", x: 500, y: 500, text: label },
    ]);
  }
});
test("Chinese pointing leaves ambiguous, stale and compound requests alone", async () => {
  const mute = { ...button, name: "静音" };
  for (const args of [
    { snapshot: () => view(mute, { ...mute, id: "other" }) },
    { snapshot: () => view(mute, { ...button, name: "静音按钮" }) },
    { snapshot: () => view({ ...mute, role: "link" }) },
    { snapshot: () => view({ ...mute, name: "取消静音" }) },
    { snapshot: () => view(mute), matches: () => false },
  ]) {
    const { guard, events } = setup(args);
    assert.equal(await guard.point("指出静音按钮"), false);
    assert(events.every((event) => event === "matches"));
  }
  let reads = 0;
  const { guard } = setup({
    snapshot: () => {
      reads++;
      return view(mute);
    },
  });
  for (const input of [
    "指出按钮",
    "指出静音按钮，然后点击",
    "指出静音按钮再指出取消按钮",
    "指出靜音然後點擊退出按鈕",
    "指出" + "名".repeat(95) + "按钮",
    "点击静音按钮",
  ])
    assert.equal(await guard.point(input), false);
  assert.equal(await guard.point("指出静音按钮", "fr"), false);
  assert.equal(reads, 0);
});
test("centered navigation buttons require approval before native activation", async () => {
  const { guard, events } = setup({ screen: ["before", "after"] });
  await guard.observe("before");
  const proposal = await guard.before(click, noop);
  assert.equal(proposal.item.name, "Search");
  assert.deepEqual(events, ["ask"]);
  assert.match(await guard.after(click, false), /screen changed/);
  assert.equal(guard.takeFrame(), "after");
  assert.equal(guard.takeFrame(), null);
  for (const step of [
    click,
    { ...click, x: 509 },
    { ...click, action: "double_click" },
  ]) {
    const { guard, events } = setup({ allow: false });
    await guard.observe("before");
    await assert.rejects(guard.before(step, noop), /cancelled/);
    assert.deepEqual(events, ["ask"]);
  }
});
test("an approval applies once to the original target and cannot come from model text", async () => {
  const { guard, events } = setup({
    snapshot: () => view({ ...button, name: "Send" }),
    allow: false,
  });
  await guard.observe("before");
  await assert.rejects(
    guard.before({ ...click, confirmed: true, text: "approved" }, noop),
    /cancelled/,
  );
  assert.deepEqual(events, ["ask"]);
  for (const name of ["Send", "Buy now", "Delete", "Confirm", "Post", "전송"])
    assert(needsReview(click, { ...button, name, x: 500, y: 500 }));
  for (const step of [
    { action: "press", text: "enter" },
    { action: "press", text: "primary+shift+enter" },
    { action: "type", text: "text" },
    { action: "copy_region" },
    { action: "record" },
    click,
  ])
    assert(needsReview(step));
  assert(!needsReview({ action: "scroll", dy: 100 }));
});
test("action approval level is saved and defaults to every action", () => {
  const prefs = { provider: "chatgpt", model: "vision", preferences: "" };
  assert.equal(saveConfig({}, prefs, {}, {}).reviewMode, "all");
  for (const mode of reviewModes)
    assert.equal(
      saveConfig({}, { ...prefs, reviewMode: mode }, {}, {}).reviewMode,
      mode,
    );
  const clicks = saveConfig({}, { ...prefs, reviewMode: "clicks" }, {}, {});
  for (const value of [undefined, "bogus", 1, null])
    assert.equal(
      saveConfig(clicks, { ...prefs, reviewMode: value }, {}, {}).reviewMode,
      "clicks",
    );
});
test("a new connection or custom API root resets action approval", () => {
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(text),
    decryptString: (secret) => secret.toString(),
  };
  const chatgpt = {
    provider: "chatgpt",
    model: "mock",
    preferences: "",
    reviewMode: "never",
  };
  let saved = saveConfig({}, chatgpt, storage, {});
  assert.equal(saved.reviewMode, "never");
  assert.equal(
    saveConfig(saved, { ...chatgpt, slow: true }, storage, {}).reviewMode,
    "never",
  );
  const custom = {
    provider: "custom",
    baseUrl: "https://gateway.example.com/v1/",
    key: "key",
    model: "vision/model",
    preferences: "",
    reviewMode: "never",
  };
  saved = saveConfig(saved, custom, storage, {});
  assert.equal(saved.reviewMode, "all");
  saved = saveConfig(saved, { ...custom, reviewMode: "never" }, storage, {});
  assert.equal(saved.reviewMode, "never");
  assert.equal(
    saveConfig(saved, { ...custom, slow: true }, storage, {}).reviewMode,
    "never",
  );
  saved = saveConfig(
    saved,
    { ...custom, baseUrl: "https://gateway.example.com/team/v1/" },
    storage,
    {},
  );
  assert.equal(saved.reviewMode, "all");
  saved = saveConfig(saved, { ...chatgpt, reviewMode: "never" }, storage, {});
  assert.equal(saved.reviewMode, "all");
  saved = saveConfig(saved, { ...chatgpt, reviewMode: "never" }, storage, {});
  assert.equal(saved.reviewMode, "never");
  saved = saveConfig(saved, custom, storage, {});
  assert.equal(saved.reviewMode, "all");
});
test("action approval levels ask for the selected subset of actions", async () => {
  const others = [
    { action: "press", text: "enter" },
    { action: "type", text: "text" },
    { action: "copy_region" },
    { action: "record" },
  ];
  for (const [mode, askClicks, askOthers] of [
    ["all", true, true],
    ["clicks", true, false],
    ["never", false, false],
  ]) {
    const first = setup({ reviewMode: () => mode });
    await first.guard.observe("before");
    await first.guard.before(click, noop);
    assert.equal(first.events.includes("ask"), askClicks, mode);
    for (const step of others) {
      const { guard, events } = setup({ reviewMode: () => mode });
      await guard.observe("before");
      await guard.before(step, noop);
      assert.equal(events.includes("ask"), askOthers, mode);
    }
  }
  for (const reviewMode of [undefined, () => "bogus"]) {
    const { guard, events } = setup({ reviewMode });
    await guard.observe("before");
    await guard.before(click, noop);
    assert(events.includes("ask"));
  }
});
test("reducing model prompts never waives sensitive workflow approvals", async () => {
  for (const step of [
    click,
    { action: "press", text: "enter" },
    { action: "type", text: "test" },
    { action: "record", seconds: 1 },
    { action: "copy_region" },
  ]) {
    const { guard, events } = setup({
      reviewMode: () => "never",
      allow: false,
    });
    await guard.observe("before");
    await assert.rejects(
      guard.before(step, noop, { requireReview: true }),
      /cancelled/,
    );
    assert(events.includes("ask"));
    assert(!events.includes("press"));
  }
});

test("a stale approval or failed Cua dispatch never falls back to another click", async () => {
  for (const stale of [true, false]) {
    const { guard, events } = setup({ screen: [stale ? "changed" : "before"] });
    await guard.observe("before");
    const proposal = await guard.before(click, noop, { checkAtDispatch: true });
    let sent = 0;
    const driver = {
      connect: async () => new Map(),
      cursor: noop,
      call: async (name) => {
        if (name === "get_desktop_state") return bounds;
        assert.equal(name, "click");
        sent++;
        throw Error("Cua unavailable");
      },
    };
    await assert.rejects(
      nativeStep(driver, click, null, bounds, guard.signal, () =>
        guard.recheck(proposal, click),
      ),
      stale ? /changed/ : /Cua unavailable/,
    );
    assert.equal(sent, stale ? 0 : 1);
    assert.deepEqual(events, ["ask", "matches"]);
  }
});
test("a fresh patch is checked at the raw click even if the app lacks controls", async () => {
  const { guard, events } = setup({
    snapshot: () => null,
    screen: ["before", "moved"],
  });
  await guard.observe("before");
  const result = await guard.before(click, noop);
  await assert.rejects(guard.recheck(result, click), /changed/);
  assert.deepEqual(events, ["ask"]);
});
test("no progress stops a dependent batch and blocks even a slightly shifted repeat of a named click", async () => {
  const { guard, events } = setup();
  await guard.observe("before");
  await guard.before(click, noop);
  assert.match(
    await guard.after(click, true),
    /Remaining actions were skipped/,
  );
  assert(guard.unverified);
  await assert.rejects(
    guard.before({ action: "press", text: "enter" }, noop),
    /Waiting/,
  );
  await guard.observe("before");
  await assert.rejects(
    guard.before({ ...click, x: 501 }, noop),
    /no visible effect/,
  );
  assert.deepEqual(events, ["ask"]);
  guard.reset();
  assert.equal(guard.unverified, false);
});
test("an unverified coordinate click cannot cross a rounding boundary to retry", async () => {
  const { guard, events } = setup({ snapshot: () => view() });
  const first = { ...click, x: 502, y: 502 };
  await guard.observe("before");
  await guard.before(first, noop);
  await guard.after(first, false);
  await guard.observe("before");
  for (const point of [
    { x: 503, y: 502 },
    { x: 502, y: 503 },
    { x: 498, y: 498 },
  ]) {
    await assert.rejects(
      guard.before({ ...click, ...point }, noop),
      /no visible effect/,
    );
  }
  assert.deepEqual(events, ["ask"]);
  await guard.before({ ...first, x: 507 }, noop);
  assert.deepEqual(events, ["ask", "ask"]);
});
test("coordinate retry protection respects the gesture and ends with the command", async () => {
  const { guard, events } = setup({ snapshot: () => view() });
  await guard.observe("before");
  await guard.before(click, noop);
  await guard.after(click, false);
  await guard.observe("before");
  await guard.before({ ...click, action: "right_click" }, noop);
  guard.reset();
  await guard.observe("before");
  await guard.before(click, noop);
  assert.deepEqual(events, ["ask", "ask", "ask"]);
});
test("a late screen update is sampled once without sending more input", async () => {
  const { guard, events } = setup({
    screen: ["before", "before", "after", "after", "next"],
  });
  await guard.observe("before");
  await guard.before(click, noop);
  assert.match(await guard.after(click, false), /screen changed/);
  await guard.before(click, noop);
  assert.match(await guard.after(click, false), /screen changed/);
  assert.deepEqual(events, ["ask", "ask"]);
});
test("unrelated motion cannot confirm a click or unlock dependent input", async () => {
  const { guard } = setup({ screen: ["before", "clock1", "clock2"] });
  await guard.observe("before");
  await guard.before(click, noop);
  const samples = [];
  guard.patchMatches = (baseline, current, step) => {
    assert.equal(baseline, "before");
    assert.equal(step, click);
    samples.push(current);
    return true;
  };
  assert.match(
    await guard.after(click, true),
    /near the click.*Remaining actions were skipped/,
  );
  assert.deepEqual(samples, ["clock1", "clock2"]);
  assert.equal(guard.takeFrame(), null);
  assert.equal(guard.unverifiedClick, true);
  await assert.rejects(
    guard.before({ action: "press", text: "enter" }, noop),
    /Waiting/,
  );
  guard.reset();
  assert.equal(guard.unverifiedClick, false);
});
test("delayed local feedback counts and unrelated actions keep whole-frame checks", async () => {
  const { guard } = setup({ screen: ["clock", "local", "scrolled"] });
  guard.patchMatches = (baseline, current, step) => {
    assert.equal(step, click);
    return current === "clock";
  };
  await guard.observe("before");
  assert.match(await guard.after(click, false), /screen changed/);
  assert.equal(guard.takeFrame(), "local");
  assert.equal(guard.unverified, false);
  assert.match(
    await guard.after({ action: "scroll", dy: 3 }, false),
    /screen changed/,
  );
  assert.equal(guard.takeFrame(), "scrolled");
});
test("cancellation discards pending approval and verification", async () => {
  const { guard, events } = setup({
    snapshot: () => view({ ...button, name: "Pay" }),
    allow: () => {
      guard.reset();
      return true;
    },
  });
  await guard.observe("before");
  await assert.rejects(guard.before(click, noop), { name: "AbortError" });
  assert.deepEqual(events, ["ask"]);
  await guard.observe("before");
  guard.read = () => {
    guard.reset();
    return "after";
  };
  await assert.rejects(guard.after(click, false), { name: "AbortError" });
  assert.equal(guard.takeFrame(), null);
});
test("timeouts cancel a slow native request and discard its late result", async () => {
  const access = new Access(
    {
      snapshot: ({ signal }) =>
        new Promise((resolve) =>
          signal.addEventListener("abort", () => resolve(view(button))),
        ),
    },
    10,
  );
  assert.equal(await access.run("snapshot"), null);
});
test("an exited macOS AX process invalidates the snapshot and can be restarted", async (t) => {
  const { fork } = require("node:child_process");
  const fs = require("node:fs");
  const path = require("node:path");
  const dir = fs.mkdtempSync(
    path.join(require("node:os").tmpdir(), "opendive-ax-test-"),
  );
  const fixture = path.join(dir, "helper.cjs");
  fs.writeFileSync(
    fixture,
    `process.on("message", () => {
      if (process.argv[2] === "crash") process.exit(1);
      process.send({ result: { window: "local-test", controls: [] } });
    }); process.on("disconnect", () => process.exit(0));`,
  );
  let starts = 0;
  const access = new Access(
    macAdapter((_path, _args, options) =>
      fork(fixture, [starts++ === 0 ? "crash" : "restart"], options),
    ),
    2000,
  );
  t.after(() => {
    access.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  assert.equal(await access.run("snapshot"), null);
  assert.equal(await access.run("matches", { window: "local-test" }), null);
  assert.deepEqual(await access.run("snapshot"), {
    window: "local-test",
    controls: [],
  });
  assert.equal(starts, 2);
});

test("open aliases resolve to listed programs and still run without review", () => {
  for (const text of ["Safari", "Google Chrome", "Finder", "System Settings"]) {
    const [step] = validate([{ action: "open", text }]);
    assert.equal(needsReview(step), false, text);
  }
});

test("Cua checks the approved image after dismissal and again at dispatch", async () => {
  for (const [scenario, frames, expectedClicks, expectedReviews] of [
    ["unchanged", ["before", "before"], 1, 1],
    ["closing panel", ["panel", "before", "before"], 1, 1],
    ["cursor flash", ["before", "cursor", "before"], 1, 1],
    ["repaint", ["hover", "hover", "hover", "hover"], 1, 2],
    ["late repaint", ["before", "hover", "hover", "hover"], 1, 2],
    ["replaced", ["before", "hover", "hover"], 0, 1],
    ["unknown", ["before", "other", "other"], 0, 1],
    ["cancel", ["hover", "hover"], 0, 2],
    ["drift", ["hover", "hover", "other"], 0, 2],
    ["second change", ["hover", "hover", "hover", "other", "other"], 0, 2],
    ["stop", ["panel", "before"], 0, 1],
  ]) {
    let clicks = 0,
      reviews = 0;
    const raw = ["closing panel", "cursor flash", "unknown"].includes(scenario);
    const { guard } = setup({
      screen: frames,
      snapshot: () => (raw ? null : view(button)),
      matches: () => scenario !== "replaced",
      allow: ({ frame, changed }) => {
        reviews++;
        assert.equal(frame, reviews === 1 ? "before" : "hover");
        if (reviews === 2) assert.equal(changed, true);
        return reviews === 1 || scenario !== "cancel";
      },
    });
    const signal = guard.signal;
    guard.delay = async (ms) => {
      if (scenario === "stop" && ms === 125) guard.reset();
    };
    const cua = {
      connect: noop,
      cursor: noop,
      call: async (name) => {
        if (name === "get_desktop_state") return bounds;
        assert.equal(name, "click");
        clicks++;
      },
    };
    await guard.observe("before");
    const run = async () => {
      const before = await guard.before(click, noop, { preflight: true });
      await nativeStep(cua, click, null, bounds, signal, () =>
        guard.recheck(before, click, { check: noop }),
      );
    };
    if (expectedClicks) await run();
    else await assert.rejects(run(), /cancelled|changed|abort/i, scenario);
    assert.equal(clicks, expectedClicks, scenario);
    assert.equal(reviews, expectedReviews, scenario);
  }
});

test("a Windows hover repaint needs a new approval for a verified native target", async () => {
  const step = { ...click, x: 510 };
  for (const scenario of [
    "approve",
    "cancel",
    "other",
    "changed",
    "unknown",
    "transient",
    "stop",
  ]) {
    let reviews = 0,
      restores = 0,
      samples = 0;
    const { guard } = setup({
      snapshot: () => (scenario === "unknown" ? null : view(button)),
      matches: () => scenario !== "other" || ++samples < 3,
      screen: [
        "before",
        "hover",
        scenario === "transient" ? "before" : "hover",
        scenario === "changed" ? "replaced" : "hover",
      ],
      allow: ({ frame, changed }) => {
        if (++reviews === 1) return true;
        assert.ok(changed);
        assert.equal(frame, "hover");
        if (scenario === "stop") guard.reset();
        return scenario !== "cancel";
      },
    });
    await guard.observe("before");
    const before = await guard.before(step, noop);
    const request = guard.recheck(before, step, {
      check: noop,
      restore: () => restores++,
    });
    if (["approve", "transient"].includes(scenario)) await request;
    else await assert.rejects(request, /cancelled|changed|abort/i);
    assert.equal(restores, ["approve", "changed"].includes(scenario) ? 1 : 0);
    assert.equal(reviews, ["unknown", "transient"].includes(scenario) ? 1 : 2);
    if (scenario === "approve") assert.equal(guard.observation.frame, "hover");
  }
});

test("a foreground transition invalidates cached frames and queued actions until observation", async () => {
  const { guard, events } = setup();
  let focus = 1n;
  guard.active = () => focus;
  await guard.observe("before");
  focus = 2n;
  const type = { action: "type", text: "do not type" };
  await assert.rejects(guard.before(type, noop), /Focus changed/);
  focus = 1n;
  await guard.before(click, noop, { preflight: true });
  guard.cached = { frame: "old", at: performance.now() };
  focus = 2n;
  assert.match(guard.focusChanged(click), /Remaining actions were skipped/);
  assert.equal(guard.takeFrame(), null);
  await guard.observe("");
  await assert.rejects(guard.before(type, noop), /Waiting for a new screen/);
  await guard.observe("new");
  await assert.rejects(
    guard.before({ ...click, action: "double_click", x: 502 }, noop),
    /already sent/,
  );
  assert.equal(events.filter((n) => n === "ask").length, 1);
  guard.reset();
  assert.equal(guard.awaitingScreen, false);
  assert.equal(guard.focusClick, null);
});

test("typing and Enter bind to the observed field and reject another control in the same window", async () => {
  const keyboard = { id: "local", x: 120, y: 80, width: 480, height: 40 };
  for (const scenario of [
    "same",
    "moved",
    "replaced",
    "missing",
    "repaint",
    "cancel",
  ]) {
    for (const step of [
      { action: "type", text: "test" },
      { action: "press", text: "enter" },
    ]) {
      const { guard } = setup({
        snapshot: () => ({ ...view(), keyboard }),
        screen: Array(10).fill("motion elsewhere"),
      });
      guard.active = () => 1n;
      guard.access.adapter.keyboard = () => ({
        keyboard:
          scenario === "missing"
            ? null
            : scenario === "replaced"
              ? { ...keyboard, id: "other" }
              : scenario === "moved"
                ? { ...keyboard, x: 121 }
                : keyboard,
      });
      guard.patchMatches = (a, b, s, area) => {
        assert.deepEqual(area, { x: 0.1, y: 0.1, width: 0.4, height: 0.05 });
        assert.equal(b, "motion elsewhere");
        return scenario !== "repaint";
      };
      assert.equal(await guard.observe("image", true), "");
      let inputs = 0;
      const c = { connect: noop, cursor: noop, call: async () => inputs++ };
      const send = async () => {
        const before = await guard.before(step, noop, { preflight: true });
        return nativeStep(c, step, null, bounds, guard.signal, async () =>
          guard.checkKeyboard(
            before,
            step,
            scenario === "cancel" ? () => guard.reset() : noop,
          ),
        );
      };
      if (scenario === "same") await send();
      else await assert.rejects(send(), /changed|abort|settle/i);
      assert.equal(inputs, scenario === "same" ? 1 : 0);
    }
  }
});

test("Windows keyboard repaint recovery never replays input or changes destination", async () => {
  const keyboard = { id: "local", x: 120, y: 80, width: 480, height: 40 };
  for (const [frames, choice, count, reviews] of [
    [["active", "blink", "active"], true, 1, 1],
    [["active", "blink", "blink", "active"], true, 1, 1],
    [["active", "new", "new", "new", "new"], true, 1, 2],
    [["active", "new", "new", "new"], false, 0, 2],
    [["active", "new", "new", "new", "other", "other", "other"], true, 0, 2],
  ]) {
    const proposals = [];
    const { guard } = setup({
      snapshot: () => ({ ...view(), keyboard }),
      screen: frames.slice(),
      allow: (p) => {
        proposals.push(p);
        return !p.changed || choice;
      },
    });
    guard.active = () => 1n;
    guard.access.adapter.keyboard = () => ({ keyboard });
    const step = { action: "type", text: "hello" };
    await guard.observe("old");
    const before = await guard.before(step, noop, { preflight: true });
    let sent = 0;
    const send = () =>
      nativeStep(
        { connect: noop, cursor: noop, call: async () => sent++ },
        step,
        null,
        bounds,
        guard.signal,
        () => guard.checkKeyboard(before, step, noop),
      );
    if (count) await send();
    else await assert.rejects(send(), /cancelled|settle/);
    assert.equal(sent, count);
    assert.equal(proposals.length, reviews);
    assert.equal(proposals[0].frame, "active");
    assert.equal(proposals[0].area.width, 0.4);
    if (reviews > 1) assert.equal(proposals[1].frame, "new");
  }
});

test("parallel observation retries across a focus transition and consumes just the matching map", async () => {
  const { guard } = setup();
  let active = 1,
    maps = 0,
    reads = 0;
  guard.active = () => active;
  guard.map = async () => {
    maps++;
    return [];
  };
  const frame = await guard.capture(async () => {
    reads++;
    assert.equal(maps, reads);
    if (reads === 1) active++;
    return "screen" + reads;
  });
  assert.equal(frame, "screen2");
  await guard.observe(frame, true);
  assert.equal(maps, 2);
  assert.equal(guard.observedFocus, 2);
  guard.cached = { frame, at: performance.now(), focus: active };
  active++;
  assert.equal(guard.takeFrame(), null);
  await assert.rejects(
    guard.capture(async () => {
      guard.reset();
      return "obsolete";
    }),
    { name: "AbortError" },
  );
  assert.equal(guard.preparing, null);
});
test("a second focus switch stops observation", async () => {
  const { guard } = setup();
  let focus = 1;
  guard.active = () => focus;
  await assert.rejects(
    guard.capture(async () => {
      focus++;
      return "changed";
    }),
    /Focus changed/,
  );
  assert.equal(focus, 3);
});

test("opening a new tab in the same window invalidates every pending target until observed", async () => {
  const { guard } = setup();
  guard.active = () => 42;
  await guard.observe("old");
  guard.cached = { at: performance.now(), frame: "old", focus: 42 };
  assert.match(guard.websiteRequested(), /Check the new screen/);
  assert.equal(guard.takeFrame(), null);
  assert.equal(guard.observation, null);
  await assert.rejects(guard.before(click, noop), /Waiting for a new screen/);
  await guard.observe("updated");
  assert.equal(guard.awaitingScreen, false);
});

test("a drag needs approval and an observed effect before announcing success", async () => {
  const drag = { action: "drag", x: 250, y: 200, toX: 750, toY: 700 };
  for (const mode of ["clicks", "all", "never"]) {
    const { guard, events } = setup({ reviewMode: () => mode });
    await guard.observe("before");
    const proposal = await guard.before(drag, noop, { preflight: true });
    assert.equal(events.includes("ask"), mode !== "never");
    await guard.recheck(proposal, drag, { check: noop });
    assert.match(await guard.after(drag, false), /No visible change/);
    assert.equal(guard.resultPending, true);
    await guard.observe("before");
    await assert.rejects(
      guard.before(drag, noop, { preflight: true }),
      /no visible effect/,
    );
    guard.reset();
    assert.equal(guard.resultPending, false);
  }
});

test("adaptive settling waits for two identical changed frames and honours Stop", async () => {
  const { guard } = setup({ screen: ["first", "second", "second"] });
  const waits = [];
  guard.delay = async (ms) => waits.push(ms);
  await guard.observe("before");
  await guard.settle(550);
  assert.deepEqual(waits, [24, 42, 64]);
  guard.delay = async () => guard.reset();
  await assert.rejects(guard.settle(550), { name: "AbortError" });
});
test("native sequences invalidate cached observations until the next frame", async () => {
  const { guard } = setup();
  await guard.observe("before");
  guard.invalidate();
  assert.equal(guard.resultPending, true);
  await assert.rejects(guard.before(click, noop), /Waiting/);
  await guard.observe("new");
  assert.equal(guard.resultPending, false);
});
test("consequential mode retains review for risky, unnamed and numbered controls", async () => {
  for (const [name, ask] of [
    ["Search", false],
    ["Payer", true],
    ["Delete", true],
    [null, true],
  ]) {
    const { guard, events } = setup({
      reviewMode: () => "matters",
      snapshot: () => (name ? view({ ...button, name }) : view()),
    });
    await guard.observe("before");
    await guard.before({ ...click, effect: "none" }, noop, {
      checkAtDispatch: true,
    });
    assert.equal(events.includes("ask"), ask);
    assert.equal(guard.asks(click, { number: 1 }, null), true);
  }
});

test("accessibility beats unrelated animation and unchanged frames only for the same control", async () => {
  for (const role of ["tab", "checkbox", "switch", "radio"]) {
    const initial = { ...button, role, selected: false };
    for (const [result, confirm] of [
      [view({ ...initial, selected: true }), true],
      [view(initial), false],
      [view({ ...initial, id: "replacement", selected: true }), false],
      [{ ...view({ ...initial, selected: true }), window: "other" }, false],
      [null, false],
    ]) {
      let state = view(initial);
      const { guard } = setup({
        screen: [confirm ? "before" : "unrelated-animation"],
        snapshot: () => state,
      });
      await guard.observe("before");
      const proposal = await guard.before(click, noop, {
        checkAtDispatch: true,
      });
      state = result;
      const feedback = await guard.after(click, true, true, proposal.target);
      assert.equal(guard.resultPending, !confirm);
      assert.equal(guard.confirmedChange, confirm);
      assert.doesNotMatch(feedback, /Search|private-window|local-only-id/);
      assert.match(
        feedback,
        confirm ? /Accessibility confirmed/ : /Do not retry/,
      );
    }
  }
});

test("an unchanged click only permits typing into the same verified writable field", async () => {
  const field = {
    id: "field",
    x: 500,
    y: 380,
    width: 200,
    height: 40,
    editable: true,
  };
  const type = { action: "type", text: "test" };
  for (const scenario of [
    "same",
    "outside",
    "read-only",
    "moved",
    "lost",
    "replace",
    "press",
    "new-window",
    "denied",
    "late-change",
  ]) {
    const keyboard = { ...field, editable: scenario !== "read-only" };
    const { guard, events } = setup({
      snapshot: () => ({ ...view(), keyboard }),
      allow: () =>
        scenario !== "denied" || events.filter((e) => e === "ask").length === 1,
    });
    guard.active = () => 1n;
    let current = keyboard;
    guard.access.adapter.keyboard = () => ({ keyboard: current });
    await guard.observe("before", true);
    const step = scenario === "outside" ? { ...click, x: 800 } : click;
    const before = await guard.before(step, noop);
    if (scenario === "moved") current = { ...field, x: 501 };
    if (scenario === "lost") current = null;
    if (scenario === "replace") current = { ...field, id: "other" };
    if (scenario === "new-window") guard.active = () => 2n;
    const result = await guard.after(
      step,
      true,
      true,
      before.target,
      scenario === "press" ? { action: "press", text: "enter" } : type,
    );
    if (["same", "denied", "late-change"].includes(scenario)) {
      assert.match(result, /still has focus/);
      assert(!guard.unverified);
      if (scenario === "denied") {
        await assert.rejects(guard.before(type, noop));
        continue;
      }
      const proposal = await guard.before(type, noop);
      assert.equal(proposal.keyboard.id, field.id);
      if (scenario === "late-change") {
        current = { ...field, editable: false };
        await assert.rejects(
          guard.checkKeyboard(proposal, type, noop),
          /changed/,
        );
      } else await guard.checkKeyboard(proposal, type, noop);
    } else {
      assert(guard.unverifiedClick, scenario);
      await assert.rejects(guard.before(type, noop), /Paused/);
    }
  }
});

test("delayed native checkbox verification reads twice without a second click or accepting a replacement", async () => {
  for (const replace of [false, true]) {
    const control = { ...button, role: "checkbox", selected: false };
    let reads = 0;
    const { guard } = setup({
      snapshot: () =>
        ++reads === 1
          ? view(control)
          : view({
              ...control,
              selected: true,
              id: replace ? "different" : control.id,
            }),
    });
    guard.observation = { frame: "before" };
    await guard.after(click, false, true, {
      window: "private-window",
      control,
    });
    assert.equal(reads, 2);
    assert.equal(guard.confirmedChange, !replace);
  }
});

test("focus is only hinted with sharing enabled on the same window and never includes field data", async () => {
  const { guard } = setup({
    snapshot: () => ({
      ...view(),
      keyboard: { editable: true, id: "private", value: "secret", x: 123 },
    }),
  });
  let focus = 1;
  guard.active = () => focus;
  assert.equal(await guard.observe("initial", false), "");
  const hint = await guard.observe("same", true);
  assert.match(hint, /editable field/);
  assert.doesNotMatch(hint, /123|secret|private/);
  const waiting = guard.observe("old", true);
  focus = 2;
  assert.equal(await waiting, "");
});

test("a model wait hands off to a fresh screen before any queued input", async () => {
  for (const timing of ["before", "during", "stable", "cancel"]) {
    const { guard } = setup();
    guard.observedFocus = 1;
    guard.unverifiedClick = true;
    let current = timing === "before" ? 2 : 1,
      delays = 0;
    guard.active = () => current;
    guard.delay = async () => {
      delays++;
      if (timing === "during") current = null;
      if (timing === "cancel") guard.reset();
    };
    if (timing === "cancel") {
      await assert.rejects(guard.waitForScreen(), { name: "AbortError" });
      continue;
    }
    const result = await guard.waitForScreen();
    assert.equal(delays, timing === "before" ? 0 : 1);
    assert.equal(guard.awaitingScreen, timing !== "stable");
    assert.equal(guard.unverifiedClick, true);
    if (timing === "stable") assert.equal(result, "");
    else assert.match(result, /Remaining actions were skipped/);
  }
});

test("Never ask discards changed targets for observation without renewing a dialog", async () => {
  const { guideFor } = require("../app/cua-actions");
  assert.match(guideFor("never"), /Native Cua tools require separate approval/);
  assert.doesNotMatch(guideFor("all", false), /run_steps|verify_state|Cua/);
  assert.match(
    guideFor("all"),
    /Prefer native Cua tools in the visible foreground/,
  );
  const keyboard = { id: "local", x: 120, y: 80, width: 480, height: 40 };
  for (const step of [
    { ...click, x: 510 },
    { action: "type", text: "hello" },
  ]) {
    const { guard, events } = setup({
      screen: ["new", "new", "new"],
      snapshot: () => ({ ...view(button), keyboard }),
      reviewMode: () => "never",
    });
    guard.active = () => 1n;
    guard.access.adapter.keyboard = () => ({ keyboard });
    await guard.observe("old");
    const proposal = await guard.before(step, noop, { checkAtDispatch: true });
    await assert.rejects(
      step.action === "type"
        ? guard.checkKeyboard(proposal, step, noop)
        : guard.recheck(proposal, step, { check: noop }),
      (error) => error.beforeInput === true,
    );
    assert(!events.includes("ask"));
  }
});

test("explicit Never ask applies to native actions, workflows and ordinary input but not external permissions", async () => {
  const { guard, events } = setup({
    reviewMode: () => "automatic",
    allow: false,
  });
  const { signal } = guard;
  for (const action of ["cua", "launch", "visit"]) {
    assert.equal(await guard.approve({ step: { action }, signal }), true);
  }
  for (const step of [
    click,
    { action: "type", text: "hello" },
    { action: "press", text: "enter" },
  ]) {
    await guard.observe("before");
    await guard.before(step, noop, {
      requireReview: true,
      checkAtDispatch: true,
    });
  }
  assert(!events.includes("ask"));
  assert.equal(await guard.approve({ step: { action: "mcp" }, signal }), false);
  assert.equal(
    await guard.approve({
      permissionOnly: true,
      step: { action: "cua" },
      signal,
    }),
    false,
  );
  guard.reset();
  assert.throws(() => guard.approve({ step: { action: "launch" }, signal }), {
    name: "AbortError",
  });
  const legacy = setup({ reviewMode: () => "never", allow: false }).guard;
  assert.equal(
    await legacy.approve({ step: { action: "cua" }, signal: legacy.signal }),
    false,
  );
});

test("adaptive screen capture discards both unstable windows and waits before reading again", async () => {
  const { guard } = setup();
  let focus = 1,
    waits = 0;
  guard.active = () => focus;
  assert.equal(
    await guard.capture(
      async () => {
        const value = focus;
        if (focus < 3) focus++;
        return "frame" + value;
      },
      async (signal) => {
        assert.equal(signal, guard.signal);
        waits++;
      },
    ),
    "frame3",
  );
  assert.equal(waits, 1);
});

test("a live preview and a normal observation keep the window they came from", async () => {
  for (const method of ["capturePreview", "capture"]) {
    const { guard } = setup();
    let handle = 100;
    let owner = 42;
    guard.active = () => handle;
    guard.windowTarget = (id) => owner && { pid: owner, window_id: id };
    const frame = await guard[method](async () => "image");
    handle = 101;
    await guard.observe(frame);
    assert.throws(() => guard.keyboardTarget(), {
      beforeInput: true,
      reason: "Active window changed",
    });
    handle = 100;
    assert.deepEqual(guard.keyboardTarget(), { pid: 42, window_id: 100 });
    owner = 43;
    assert.throws(() => guard.keyboardTarget(), { beforeInput: true });
    owner = null;
    assert.throws(() => guard.keyboardTarget(), {
      beforeInput: true,
      reason: "No keyboard target on the shared display",
    });
    guard.reset();
  }
});

test("a local post-action frame never authorizes a second visual plan", async () => {
  const { guard } = setup({ screen: ["new view"] });
  await guard.observe("model view");
  await guard.after(click, true, true);
  assert(guard.observedChange);
  assert(guard.finishPlan(click, click));
  assert(guard.newPlan);
  assert(!guard.resultPending);
  await guard.observe("new view");
  assert(!guard.newPlan);
  assert(
    !guard.finishPlan({ action: "type" }, { action: "press", text: "enter" }),
  );
  assert(guard.finishPlan({ action: "press", text: "enter" }, click));
  assert(guard.finishPlan({ action: "scroll" }, click));
});

test("a missing Windows field gets one read in the identical window only", async () => {
  const keyboard = { id: "current", x: 120, y: 80, width: 480, height: 40 };
  const nativeWindow = { pid: 7, window_id: 42 };
  for (const scenario of [
    "repaint",
    "other field",
    "other window",
    "late switch",
    "lost identity",
    "timeout",
    "cancel",
    "still missing",
  ]) {
    const { guard } = setup();
    guard.observedWindow = nativeWindow;
    guard.windowTarget = () => nativeWindow;
    let reads = 0;
    guard.access.adapter.keyboard = () => {
      if (++reads === 1) {
        if (scenario === "cancel") guard.reset();
        if (scenario === "timeout") return null;
        if (scenario === "other field")
          return { nativeWindow, keyboard: { ...keyboard, id: "other" } };
        if (scenario === "other window")
          return { nativeWindow: { pid: 7, window_id: 9 } };
        return { nativeWindow };
      }
      if (scenario === "late switch")
        guard.windowTarget = () => ({ pid: 7, window_id: 3 });
      if (scenario === "lost identity") return { keyboard };
      if (scenario === "still missing") return { nativeWindow };
      return { nativeWindow, keyboard };
    };
    const pending = guard.keyboardArea(keyboard, noop, guard.signal);
    if (scenario === "repaint") assert.ok(await pending);
    else await assert.rejects(pending);
    assert.equal(
      reads,
      ["timeout", "other field", "other window", "cancel"].includes(scenario)
        ? 1
        : 2,
      scenario,
    );
  }
});

test("keyboard input without a field waits for a matching screen at dispatch", async () => {
  const step = { action: "type", text: "hello" };
  for (const scenario of ["repaint", "changed", "focus", "stop"]) {
    const screen =
      scenario === "changed"
        ? ["dialog", "other", "other"]
        : ["dialog", "before"];
    const { guard, events } = setup({ screen });
    await guard.observe("before");
    const proposal = await guard.before(step, noop, { checkAtDispatch: true });
    assert.deepEqual(events, ["ask"]);
    assert.equal(screen[0], "dialog");
    let sent = 0;
    const signal = guard.signal;
    guard.delay = async () => {
      if (scenario === "stop") guard.reset();
    };
    const check = () => {
      if (scenario === "focus" && screen.length === 1)
        throw Error("Focus changed");
    };
    const dispatch = nativeStep(
      {
        connect: async () => new Map(),
        cursor: noop,
        call: async (name) => {
          assert.equal(name, "type_text");
          sent++;
        },
      },
      step,
      null,
      bounds,
      signal,
      () => guard.checkKeyboard(proposal, step, check),
    );
    if (scenario === "repaint") await dispatch;
    else if (scenario === "changed")
      await assert.rejects(dispatch, { beforeInput: true });
    else if (scenario === "focus") await assert.rejects(dispatch, /Focus/);
    else await assert.rejects(dispatch, { name: "AbortError" });
    assert.deepEqual(events, ["ask"]);
    assert.equal(sent, scenario === "repaint" ? 1 : 0);
  }
});
