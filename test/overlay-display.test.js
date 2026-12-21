const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const overlayDisplay = require("../app/overlay-display");

function fixture(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const bar = new EventEmitter();
  const primary = { id: 0, bounds: { x: 0, y: 0, width: 800, height: 600 } };
  primary.workArea = { ...primary.bounds, height: 560 };
  const left = {
    id: 3,
    bounds: { x: -1280, y: -300, width: 1280, height: 720 },
    workArea: { x: -1280, y: -268, width: 1280, height: 688 },
  };
  bar.bounds = { x: 20, y: 15, width: 472, height: 84 };
  bar.isVisible = () => true;
  bar.isDestroyed = () => false;
  bar.getBounds = () => bar.bounds;
  let visible = false,
    bounds;
  const messages = [];
  const overlay = {
    isDestroyed: () => false,
    getBounds: () => bounds,
    setBounds: (b) => (bounds = b),
    isVisible: () => visible,
    showInactive: () => (visible = true),
    hide: () => (visible = false),
    webContents: { send: (...args) => messages.push(args) },
  };
  const display = overlayDisplay({
    overlay,
    bar,
    screen: { getDisplayMatching: (b) => (b.x < 0 ? left : primary) },
    shared: () => primary,
    allowCaption: () => !bar.blocked,
  });
  return { bar, overlay, messages, ...display };
}

test("captions follow the bar across monitors without requiring screen sharing or extending the timeout", (t) => {
  const { caption, bar, overlay, messages } = fixture(t);
  caption("**Hello**", true);
  assert.equal(messages.at(-1)[1].text, "Hello");
  assert.equal(messages.at(-1)[1].below, 109);
  assert.equal(messages.at(-1)[1].bottom, 548);
  t.mock.timers.tick(10000);
  caption("**Hello** again");
  t.mock.timers.tick(6000);
  bar.bounds = { x: -900, y: -200, width: 472, height: 184 };
  bar.emit("move");
  assert.equal(overlay.getBounds().x, -1280);
  assert.equal(messages.at(-1)[1].x, 616);
  assert.equal(messages.at(-1)[1].top, 44);
  assert.equal(messages.at(-1)[1].below, 294);
  bar.bounds.height += 40;
  bar.emit("resize");
  assert.equal(messages.at(-1)[1].below, 334);
  t.mock.timers.tick(499);
  assert(overlay.isVisible());
  t.mock.timers.tick(1);
  assert(!overlay.isVisible());
});

test("marks and replies expire independently, including on display zero", (t) => {
  const { mark, caption, messages, overlay } = fixture(t);
  mark({ action: "box" }, true);
  caption("First");
  t.mock.timers.tick(6500);
  assert(overlay.isVisible());
  assert.equal(messages.at(-1)[1].text, "");
  caption("Another", true);
  t.mock.timers.tick(500);
  assert.deepEqual(messages.at(-1), ["clear", "marks"]);
  assert(overlay.isVisible());
  t.mock.timers.tick(19500);
  assert(!overlay.isVisible());
});

test("a caption never moves a guide to a second monitor or replaces numbers", (t) => {
  const { mark, caption, messages, overlay, bar } = fixture(t);
  mark({ action: "box" }, true);
  bar.bounds.x = -1000;
  caption("Second monitor");
  assert.equal(overlay.getBounds().x, 0);
  assert(!messages.some(([, s]) => s?.text));
  bar.bounds.x = 50;
  caption("Here");
  bar.blocked = true;
  mark({ action: "numbers", points: [] });
  caption("Hidden");
  t.mock.timers.tick(30000);
  assert(overlay.isVisible());
  assert.equal(messages.at(-1)[1].action, "numbers");
});

test("a hidden bar, rejected reply, disabled captions or Stop discards pending text", (t) => {
  const { bar, overlay, caption, clear, messages } = fixture(t);
  caption("a".repeat(278) + "🙂xx", true);
  assert.equal(messages.at(-1)[1].text, "a".repeat(278) + "🙂…");
  bar.emit("hide");
  assert(!overlay.isVisible());
  caption("Pending", true);
  caption("Done");
  assert(!overlay.isVisible());
  bar.blocked = true;
  caption("Disabled", true);
  assert(!overlay.isVisible());
  bar.blocked = false;
  caption("Pending", true);
  clear();
  bar.emit("resize");
  t.mock.timers.tick(30000);
  assert.deepEqual(messages.at(-1), ["clear"]);
  assert(!overlay.isVisible());
});
