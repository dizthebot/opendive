const test = require("node:test");
const assert = require("node:assert/strict");
const { CustomGateway } = require("../app/vercel");
const { translate } = require("../app/i18n");

function makeClient(request, errors) {
  return new CustomGateway(
    "sample",
    {
      baseUrl: "http://127.0.0.1:8081/v1",
      model: "vision/model",
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,AA==",
      act: assert.fail,
      done: assert.fail,
      error: (message) => errors.push(message),
    },
    request,
  );
}

test("null or non-JSON gateway responses report clean provider errors", async () => {
  const errors = [];
  await makeClient(
    async () => new Response("null", { status: 200 }),
    errors,
  ).ask("What is on screen?");
  await makeClient(
    async () => new Response("<html>proxy error</html>", { status: 200 }),
    errors,
  ).ask("What is on screen?");
  assert.equal(errors[0], "No response from Custom gateway.");
  assert.equal(errors[1], "Invalid response from Custom gateway.");
});

test("truncated JSON text never reaches the final answer or history", async () => {
  const errors = [],
    answers = [];
  const client = makeClient(
    async () =>
      Response.json({
        choices: [{ finish_reason: "length", message: { content: "Cut off" } }],
      }),
    errors,
  );
  client.done = (text) => answers.push(text);
  await client.ask("Summarize this page");
  assert.deepEqual(answers, []);
  assert.deepEqual(client.history, []);
  assert.deepEqual(errors, ["The model sent an invalid response."]);
});

function toolResponse(args, finish_reason) {
  return Response.json({
    choices: [
      {
        finish_reason,
        message: {
          role: "assistant",
          tool_calls: [
            {
              id: "call-1",
              type: "function",
              function: { name: "desktop", arguments: args },
            },
          ],
        },
      },
    ],
  });
}

test("malformed tool call arguments report clean errors instead of raw TypeError or SyntaxError", async () => {
  const errors = [];
  await makeClient(async () => toolResponse("{truncated"), errors).ask(
    "Scroll down",
  );
  await makeClient(async () => toolResponse("null"), errors).ask("Scroll down");
  assert.equal(errors[0], "Invalid tool arguments from Custom gateway.");
  assert.match(errors[1], /Expected 1–8 actions/);
});

test("a truncated JSON tool reply cannot dispatch actions or capture a follow-up frame", async () => {
  const errors = [],
    actions = [];
  let frames = 0;
  const args = JSON.stringify({ steps: [{ action: "scroll", dy: 90 }] });
  const client = makeClient(async () => toolResponse(args, "length"), errors);
  client.frame = async () => "screen-" + ++frames;
  client.act = async (steps) => actions.push(steps);
  await client.ask("Show more of this article");
  assert.deepEqual(actions, []);
  assert.equal(frames, 1);
  assert.deepEqual(errors, ["The model sent an invalid response."]);
});

test("closed ChatCompletions client ignores late ask() and duplicate fail()", async () => {
  let requests = 0;
  const errors = [];
  const client = makeClient(async () => {
    requests++;
    return Response.json({ choices: [{ message: { content: "ok" } }] });
  }, errors);
  client.close();
  client.fail("late error");
  await client.ask("Hello");
  assert.equal(requests, 0);
  assert.deepEqual(errors, []);
});

const steps = '{"steps":[{"action":"click","x":125,"y":250}]}';

test("a desktop call written as text gets a local hint and never acts", async () => {
  for (const content of [
    steps,
    steps + "}\n</tool_call>",
    "<tool_call>" + steps + "</tool_call>",
  ]) {
    const errors = [],
      answers = [];
    let actions = 0,
      frames = 0;
    const client = makeClient(
      async () => Response.json({ choices: [{ message: { content } }] }),
      errors,
    );
    client.frame = async () => "image-" + ++frames;
    client.act = () => actions++;
    client.done = (answer) => answers.push(answer);
    await client.ask("Click the sample button");
    assert.equal(actions, 0);
    assert.equal(frames, 1);
    assert.deepEqual(errors, []);
    assert.equal(answers.length, 1);
    assert.ok(answers[0].startsWith(content + "\n\n"));
    assert.match(answers[0], /native tool calls/);
    assert.equal(client.history.at(-1).content, content);
  }
});

test("only a standalone desktop plan on a tool-enabled turn gets the hint", async () => {
  const errors = [],
    answers = [];
  let content;
  const client = makeClient(
    async () => Response.json({ choices: [{ message: { content } }] }),
    errors,
  );
  client.done = (answer) => answers.push(answer);
  client.tr = (text) => translate("zh-Hans", text);
  for (content of [
    "For example, " + steps,
    "```json\n" + steps + "\n```",
    '{"steps":[{"action":"mix"}]}',
    '{"steps":[{"action":"click"}],"description":"example"}',
    '{"steps":[',
  ]) {
    await client.ask("Explain this snippet");
    assert.equal(answers.at(-1), content);
  }
  content = steps;
  await client.ask("What did I just ask?");
  assert.equal(answers.at(-1), content);
  await client.ask("Click the sample button");
  assert.match(answers.at(-1), /工具调用/);
  assert.deepEqual(errors, []);
});

test("request failures use fixed messages without the key or upstream text", async () => {
  const { OpenRouter } = require("../app/openrouter");
  const { Vercel } = require("../app/vercel");
  const { DeepSeek } = require("../app/deepseek");
  const options = (errors, tr) => ({
    model: "vision/model",
    preferences: "",
    tr,
    arm() {},
    cancel() {},
    status() {},
    frame: async () => "data:image/jpeg;base64,AA==",
    act: assert.fail,
    done: assert.fail,
    error: (message) => errors.push(message),
  });

  // The real fetch rejects this header before connecting and quotes it.
  const key = "sk-or-v1-sample\nsecret";
  const errors = [];
  await new OpenRouter(key, options(errors)).ask("What is on screen?");
  assert.deepEqual(errors, [
    "OpenRouter request failed. Check your network and API key.",
  ]);

  const failed = (code) =>
    Object.assign(TypeError("fetch failed"), {
      cause: Object.assign(Error("connect " + code + " " + key), { code }),
    });
  for (const [Client, label] of [
    [Vercel, "Vercel AI Gateway"],
    [DeepSeek, "DeepSeek"],
  ]) {
    for (const [error, message] of [
      [
        failed("ENOTFOUND"),
        "Could not resolve {provider}. Check your network and DNS.",
      ],
      [
        failed("ECONNREFUSED"),
        "The {provider} connection was refused. Check your network or proxy settings.",
      ],
      [
        failed("UND_ERR_CONNECT_TIMEOUT"),
        "Could not reach {provider}. Check your network or proxy settings.",
      ],
      [
        failed("CERT_HAS_EXPIRED"),
        "Could not verify the {provider} server certificate. Check your device clock or contact your network administrator.",
      ],
      [
        failed("UNKNOWN"),
        "{provider} request failed. Check your network and API key.",
      ],
      [
        new DOMException(
          "The operation was aborted due to timeout",
          "TimeoutError",
        ),
        "{provider} timed out. Try again.",
      ],
    ]) {
      for (const locale of ["en", "ko", "zh-Hans"]) {
        const tr = (text, values) => translate(locale, text, values);
        const errors = [];
        await new Client("sample", options(errors, tr), async () =>
          Promise.reject(error),
        ).ask("What is on screen?");
        const expected = translate(locale, message, { provider: label });
        assert.deepEqual(errors, [expected]);
        assert.ok(expected.includes(label));
        if (locale !== "en") assert.notEqual(expected, message);
      }
    }
  }
});

test("an interrupted gateway stream reports an incomplete reply and discards the draft", async () => {
  const message =
    "The response from {provider} ended early. Check your connection.";
  const values = { provider: "Custom gateway" };
  for (const abrupt of [true, false]) {
    for (const locale of ["en", "ko", "zh-Hans", "zh-Hant"]) {
      const errors = [];
      let stream, preview;
      const body = new ReadableStream({
        start(controller) {
          stream = controller;
        },
      });
      const response = new Response(body, {
        headers: { "content-type": "text/event-stream" },
      });
      const client = makeClient(async () => response, errors);
      client.tr = (text, data) => translate(locale, text, data);
      client.status = (text) => (preview = text);
      const turn = client.ask("Describe this page");
      stream.enqueue(
        Buffer.from('data: {"choices":[{"delta":{"content":"Draft"}}]}\n\n'),
      );
      await new Promise(setImmediate);
      assert.equal(preview, "Draft");
      if (abrupt) stream.error(new TypeError("terminated"));
      else stream.close();
      await turn;

      const expected = translate(locale, message, values);
      assert.deepEqual(errors, [expected]);
      assert.ok(expected.includes(values.provider));
      if (locale !== "en")
        assert.notEqual(expected, translate("en", message, values));
      assert.equal(response.body.locked, false);
      assert.deepEqual(client.history, []);
    }
  }
});

test("a stream that outlasts the request deadline reports a timeout", async () => {
  const errors = [];
  const client = makeClient(async () => {
    // The 90-second request signal aborts the body read with this reason.
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(": waiting\n\n"));
      },
      pull(controller) {
        controller.error(
          new DOMException(
            "The operation was aborted due to timeout",
            "TimeoutError",
          ),
        );
      },
    });
    return new Response(body, {
      headers: { "content-type": "text/event-stream" },
    });
  }, errors);
  client.tr = (text, values) => translate("zh-Hans", text, values);
  await client.ask("What is on screen?");
  assert.deepEqual(errors, ["Custom gateway 响应超时。请重试。"]);
});

test("a local pause leaves a chat completion gateway usable on the next request", async () => {
  const { guardInput, InputPause } = require("../app/input-guard");
  let count = 0;
  const errors = [],
    answers = [];
  const client = makeClient(
    async () =>
      ++count === 1
        ? toolResponse(
            JSON.stringify({ steps: [{ action: "type", text: "sample" }] }),
            "tool_calls",
          )
        : Response.json({
            choices: [
              { finish_reason: "stop", message: { content: "Ready." } },
            ],
          }),
    errors,
  );
  client.act = () =>
    guardInput(
      new AbortController().signal,
      () => {
        throw new InputPause("keyboard");
      },
      () => client.interrupt(),
    );
  client.done = (t) => answers.push(t);
  await client.ask("first");
  assert.equal(count, 1);
  await client.ask("new request");
  assert.deepEqual(errors, []);
  assert.deepEqual(answers, ["Ready."]);
  client.close();
});

test("a late catalog applies at the next inference, not to the tool call already received", async () => {
  const gate = Promise.withResolvers();
  const nativeCatalog = require("../app/driver-tools").catalog(
    { available: true, connect: () => gate.promise },
    false,
    1,
  );
  const seen = [],
    errors = [];
  const client = makeClient(async (_, req) => {
    seen.push(JSON.parse(req.body).tools.map((t) => t.function.name));
    if (seen.length === 1)
      return toolResponse(
        JSON.stringify({ steps: [{ action: "wait" }] }),
        "tool_calls",
      );
    return Response.json({
      choices: [
        {
          finish_reason: "stop",
          message: { role: "assistant", content: "Ready" },
        },
      ],
    });
  }, errors);
  client.nativeCatalog = nativeCatalog;
  client.act = async () => {
    gate.resolve(
      new Map([["list_windows", { inputSchema: { properties: {} } }]]),
    );
    await nativeCatalog.ready;
  };
  client.done = () => {};
  await new Promise((resolve) => setTimeout(resolve, 10));
  await client.ask("Check the screen");
  assert.deepEqual(errors, []);
  assert.deepEqual(seen, [["desktop"], ["list_windows", "desktop"]]);
});

for (const provider of [
  "openrouter",
  "vercel",
  "trustedrouter",
  "custom",
  "deepseek",
]) {
  test(
    provider +
      " reports parallel calls against a stale frame and verifies a fresh plan",
    async () => {
      const { createAgent } = require("../app/agent");
      let calls = 0;
      const done = [],
        acted = [];
      const bot = createAgent(
        "test",
        {},
        {
          provider,
          baseUrl: "http://127.0.0.1:8081/v1",
          model: "fixture",
          preferences: "",
          arm() {},
          cancel() {},
          status() {},
          error: assert.fail,
          frame: async () => "screen" + calls,
          act: async (steps) => {
            acted.push(steps);
            return "Applied";
          },
          done: (t) => done.push(t),
        },
      );
      const call = (id, x) => ({
        id,
        type: "function",
        function: {
          name: "desktop",
          arguments: JSON.stringify({
            steps: [{ action: "click", x, y: 500 }],
          }),
        },
      });
      bot.request = async (_, options) => {
        const { messages } = JSON.parse(options.body);
        const reply = (message) =>
          Response.json({
            choices: [{ message: { role: "assistant", ...message } }],
          });
        if (++calls === 1)
          return reply({ tool_calls: [call("one", 100), call("two", 200)] });
        if (calls === 2) {
          assert.deepEqual(
            messages.slice(-3, -1).map((m) => m.tool_call_id),
            ["one", "two"],
          );
          assert.match(messages.at(-2).content, /Not executed/);
          assert.equal(messages.at(-1).content.at(-1).image_url.url, "screen1");
          return reply({ tool_calls: [call("new", 300)] });
        }
        return reply({ content: "Finished." });
      };
      await bot.ask("Choose the two buttons");
      assert.deepEqual(
        acted.map((steps) => steps[0].x),
        [100, 300],
      );
      assert.deepEqual(done, ["Finished."]);
    },
  );
}
test("a malformed second gateway call prevents the first from executing", async () => {
  const errors = [];
  const bot = makeClient(
    async () =>
      Response.json({
        choices: [
          {
            message: {
              tool_calls: ["one", "two"].map((id, i) => ({
                id,
                type: "function",
                function: {
                  name: "desktop",
                  arguments: i
                    ? "{"
                    : JSON.stringify({
                        steps: [{ action: "click", x: 2, y: 3 }],
                      }),
                },
              })),
            },
          },
        ],
      }),
    errors,
  );
  let count = 0;
  bot.act = async () => count++;
  await bot.ask("Review the window");
  assert.equal(count, 0);
  assert.match(errors[0], /Invalid tool arguments/);
});

test("gateway can revise an invalid shortcut with no partial input", async () => {
  const errors = [],
    messages = [];
  const bot = makeClient(async (_, req) => {
    messages.push(JSON.parse(req.body).messages);
    return Response.json({
      choices: [
        {
          message:
            messages.length === 1
              ? {
                  tool_calls: ["enter", "ctrl+private-key"].map((text, i) => ({
                    id: "keys" + i,
                    type: "function",
                    function: {
                      name: "desktop",
                      arguments: JSON.stringify({
                        steps: [{ action: "press", text }],
                      }),
                    },
                  })),
                }
              : { content: "OK" },
        },
      ],
    });
  }, errors);
  bot.done = () => {};
  await bot.ask("Select");
  assert.deepEqual(errors, []);
  assert.match(
    messages[1].find((m) => m.role === "tool").content,
    /Invalid press/,
  );
});
