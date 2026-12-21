const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function loadOverlay() {
  const handlers = new Map();
  let nodes = [];
  const makeNode = (tag) => {
    const classes = new Set();
    const el = {
      tag,
      style: {},
      dir: "",
      textContent: "",
      append(child) {
        this.firstElementChild = child;
      },
      getBoundingClientRect() {
        return { width: 320, height: 91 };
      },
      get className() {
        return [...classes].join(" ");
      },
      set className(value) {
        classes.clear();
        for (const name of String(value).split(/\s+/).filter(Boolean))
          classes.add(name);
      },
      classList: {
        contains: (name) => classes.has(name),
        toggle(name, force) {
          const add = force === undefined ? !classes.has(name) : Boolean(force);
          if (add) classes.add(name);
          else classes.delete(name);
          return add;
        },
      },
      remove() {
        nodes = nodes.filter((node) => node !== el);
      },
    };
    return el;
  };
  const context = {
    dive: { on: (name, fn) => handlers.set(name, fn) },
    document: {
      body: {
        append: (...items) => nodes.push(...items),
        replaceChildren: (...items) => {
          nodes = [...items];
        },
      },
      createElement: makeNode,
      querySelector: (selector) =>
        selector === ".caption"
          ? nodes.find((node) => node.classList.contains("caption")) || null
          : null,
      querySelectorAll: () => [],
    },
  };
  const source = fs.readFileSync(require.resolve("../app/overlay.js"), "utf8");
  vm.runInNewContext(source, context);
  return {
    send: (name, payload) => handlers.get(name)(payload),
    nodes: () => nodes,
  };
}

test("overlay renders safe floating captions and reuses one node across the bar", () => {
  const overlay = loadOverlay();
  const anchor = {
    x: 640,
    top: 12,
    bottom: 708,
    above: 0,
    below: 82,
    left: 12,
    right: 1268,
  };

  overlay.send("mark", {
    ...anchor,
    action: "caption",
    text: "<b>Listening</b>",
    streaming: true,
  });
  assert.equal(overlay.nodes().length, 1);
  const first = overlay.nodes()[0];
  assert.equal(first.dir, "auto");
  assert.equal(first.firstElementChild.textContent, "<b>Listening</b>");
  assert.equal(first.classList.contains("caption"), true);
  assert.equal(first.classList.contains("streaming"), true);
  assert.equal(first.style.left, "640px");
  assert.equal(first.style.top, "82px");

  overlay.send("mark", {
    ...anchor,
    x: 1200,
    above: 605,
    below: 698,
    action: "caption",
    text: "Done",
    streaming: false,
  });
  assert.equal(overlay.nodes().length, 1);
  assert.equal(overlay.nodes()[0], first);
  assert.equal(first.firstElementChild.textContent, "Done");
  assert.equal(first.classList.contains("streaming"), false);
  assert.equal(first.style.left, "1108px");
  assert.equal(first.style.top, "514px");
  overlay.send("mark", { action: "box", x: 500, y: 500 });
  assert.equal(overlay.nodes().length, 2);
  overlay.send("clear", "marks");
  assert.deepEqual(overlay.nodes(), [first]);

  overlay.send("mark", { action: "caption", text: "" });
  assert.equal(overlay.nodes().length, 0);

  overlay.send("mark", { ...anchor, action: "caption", text: "Visible again" });
  assert.equal(overlay.nodes().length, 1);
  overlay.send("clear");
  assert.equal(overlay.nodes().length, 0);
});
