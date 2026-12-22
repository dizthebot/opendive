const test = require("node:test");
const assert = require("node:assert/strict");
const { createAgent } = require("../app/agent");
const { annotation, guideOptions, refusal } = require("../app/guide");
const { defaults } = require("../app/providers");
const { tool } = require("../app/commands");
const { supports } = require("../app/driver-tools");

const label = { action: "label", text: "Save", x: 100, y: 200 };
const box = { action: "box", x: 50, y: 60, w: 300, h: 220 };
const fail = () => assert.fail("Guide reached an input path");
function teacher(provider, annotate) {
  return createAgent(
    provider === "routerlive" ? "sk-or-test" : "test",
    {
      available: true,
      connect: fail,
    },
    {
      provider,
      guide: true,
      annotate,
      model: defaults[provider],
      autoBrowser: true,
      act: fail,
      workflow: fail,
      shortcuts: { match: fail },
      arm: fail,
      numbers: fail,
      observe: fail,
      point: fail,
      preferences: "Speak briefly.",
    },
  );
}

test("Guide strips native tools and blocks all non-overlay commands even when a provider ignores its schema", async () => {
  const allowed = ["label", "box", "line"];
  const original =
    tool.parameters.properties.steps.items.properties.action.enum;
  assert.ok(!original.includes("cua"));
  for (const provider of [
    "gemini",
    "routerlive",
    "openrouter",
    "deepseek",
    "ollama",
    "studio",
  ]) {
    const shown = [];
    const agent = teacher(provider, (step) => shown.push(step));
    const tools = await agent.nativeCatalog;
    assert.deepEqual(
      tools.map((t) => t.name),
      ["desktop"],
    );
    assert.deepEqual(
      tools[0].parameters.properties.steps.items.properties.action.enum,
      allowed,
    );
    assert.ok(!supports(tools, "run_steps"));
    assert.equal(agent.autoBrowser, false);
    assert.match(agent.preferences, /Speak briefly/);
    assert.match(agent.preferences, /Guide mode/);
    for (const action of [
      ...original,
      "cua",
      "browser_click",
      "launch_app",
      "set_value",
      "run_steps",
      "run_script",
      "__proto__",
    ]) {
      if (allowed.includes(action)) continue;
      assert.equal(await agent.act([{ action }]), refusal);
    }
    assert.equal(await agent.act([label, { action: "click" }]), refusal);
    assert.equal(
      await agent.act([{ action: "cua", text: '{"tool":"click"}' }], true),
      refusal,
    );
    assert.equal(shown.length, 0);
    await agent.act([label]);
    assert.deepEqual(shown, [{ ...label, guide: true }]);
    assert.equal(agent.shortcuts.match("scroll down"), undefined);
    assert.equal(await agent.workflow("save workflow pay []"), refusal);
    assert.equal(agent.workflow("show me how to pay"), undefined);
    assert.equal(agent.numbers, undefined);
    assert.equal(agent.point, undefined);
    agent.arm();
    assert.match(await agent.observe(), /Guide mode/);
  }
  assert.ok(original.includes("click"));
  assert.throws(() => guideOptions({ act: fail }), /overlay/);
});

test("Guide annotations restrict shape, text and bounds before reaching the overlay", () => {
  assert.equal(annotation([]), null);
  assert.equal(annotation([null]), null);
  assert.equal(annotation([label, box]), null);
  assert.throws(() => annotation([{ ...label, x: NaN }]), /position/);
  assert.throws(() => annotation([{ ...box, w: 999 }]), /region/);
  for (const shape of ["circle", "highlight"])
    assert.deepEqual(annotation([{ ...box, shape }]), {
      ...box,
      guide: true,
      shape,
    });
  const arrow = { ...label, shape: "arrow", toX: 0, toY: 1000 };
  assert.deepEqual(annotation([arrow]), { ...arrow, guide: true });
  for (const toX of [-1, 1001, "300", Infinity, undefined])
    assert.deepEqual(annotation([{ ...arrow, toX }]), {
      ...label,
      guide: true,
    });
  assert.deepEqual(
    annotation([{ ...box, shape: "other", extra: "ignored", text: 42 }]),
    { ...box, guide: true },
  );
  assert.deepEqual(
    annotation([{ ...label, text: "a".repeat(220) }]).text,
    "a".repeat(100),
  );
});

test("Only bounded drawing paths, badges and named ink cross into the display", () => {
  for (const shape of ["pen", "marker"]) {
    const stroke = {
      ...label,
      shape,
      points: [{ x: 290, y: 30, secret: "x" }],
      color: "#ccBB33",
      name: "next-control",
    };
    assert.deepEqual(annotation([stroke]), {
      ...stroke,
      guide: true,
      points: [{ x: 290, y: 30 }],
    });
    for (const points of [
      [],
      null,
      [null],
      Array(65).fill({ x: 1, y: 2 }),
      [{ x: -2, y: 200 }],
      [{ x: 2, y: 1001 }],
    ]) {
      assert.equal(annotation([{ ...stroke, points }]), null);
    }
  }
  assert.deepEqual(
    annotation([
      {
        ...label,
        step: 7,
        name: "unsafe/..",
        color: "url(https://example.test/)",
      },
    ]),
    { ...label, guide: true },
  );
  assert.equal(annotation([{ ...label, step: 5 }]).step, 5);
  assert.equal(annotation([{ ...label, shape: "card" }]).shape, "card");
});

test("Gemini Guide does not replace a marker with a matching voice shortcut", () => {
  const agent = teacher("gemini", fail);
  const turn = {};
  agent.expect(turn, "scroll down");
  assert.deepEqual(turn, {});
});

test("Local Guide can mark but never asks for JSON that permits typing or a click", () => {
  const agent = teacher("ollama", fail);
  const steps = agent.format.properties.steps;
  assert.deepEqual(steps.items.properties.action.enum, [
    "label",
    "box",
    "line",
  ]);
  assert.equal(steps.minItems, 0);
});
