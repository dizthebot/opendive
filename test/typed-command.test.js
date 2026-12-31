const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { setImmediate: tick } = require("node:timers/promises");

function loadCommand(t, Client, driver = {}, cursor, fixture) {
  const ipcMain = new EventEmitter();
  ipcMain.handle = () => {};
  // Load the real command handler with no desktop, credentials, or provider.
  function stub(name, exports) {
    const id = require.resolve(name);
    const original = require.cache[id];
    require.cache[id] = { loaded: true, exports };
    t.after(() => {
      if (original) require.cache[id] = original;
      else delete require.cache[id];
    });
  }
  stub("electron", {
    ipcMain,
    app: { requestSingleInstanceLock: () => false, quit() {}, on() {} },
    globalShortcut: { isRegistered: () => true, unregister() {} },
    screen: {
      getCursorScreenPoint: cursor,
      getPrimaryDisplay: () => ({
        bounds: { x: 0, y: 0, width: 1280, height: 800 },
      }),
    },
  });
  stub("../app/updates", { Updates: class {} });
  stub("../app/native", driver);
  stub("../app/cua", {
    Cua: class {
      available = false;
      liveSession() {
        return this;
      }
      close() {}
    },
  });
  stub("../app/linux", { linux: () => driver });
  stub("../app/controls/platform", { platformAccess: () => ({ close() {} }) });
  stub("../app/providers", {
    replyVoice: require("../app/providers").replyVoice,
    liveModels: require("../app/providers").liveModels,
    takeProviderEnvironment: () => ({}),
    availableKey: () => "chatgpt",
    readKey: () => "",
    modelSettings: () => ({}),
  });
  stub("../app/codex", { Subscription: Client });
  fixture?.(stub, ipcMain);
  const main = require.resolve("../app/main");
  t.after(() => delete require.cache[main]);
  assert.equal(typeof require("../app/main").submit, "function");
  return require("../app/main").submit;
}

test("a late typed command failure cannot stop its replacement", async (t) => {
  const attempts = [];
  const errors = [];
  let restartOnAsk = false;
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
    }
    ask() {
      if (restartOnAsk) this.interrupt();
      const attempt = Promise.withResolvers();
      attempts.push(attempt);
      return attempt.promise;
    }
    fail(message) {
      errors.push(message);
    }
  }
  const command = loadCommand(t, Client);
  const first = command(null, "Describe this picture");
  await tick();
  const second = command(null, "Describe the other picture");
  await tick();
  assert.equal(attempts.length, 2);
  attempts[0].reject(Error("stale"));
  await first;
  assert.deepEqual(errors, []);
  attempts[1].reject(Error("current"));
  await second;
  assert.deepEqual(errors, ["current"]);

  // OpenAI Realtime interrupts synchronously at the start of ask().
  restartOnAsk = true;
  const third = command(null, "Describe the last picture");
  await tick();
  attempts[2].reject(Error("current after restart"));
  await third;
  assert.deepEqual(errors, ["current", "current after restart"]);
});

test("only a held Enter waits and takeover prevents dispatch", async (t) => {
  const attempts = [];
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      attempts.push(text);
    }
  }
  let active = "first-window";
  let x = 0;
  let held = true;
  let change;
  const checks = [];
  const driver = {
    active: () => active,
    enterHeld: () => held,
    async waitForEnterRelease({ interrupted, deferMouse }) {
      assert.equal(deferMouse, true);
      checks.push(interrupted());
      change();
      const paused = interrupted();
      checks.push(Boolean(paused));
      if (paused) throw Error("Paused · You took control");
    },
  };
  const command = loadCommand(t, Client, driver, () => ({ x, y: 0 }));
  change = () => (active = "replacement-window");
  await command(null, "Describe the first picture");
  change = () => (x += 80);
  await command(null, "Describe the second picture");
  assert.deepEqual(checks, [false, true, false, false]);
  assert.deepEqual(attempts, ["Describe the second picture"]);

  change = () => (held = false);
  await command(null, "Describe the third picture");
  // A button submit may have no foreground window as the bar blurs.
  active = null;
  await command(null, "Describe the fourth picture");
  assert.deepEqual(checks, [false, true, false, false, false, false]);
  assert.deepEqual(attempts, [
    "Describe the second picture",
    "Describe the third picture",
    "Describe the fourth picture",
  ]);
});

test("the command handler skips a duplicate website and blocks queued input until a fresh observation", async (t) => {
  let model;
  class Client {
    constructor(_, callbacks) {
      model = callbacks;
      this.interrupt = callbacks.cancel;
    }
    async ask() {}
  }
  const opened = [];
  const command = loadCommand(
    t,
    Client,
    {},
    () => ({ x: 1, y: 2 }),
    (stub) => {
      const guards = require("../app/controls/guard");
      stub("../app/controls/guard", {
        ...guards,
        Guard: class extends guards.Guard {
          map() {
            return Promise.resolve([]);
          }
          async settle() {}
        },
      });
      stub("../app/websites", {
        ...require("../app/websites"),
        openWebsite: async (_, url) => opened.push(url),
      });
    },
  );
  await command(null, "Look up something on the web");
  model.goalKnown("visit https://example.org/");
  const first = [{ action: "visit", text: "https://example.org/" }];
  await model.act(first);
  const progress = await model.observe("new page");
  assert.match(progress, /Current request .*example\.org/);
  assert.match(await model.act(first), /already sent/);
  assert.match(
    await model.act([{ action: "type", text: "ignored" }]),
    /Inspect the next screen/,
  );
  await model.observe("fresh");
  model.goalKnown("visit https://example.com/");
  await model.act([{ action: "visit", text: "https://example.com/" }]);
  const next = await model.observe("updated");
  assert.match(next, /Current request .*example\.com/);
  assert.doesNotMatch(next, /example\.org/);
  // A second duplicate in the same request used to terminate the task.
  assert.match(
    await model.act([{ action: "visit", text: "https://example.com/" }]),
    /already sent/,
  );
  await model.observe("checked again");
  assert.match(await model.act(first), /already sent/);
  await model.observe("new evidence");
  model.goalKnown("visit https://example.net/");
  await model.act([{ action: "visit", text: "https://example.net/" }]);
  assert.deepEqual(opened, [
    "https://example.org/",
    "https://example.com/",
    "https://example.net/",
  ]);
});

test("window changes during a model wait invalidate queued actions until a fresh screen", async (t) => {
  let model,
    focus = 1;
  class Client {
    constructor(_, callbacks) {
      model = callbacks;
      this.interrupt = callbacks.cancel;
    }
    async ask() {}
  }
  const opened = [];
  const command = loadCommand(
    t,
    Client,
    { active: () => focus, typing: () => false },
    () => ({ x: 1, y: 2 }),
    (stub) => {
      stub("../app/input-guard", {
        ...require("../app/input-guard"),
        pauseReason: () => null,
      });
      const guards = require("../app/controls/guard");
      stub("../app/controls/guard", {
        ...guards,
        Guard: class extends guards.Guard {
          map() {
            return Promise.resolve([]);
          }
          async settle() {
            focus = 2;
          }
        },
      });
      stub("../app/websites", {
        ...require("../app/websites"),
        openWebsite: async (_, url) => opened.push(url),
      });
    },
  );
  await command(null, "Look up something on the web");
  model.goalKnown("visit https://example.org/");
  await model.observe("initial");
  const visit = { action: "visit", text: "https://example.org/" };
  assert.match(
    await model.act([{ action: "wait" }, visit]),
    /changed while waiting/,
  );
  assert.match(await model.act([visit]), /Inspect the next screen/);
  assert.deepEqual(opened, []);
  await model.observe("fresh");
  await model.act([visit]);
  assert.equal(opened.length, 1);
});

test("Never ask executes inferred websites, launches and native calls without creating a review", async (t) => {
  let model;
  class Client {
    constructor(_, callbacks) {
      model = callbacks;
      this.interrupt = callbacks.cancel;
    }
    async ask() {}
  }
  const sent = [];
  let active = 1,
    barFocused = false,
    held = false;
  const command = loadCommand(
    t,
    Client,
    { active: () => active, typing: () => false, mouseDown: () => held },
    () => ({ x: 1, y: 2 }),
    (stub) => {
      stub("../app/input-guard", {
        ...require("../app/input-guard"),
        pauseReason: () =>
          barFocused ? require("../app/input-guard").focusBusy : null,
      });
      const guards = require("../app/controls/guard");
      stub("../app/controls/guard", {
        ...guards,
        Guard: class extends guards.Guard {
          constructor(options) {
            super({
              ...options,
              reviewMode: () => "automatic",
              approve: () => assert.fail("Unexpected review"),
            });
          }
          map() {
            return Promise.resolve([]);
          }
          async settle() {}
        },
      });
      stub("../app/cua", {
        Cua: class {
          available = true;
          liveSession() {
            return this;
          }
          close() {}
          async connect() {
            return new Map([
              ["list_windows", {}],
              [
                "click",
                {
                  inputSchema: {
                    properties: { delivery_mode: { enum: ["foreground"] } },
                  },
                },
              ],
              [
                "run_steps",
                {
                  inputSchema: {
                    properties: {
                      delivery_mode: { enum: ["foreground"] },
                      steps: {
                        items: { properties: { tool: { enum: ["click"] } } },
                      },
                    },
                  },
                },
              ],
              ["get_window_state", { inputSchema: { properties: {} } }],
            ]);
          }
          async call(tool, args) {
            sent.push(tool);
            if (tool === "click") {
              assert.equal(args.element_token, "s00000001:4");
              assert.equal(args.delivery_mode, "foreground");
              return { sent: true };
            }
            if (tool === "run_steps") {
              assert.equal(args.delivery_mode, "foreground");
              return {
                executed: 1,
                steps: [{ message: "x".repeat(13000) }],
                observation: { state: { tree_markdown: "Step two ready" } },
              };
            }
            if (tool === "get_window_state" && sent.length === 4)
              throw Object.assign(Error("No input was sent."), {
                code: "MCP_NO_INPUT",
              });
            return { windows: [] };
          }
        },
      });
      stub("../app/cua-actions", {
        ...require("../app/cua-actions"),
        launch: async (cua, name, signal, local, desktop, review) => {
          await review(name);
          sent.push("launch");
        },
      });
      stub("../app/websites", {
        ...require("../app/websites"),
        openWebsite: async () => sent.push("visit"),
      });
    },
  );
  await command(null, "Look up something on the web");
  for (const step of [
    { action: "visit", text: "https://example.org/" },
    { action: "launch", text: "Example" },
    { action: "cua", text: JSON.stringify({ tool: "list_windows" }) },
  ]) {
    await model.observe("frame " + step.action);
    await model.act([step]);
  }
  await model.observe("frame with foreground one");
  active = 2;
  held = true;
  const read = {
    action: "cua",
    text: JSON.stringify({
      tool: "get_window_state",
      arguments: { pid: 10, window_id: 12 },
    }),
  };
  assert.match(await model.act([read]), /No input was sent/);
  await model.act([read]);
  assert.deepEqual(sent, [
    "visit",
    "launch",
    "list_windows",
    "get_window_state",
    "get_window_state",
  ]);
  held = false;
  barFocused = true;
  await model.observe("screen");
  const batch = {
    action: "cua",
    text: JSON.stringify({
      tool: "run_steps",
      arguments: {
        pid: 10,
        window_id: 12,
        steps: [{ tool: "click", args: { name: "Continue" } }],
      },
    }),
  };
  const feedback = await model.act([batch]);
  assert.match(feedback, /actions were sent in this batch: click\./);
  assert.match(feedback, /Step two ready/);
  assert.equal(sent.at(-1), "run_steps");
  await model.observe("next");
  assert.match(
    await model.act([{ action: "click", x: 100, y: 100 }]),
    /No input sent/,
  );
  assert.equal(sent.length, 6);
  await model.observe("selected button");
  const button = {
    action: "cua",
    text: JSON.stringify({
      tool: "click",
      arguments: { element_token: "s00000001:4" },
    }),
  };
  active = 3;
  assert.match(await model.act([button]), /"sent":true/);
  assert.match(await model.act([button]), /Inspect the next screen/);
  assert.deepEqual(sent.slice(6), ["click"]);
  await model.observe("button again");
  held = true;
  const waiting = model.act([button]);
  await tick();
  held = false;
  assert.match(await waiting, /Remaining input was skipped/);
  assert.deepEqual(sent.slice(6), ["click"]);
});

test("model ignores the Windows pointer as a target and yields a foreground call to a held button", async (t) => {
  let model,
    held = true,
    typing = false,
    owner = 1,
    samples = 0;
  class Client {
    constructor(_, cb) {
      model = cb;
      this.interrupt = cb.cancel;
    }
    async ask() {}
  }
  const driver = {
    active: () => owner,
    typing: () => typing,
    mouseDown: () => held,
  };
  const command = loadCommand(
    t,
    Client,
    driver,
    () => ({ x: ++samples, y: 40 }),
    (stub) => {
      const guards = require("../app/controls/guard");
      stub("../app/controls/guard", {
        ...guards,
        Guard: class extends guards.Guard {
          map() {
            return Promise.resolve([]);
          }
        },
      });
      stub("../app/cua", {
        Cua: class {
          available = true;
          liveSession() {
            return this;
          }
          close() {}
          async connect() {
            return new Map([["list_windows", {}]]);
          }
          async cursor() {}
          async call(name, args) {
            if (name === "get_desktop_state")
              return { width: 1280, height: 800 };
            assert.equal(name, "hover");
            assert.deepEqual(args, {
              scope: "window",
              x: 640,
              y: 400,
            });
          }
        },
      });
      const input = require("../app/input-guard");
      stub("../app/input-guard", {
        ...input,
        pauseReason: (m, d) =>
          input.pauseReason(m, d, { isFocused: () => false }),
      });
    },
  );
  await command(null, "Look up the control");
  await model.observe("initial");
  for (const step of [{ action: "click" }, { action: "scroll", dy: 500 }]) {
    assert.match(await model.act([step]), /explicit x and y/);
    await model.observe("updated");
  }
  const start = samples;
  if (process.platform === "win32") {
    assert.match(
      await model.act([{ action: "move", x: 500, y: 500 }]),
      /overlay moved/,
    );
    assert.equal(samples, start);
  }
  const inFlight = model.act([{ action: "click", x: 300, y: 200 }]);
  await tick();
  held = false;
  assert.match(await inFlight, /Remaining input was skipped/);
  assert.ok(samples > start);
  assert.match(
    await model.act([{ action: "click", x: 300, y: 200 }]),
    /Inspect the next screen/,
  );
  await model.observe("updated");
  typing = true;
  const action = () => model.act([{ action: "click", x: 300, y: 200 }]);
  const pending = action();
  await tick();
  owner = 2;
  typing = false;
  assert.match(await pending, /Remaining input was skipped/);
  await model.observe("different app");
  typing = true;
  const stopped = action();
  await tick();
  model.cancel();
  await assert.rejects(stopped, { name: "AbortError" });
});

test("an incomplete provider turn can be continued twice without nesting instructions", async (t) => {
  let model, tickets;
  const prompts = [];
  class Client {
    constructor(_, cb) {
      model = cb;
      this.interrupt = cb.cancel;
    }
    async ask(text) {
      prompts.push(text);
      model.goalKnown(text);
      model.done("Waiting for more information", false, "Check result");
    }
    close() {}
  }
  const command = loadCommand(t, Client, {}, undefined, (stub) => {
    const real = require("../app/continuation");
    stub("../app/continuation", {
      ...real,
      Continuation: class extends real.Continuation {
        constructor(show) {
          super(show);
          tickets = this;
        }
      },
    });
  });
  const goal = "Inspect the table and finish the draft";
  try {
    await command(null, goal);
    assert.deepEqual(prompts, [goal]);
    for (let id = 1; id <= 2; id++) {
      const saved = tickets.take(id, true, "chatgpt", null);
      assert.equal(saved.goal, goal);
      await command(null, saved.goal, saved);
      assert.ok(prompts[id].includes(goal));
      assert.equal(prompts[id].split("Original request:").length, 2);
    }
  } finally {
    model?.error("Stopped");
  }
  assert.equal(tickets.take(3, true, "chatgpt", null), undefined);
});

for (const phase of ["before", "during", "after"])
  test(
    "typed recovery after disconnect " +
      phase +
      " a dispatch uses fresh evidence and never replays input",
    async (t) => {
      let model, tickets;
      const prompts = [],
        sent = [];
      const gate = Promise.withResolvers();
      class Client {
        constructor(_, cb) {
          model = cb;
          this.interrupt = cb.cancel;
        }
        async ask(text) {
          prompts.push(text);
        }
        close() {}
      }
      const command = loadCommand(
        t,
        Client,
        { typing: () => false, mouseDown: () => false },
        () => ({ x: 1, y: 2 }),
        (stub) => {
          const real = require("../app/continuation");
          stub("../app/continuation", {
            ...real,
            Continuation: class extends real.Continuation {
              constructor(show) {
                super(show);
                tickets = this;
              }
            },
          });
          const guards = require("../app/controls/guard");
          stub("../app/controls/guard", {
            ...guards,
            Guard: class extends guards.Guard {
              map() {
                return Promise.resolve([]);
              }
              automatic() {
                return true;
              }
              async settle() {}
            },
          });
          stub("../app/websites", {
            ...require("../app/websites"),
            openWebsite: async (_, url) => {
              sent.push(url);
              if (phase === "during") await gate.promise;
            },
          });
        },
      );
      const goal = "Inspect the project and finish the edit";
      const visit = [{ action: "visit", text: "https://example.org/" }];
      await command(null, goal);
      const old = model;
      const work = phase !== "before" && model.act(visit);
      if (phase === "after") await work;
      await tick();
      assert.equal(sent.length, Number(phase !== "before"));
      old.error("Disconnected. Try again.", true);
      const saved = tickets.take(1, true, "chatgpt", null);
      assert.equal(saved.goal, goal);
      assert.equal(tickets.take(1, true, "chatgpt", null), undefined);
      await command(null, saved.goal, saved);
      assert.notEqual(model, old);
      assert.match(prompts.at(-1), /Inspect the current view/);
      assert.doesNotMatch(prompts.at(-1), /example.org/);
      old.error("late", true);
      assert.equal(await old.frame(), "");
      assert.equal(old.done("late"), false);
      await assert.rejects(old.act(visit), { name: "AbortError" });
      if (phase === "during") {
        const attempted = model.act(visit);
        gate.resolve();
        await Promise.allSettled([work]);
        assert.match(await attempted, /No new input sent/);
      }
      await model.observe("new frame");
      const reply = await model.act(visit);
      if (phase !== "before") assert.match(reply, /already sent/);
      assert.deepEqual(sent, ["https://example.org/"]);
      model.error("Stopped");
      assert.equal(tickets.take(2, true, "chatgpt", null), undefined);
    },
  );
test(
  "Stop releases an outstanding renderer read immediately and isolates the next session",
  { timeout: 3000 },
  async (t) => {
    let model;
    class Client {
      constructor(_, cb) {
        model = cb;
        this.interrupt = cb.cancel;
      }
      async ask() {}
      close() {}
    }
    const command = loadCommand(t, Client, {}, () => ({ x: 1, y: 2 }));
    for (const text of ["Describe the document", "Check the other window"]) {
      await command(null, text);
      const reading = model.frame(true);
      await tick();
      model.error("Stopped");
      assert.equal(await reading, "");
    }
  },
);

test("typed continuation does not send the old goal after a foreground change", async (t) => {
  let owner = "old",
    client,
    token;
  const prompts = [];
  class Client {
    constructor(_, cb) {
      client = cb;
      this.interrupt = cb.cancel;
    }
    async ask(text) {
      prompts.push(text);
    }
    close() {}
  }
  const command = loadCommand(
    t,
    Client,
    { active: () => owner },
    () => ({ x: 1, y: 2 }),
    (stub) => {
      const real = require("../app/continuation");
      stub("../app/continuation", {
        ...real,
        Continuation: class extends real.Continuation {
          constructor(show) {
            super(show);
            token = this;
          }
        },
      });
      const guards = require("../app/controls/guard");
      stub("../app/controls/guard", {
        ...guards,
        Guard: class extends guards.Guard {
          map() {
            return Promise.resolve([]);
          }
        },
      });
    },
  );
  await command(null, "Read the private draft");
  await client.observe("first");
  client.error("Disconnected", true);
  const saved = token.take(1, true, "chatgpt", null);
  assert.equal(saved.foreground, owner);
  owner = "new";
  await command(null, saved.goal, saved);
  assert.deepEqual(prompts, ["Read the private draft"]);
});

test("two explicit continuations and an edit share a task, never an attempt or permission", async (t) => {
  let model, journal, tickets, ipc;
  const prompts = [];
  const late = Promise.withResolvers();
  class Client {
    constructor(_, cb) {
      this.interrupt = cb.cancel;
      model = cb;
    }
    async ask(text) {
      prompts.push(text);
      model.goalKnown(text);
      if (prompts.length === 3) return late.promise;
      if (prompts.length === 4) return;
      model.done("Waiting", false, "Check result");
    }
    fail(message) {
      assert.fail(message);
    }
    close() {}
  }
  const command = loadCommand(t, Client, {}, undefined, (stub, events) => {
    ipc = events;
    const tasks = require("../app/tasks");
    stub("../app/tasks", {
      ...tasks,
      Journal: class extends tasks.Journal {
        constructor() {
          super();
          journal = this;
        }
      },
    });
    const real = require("../app/continuation");
    stub("../app/continuation", {
      ...real,
      Continuation: class extends real.Continuation {
        constructor(show) {
          super(show);
          tickets = this;
        }
      },
    });
  });
  const goal = "Make the quarterly chart";
  const resume = (id) => {
    const saved = tickets.take(id, true, "chatgpt", null);
    assert.ok(saved);
    return command(null, saved.goal, saved);
  };
  try {
    await command(null, goal);
    await resume(1);
    const third = resume(2);
    await tick();
    const old = model;
    const { changeRequest } = require("../app/main");
    await changeRequest(null, "Export it as PDF");
    const attempts = journal.entries.slice();
    const { taskId } = attempts[0];
    assert.match(prompts[3], /Export it as PDF/);
    assert.ok(taskId);
    assert.equal(attempts.length, 4);
    assert.ok(attempts.every((a) => a.taskId === taskId));
    assert.equal(new Set(attempts.map((a) => a.attemptId)).size, 4);
    assert.doesNotMatch(JSON.stringify(attempts), /quarterly|PDF/);
    assert.ok(prompts.every((p) => !p.includes(taskId)));
    assert.equal(journal.active, attempts[0]);
    const snapshot = structuredClone(journal.entries);
    old.usage({ total_tokens: 18 });
    old.goalKnown("Unrelated old goal");
    old.done("Late result");
    late.reject(Error("stale"));
    await third;
    assert.deepEqual(journal.entries, snapshot);
    model.done("Waiting", false, "Check result");
    await command(null, goal);
    const fresh = journal.entries[0];
    assert.notEqual(fresh.taskId, taskId);
    assert.equal(tickets.take(3, true, "chatgpt", null), undefined);
    await resume(4);
    assert.equal(journal.entries[0].taskId, fresh.taskId);
    ipc.emit("stop", {});
    assert.equal(tickets.take(5, true, "chatgpt", null), undefined);
  } finally {
    model?.error("Stopped");
  }
});
