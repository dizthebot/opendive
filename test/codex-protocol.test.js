const test = require("node:test");
const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { setImmediate: tick } = require("node:timers/promises");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function withFakeCodex(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opendive-codex-proto-"));
  const cli = path.join(
    dir,
    process.platform === "win32" ? "codex.exe" : "codex",
  );
  fs.writeFileSync(cli, "");
  const savedPath = process.env.PATH;
  process.env.PATH = dir + path.delimiter + (savedPath || "");
  let child;
  const origSpawn = childProcess.spawn;
  childProcess.spawn = () => {
    child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => {};
    return child;
  };
  const modPath = require.resolve("../app/codex");
  delete require.cache[modPath];
  t.after(() => {
    childProcess.spawn = origSpawn;
    process.env.PATH = savedPath;
    delete require.cache[modPath];
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const { Server } = require("../app/codex");
  const server = new Server();
  return { server, child };
}

test("Codex Server ignores non-object JSON lines and handles missing error messages or null account results", async (t) => {
  const { server, child } = withFakeCodex(t);
  try {
    const req = server.request("demo/call");
    assert.doesNotThrow(() => {
      child.stdout.write("null\n");
      child.stdout.write("123\n");
      child.stdout.write('{"id":1,"error":{"code":-32000}}\n');
    });
    await assert.rejects(req, /Codex request failed/);

    const accountCheck = server.account();
    await tick();
    child.stdout.write('{"id":2,"result":{}}\n');
    await tick();
    child.stdout.write('{"id":3,"result":null}\n');
    assert.equal(await accountCheck, false);
  } finally {
    server.close();
  }
});

test("Subscription guards malformed delta, completed item, and missing turn payload", async () => {
  const { Subscription } = require("../app/codex");
  const statuses = [];
  const done = [];
  class Mock {
    account() {
      return true;
    }
    async request(method) {
      if (method === "model/list")
        return {
          data: [{ model: "mock", inputModalities: ["audio", "image"] }],
        };
      if (method === "thread/start") return { thread: { id: "t1" } };
      if (method === "turn/start") return { turn: { id: "turn1" } };
    }
    send() {}
    close() {}
  }
  const bot = new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status: (s) => statuses.push(s),
      preferences: "",
      frame: async () => "data:image/jpeg;base64,AA==",
      act: async () => {},
      done: (s) => done.push(s),
      error() {},
    },
    Mock,
  );
  await bot.ask("hello");
  await bot.receive({
    method: "item/agentMessage/delta",
    params: { threadId: "t1", turnId: "turn1" },
  });
  await bot.receive({
    method: "item/agentMessage/delta",
    params: { threadId: "t1", turnId: "turn1", delta: "Ready." },
  });
  await bot.receive({
    method: "item/completed",
    params: { threadId: "t1", turnId: "turn1" },
  });
  await bot.receive({
    method: "item/completed",
    params: {
      threadId: "t1",
      turnId: "turn1",
      item: { type: "agentMessage" },
    },
  });
  await bot.receive({
    method: "turn/completed",
    params: {
      threadId: "t1",
      turn: { id: "turn1", status: "completed" },
    },
  });
  assert.deepEqual(done, ["Ready."]);
  assert.ok(!statuses.some((s) => String(s).includes("undefined")));

  await bot.ask("second");
  await assert.rejects(
    bot.receive({
      method: "turn/completed",
      params: { threadId: "t1", turnId: "turn1" },
    }),
    /ChatGPT request interrupted/,
  );
  bot.close();
});

test("ChatGPT can correct a rejected proposal in the same turn without replaying input", async (t) => {
  const { Subscription } = require("../app/codex");
  const sent = [],
    inputs = [],
    done = [];
  class Mock {
    account() {
      return true;
    }
    async request(method) {
      if (method === "model/list")
        return { data: [{ model: "mock", inputModalities: ["image"] }] };
      if (method === "thread/start") return { thread: { id: "t1" } };
      if (method === "turn/start") return { turn: { id: "turn1" } };
    }
    send(message) {
      sent.push(message);
    }
    close() {}
  }
  const bot = new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status() {},
      preferences: "",
      frame: async () => "data:image/jpeg;base64,AA==",
      act: async (steps) => {
        inputs.push(...steps);
        return "Sent. Inspect the result.";
      },
      done: (s) => done.push(s),
      error: assert.fail,
    },
    Mock,
  );
  t.after(() => bot.close());
  await bot.ask("Open the site and click the search field.");
  const turn = { threadId: "t1", turnId: "turn1" };
  const call = (id, step) =>
    bot.receive({
      id,
      method: "item/tool/call",
      params: { ...turn, tool: "desktop", arguments: { steps: [step] } },
    });
  const visit = { action: "visit", text: "https://example.com/" };
  await call(1, { ...visit, text: visit.text + "search?q=private" });
  assert.equal(sent.at(-1).result.success, false);
  const reason = sent.at(-1).result.contentItems[0].text;
  assert.match(reason, /homepage/);
  assert.doesNotMatch(reason, /example|private/);
  assert.deepEqual(inputs, []);
  await call(2, visit);
  await call(3, { action: "click", x: 1380, y: 920 });
  assert.equal(sent.at(-1).result.success, false);
  assert.match(sent.at(-1).result.contentItems[0].text, /1000/);
  assert.deepEqual(inputs, [visit]);
  const click = { action: "click", x: 500, y: 450 };
  await call(4, click);
  assert.deepEqual(inputs, [visit, click]);
  await bot.receive({
    method: "item/agentMessage/delta",
    params: { ...turn, delta: "Search is focused." },
  });
  await bot.receive({
    method: "turn/completed",
    params: { threadId: "t1", turn: { id: "turn1", status: "completed" } },
  });
  assert.deepEqual(done, ["Search is focused."]);
});

test("closed Subscription ignores late ask and audio calls", async () => {
  const { Subscription } = require("../app/codex");
  const statuses = [];
  let frames = 0;
  class Mock {
    account() {
      return true;
    }
    async request(method) {
      if (method === "model/list")
        return {
          data: [{ model: "mock", inputModalities: ["audio", "image"] }],
        };
      if (method === "thread/start") return { thread: { id: "t1" } };
      if (method === "turn/start") return { turn: { id: "turn1" } };
    }
    send() {}
    close() {}
  }
  const bot = new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status: (s) => statuses.push(s),
      preferences: "",
      frame: async () => {
        frames++;
        return "data:image/jpeg;base64,AA==";
      },
      act: async () => {},
      done() {},
      error() {},
    },
    Mock,
  );
  await bot.ready;
  bot.close();
  statuses.length = 0;
  await bot.ask("after close");
  for (let i = 0; i < 10; i++) bot.audio(Buffer.alloc(960, 20));
  assert.equal(frames, 0);
  assert.deepEqual(statuses, []);
});

test("ChatGPT handles a completed turn before the start RPC replies", async () => {
  const { Subscription } = require("../app/codex");
  const done = [];
  class Mock {
    account() {
      return true;
    }
    async request(method) {
      if (method === "model/list")
        return { data: [{ model: "mock", inputModalities: ["image"] }] };
      if (method === "thread/start") return { thread: { id: "t1" } };
      if (method === "turn/start") {
        this.onEvent({
          method: "item/agentMessage/delta",
          params: { threadId: "t1", turnId: "turn1", delta: "Ready." },
        });
        this.onEvent({
          method: "turn/completed",
          params: {
            threadId: "t1",
            turn: { id: "turn1", status: "completed" },
          },
        });
        return { turn: { id: "turn1" } };
      }
    }
    send() {}
    close() {}
  }
  const bot = new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "sample",
      done: (s) => done.push(s),
      error: assert.fail,
    },
    Mock,
  );
  await bot.ask("hello");
  assert.deepEqual(done, ["Ready."]);
  assert.equal(bot.current, null);
  bot.close();
});

test("a silent ChatGPT turn times out without waiting for the user to stop it", async (t) => {
  const { Subscription } = require("../app/codex");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const errors = [];
  class Mock {
    account() {
      return true;
    }
    async request(method) {
      if (method === "model/list")
        return { data: [{ model: "mock", inputModalities: ["image"] }] };
      if (method === "thread/start") return { thread: { id: "t1" } };
      if (method === "turn/start") return { turn: { id: "turn1" } };
    }
    send() {}
    close() {}
  }
  const bot = new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "sample",
      done: assert.fail,
      error: (e) => errors.push(e),
    },
    Mock,
  );
  await bot.ask("hello");
  t.mock.timers.tick(90000);
  assert.equal(bot.closed, true);
  assert.match(errors[0], /stopped responding/);
});
test("Voice reference frames precede the fresh observation and never replace it", async () => {
  const { Subscription } = require("../app/codex");
  let input;
  class Mock {
    account() {
      return true;
    }
    async request(method, params) {
      if (method === "model/list")
        return {
          data: [{ model: "mock", inputModalities: ["audio", "image"] }],
        };
      if (method === "thread/start") return { thread: { id: "t1" } };
      if (method === "turn/start") {
        input = params.input;
        return { turn: { id: "turn1" } };
      }
    }
    send() {}
    close() {}
  }
  const current = "data:image/jpeg;base64,AA==",
    earlier = "data:image/jpeg;base64,AQ==";
  const bot = new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status() {},
      preferences: "",
      frame: async () => current,
      observe: (url) => {
        assert.equal(url, current);
        return "current controls";
      },
      act() {},
      done() {},
      error() {},
    },
    Mock,
  );
  try {
    await bot.askWithReference("Select this", earlier);
    assert.deepEqual(
      input.filter((item) => item.type === "image").map((i) => i.url),
      [earlier, current],
    );
    assert.match(input[2].text, /verify/);
    assert.equal(input.at(-1).text, "Select this");
  } finally {
    bot.close();
  }
});
