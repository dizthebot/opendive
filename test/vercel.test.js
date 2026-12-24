const test = require("node:test");
const assert = require("node:assert/strict");
const { Vercel, CustomGateway, gatewayModels } = require("../app/vercel");
const {
  saveConfig,
  readKey,
  credentials,
  defaults,
} = require("../app/providers");
const { endpoint } = require("../app/local-services");

const gateway = "https://ai-gateway.vercel.sh/v1";
const speech = endpoint("whisper");
const json = (data) => Response.json(data);
const reply = (message) => json({ choices: [{ message }] });
const clip = "data:audio/wav;base64,YXVkaW8=";
const tool = (steps, id = "test-call") =>
  reply({
    role: "assistant",
    tool_calls: [
      {
        id,
        type: "function",
        function: { name: "desktop", arguments: JSON.stringify({ steps }) },
      },
    ],
  });
function client(request, overrides = {}) {
  return new Vercel(
    "gateway-only",
    {
      model: defaults.vercel,
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,AA==",
      act: assert.fail,
      error: assert.fail,
      done: assert.fail,
      ...overrides,
    },
    request,
  );
}

test("gateway saves and removes only its own credential, with an environment override", () => {
  const prefs = {
    provider: "vercel",
    key: "vck_example",
    preferences: "",
    model: "google/example",
  };
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s),
    decryptString: (b) => b.toString(),
  };
  const before = { secret: Buffer.from("other").toString("base64") };
  const config = saveConfig(before, prefs, storage, {});
  assert.equal(config.secret, before.secret);
  assert.equal(readKey("vercel", config, storage, {}), prefs.key);
  const env = { AI_GATEWAY_API_KEY: "ephemeral" };
  assert.equal(readKey("vercel", config, storage, env), "ephemeral");
  assert.deepEqual(credentials(config, env).vercel, {
    saved: true,
    env: "AI_GATEWAY_API_KEY",
  });
  assert.throws(
    () => saveConfig({}, { ...prefs, provider: "api" }, storage, {}),
    /Vercel/,
  );
  assert.throws(
    () => saveConfig({}, { ...prefs, key: "sk-or-other" }, storage, {}),
    /Vercel/,
  );
  const after = saveConfig(
    config,
    { ...prefs, key: "", remove: true },
    storage,
    {},
  );
  assert.equal(readKey("vercel", after, storage, {}), "");
  assert.equal(after.secret, before.secret);
});

test("public catalog filters out text-only, batch and non-tool models without sending a key", async () => {
  const model = {
    type: "language",
    modalities: { input: ["text", "image"], output: ["text"] },
    tags: ["tool-use"],
  };
  const list = await gatewayModels(async (url, init) => {
    assert.equal(url, gateway + "/models");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers, undefined);
    return json({
      data: [
        { ...model, id: "a/vision-batch" },
        { ...model, id: "b/nontool", supported_parameters: [] },
        {
          ...model,
          id: "c/text",
          modalities: { input: ["text"], output: ["text"] },
        },
        { ...model, id: "d/vision" },
        { ...model, id: "a/camera", supported_parameters: ["tools"] },
      ],
    });
  });
  assert.deepEqual(list, [{ id: "a/camera" }, { id: "d/vision" }]);
});

test("Whisper gets the audio, the gateway gets text and one fresh image after each action", async () => {
  let frames = 0;
  const events = [];
  const bot = client(
    async (url, options) => {
      assert.equal(options.redirect, "error");
      if (url === speech + "/health") return json({ status: "ok" });
      if (url === speech + "/inference") {
        assert.equal(options.headers, undefined);
        assert.equal(await options.body.get("file").text(), "audio");
        return json({ text: "Next page please." });
      }
      assert.equal(url, gateway + "/chat/completions");
      assert.equal(options.headers.Authorization, "Bearer gateway-only");
      assert(!options.body.includes("YXVkaW8="));
      assert(!options.body.includes("input_audio"));
      const { messages, model, tools } = JSON.parse(options.body);
      assert.equal(model, "google/gemini-4-neon-fast");
      assert.equal(tools[0].function.name, "desktop");
      assert.equal(messages.at(-1).content[1].image_url.url, "screen" + frames);
      if (frames === 1) {
        assert.equal(messages.at(-1).content[0].text, "Next page please");
        return tool([{ action: "scroll", dy: 600 }]);
      }
      assert.equal(messages.at(-2).tool_call_id, "test-call");
      assert(!options.body.includes("screen1"));
      return reply({ content: "Done" });
    },
    {
      frame: async () => "screen" + ++frames,
      act: async (steps) => {
        events.push(steps);
      },
      done: (answer) => events.push(answer),
    },
  );
  assert.equal(bot.rate, 16000);
  await bot.voiceReady();
  await bot.ask(null, clip);
  assert.deepEqual(events, [[{ action: "scroll", dy: 600 }], "Done"]);
  assert(!JSON.stringify(bot.history).includes("screen"));
});

test("spoken built-ins never take a screenshot or contact Vercel", async () => {
  const events = [];
  await client(
    async (url) => {
      assert.equal(url, speech + "/inference");
      return json({ text: "Scroll down." });
    },
    {
      frame: assert.fail,
      act: async (steps, local) => {
        events.push(steps, local);
      },
      done: () => {},
    },
  ).ask(null, clip);
  assert.deepEqual(events, [[{ action: "scroll", dy: 600 }], true]);
});

test("Stop cancels transcription and blocks tool calls that arrive after cancellation", async () => {
  for (const voice of [true, false]) {
    const bot = client(async (url, init) => {
      bot.interrupt();
      assert(init.signal.aborted);
      return voice
        ? json({ text: "Scroll down" })
        : tool([{ action: "scroll", dy: 600 }]);
    });
    await bot.ask(voice ? null : "Go to the end", voice ? clip : null);
  }
});

test("gateway failures surface actionable errors without falling back to another service", async () => {
  const errors = [];
  const callback = { error: (message) => errors.push(message) };
  for (const status of [401, 402, 429]) {
    await client(async () => ({ ok: false, status }), callback).ask(
      "What is this?",
    );
  }
  assert.equal(errors.length, 3);
  assert.match(errors[0], /Vercel AI Gateway API key/);
  assert.match(errors[1], /credits/);
  assert.match(errors[2], /rate limit/);
});

test("the gateway can correct a rejected scroll only with a fresh call ID", async () => {
  const scroll = { action: "scroll", dy: 600, x: 500, y: 500 };
  for (const id of ["corrected", "test-call"]) {
    const actions = [];
    const responses = [
      tool([{ ...scroll, dy: 9000 }]),
      tool([scroll], id),
      reply({ content: "Scrolled" }),
    ];
    const results = [];
    const outcomes = [];
    await client(
      async (url, options) => {
        assert.equal(url, gateway + "/chat/completions");
        const { messages } = JSON.parse(options.body);
        const result = messages.at(-2);
        if (result.role === "tool") results.push(result);
        return responses.shift();
      },
      {
        act: async (steps) => {
          actions.push(...steps);
          return "Scroll sent";
        },
        done: (answer) => outcomes.push(answer),
        error: (error) => outcomes.push(error),
      },
    ).ask("Show me more");
    assert.equal(results[0].tool_call_id, "test-call");
    assert.match(results[0].content, /No actions ran.*integer dy.*-3000.*3000/);
    assert.doesNotMatch(results[0].content, /9000/);
    if (id === "corrected") {
      assert.deepEqual(actions, [scroll]);
      assert.deepEqual(results[1], {
        role: "tool",
        tool_call_id: id,
        content: "Scroll sent",
      });
      assert.deepEqual(outcomes, ["Scrolled"]);
    } else {
      assert.equal(results.length, 1);
      assert.deepEqual(actions, []);
      assert.deepEqual(outcomes, ["Paused · Duplicate tool request."]);
    }
  }
});

test("a custom provider uses its own base URL and optional API key", async () => {
  const prefs = {
    provider: "custom",
    baseUrl: "https://gateway.example.com/compatible/v1/",
    key: "sk-gateway",
    model: "vision/model",
    preferences: "",
  };
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (key) => Buffer.from(key),
    decryptString: (secret) => secret.toString(),
  };
  const before = { gatewaySecret: "vercel-secret" };
  const config = saveConfig(before, prefs, storage, {});
  assert.equal(
    config.customBaseUrl,
    "https://gateway.example.com/compatible/v1",
  );
  assert.equal(config.gatewaySecret, before.gatewaySecret);
  assert.throws(
    () =>
      saveConfig(
        before,
        { ...prefs, baseUrl: "file:///tmp/model" },
        storage,
        {},
      ),
    /base URL/,
  );

  const local = saveConfig(
    config,
    { ...prefs, baseUrl: "http://127.0.0.1:8081/v1", key: "" },
    storage,
    {},
  );
  for (const saved of [config, local]) {
    const endpoint = saved.customBaseUrl + "/chat/completions";
    const answers = [];
    const bot = new CustomGateway(
      readKey("custom", saved, storage, {}),
      {
        model: saved.models.custom,
        baseUrl: saved.customBaseUrl,
        preferences: "",
        arm() {},
        cancel() {},
        status() {},
        frame: async () => "data:image/jpeg;base64,AA==",
        act: assert.fail,
        error: assert.fail,
        done: (answer) => answers.push(answer),
      },
      async (url, options) => {
        assert.equal(url, endpoint);
        assert.equal(options.redirect, "error");
        assert.equal(
          options.headers.Authorization,
          saved === config ? "Bearer sk-gateway" : undefined,
        );
        const { messages, model, tools } = JSON.parse(options.body);
        assert.equal(model, "vision/model");
        assert.equal(messages.at(-1).content[1].type, "image_url");
        assert.equal(tools[0].function.name, "desktop");
        return reply({ content: "Custom model response" });
      },
    );
    await bot.ask("What is on my screen?");
    assert.deepEqual(answers, ["Custom model response"]);
  }
});

test("OpenRouter routes Claude through local Whisper and keeps native voice separate", async () => {
  const { createAgent } = require("../app/agent");
  for (const audioEnabled of [false, undefined, true]) {
    const model = audioEnabled
      ? defaults.openrouter
      : "anthropic/claude-haiku-5.5";
    const calls = [];
    const agent = createAgent(
      "router-only",
      {},
      {
        provider: "openrouter",
        model,
        audioEnabled,
        preferences: "",
        arm() {},
        cancel() {},
        status() {},
        frame: async () => "screen",
        act: assert.fail,
        error: assert.fail,
        done: (t) => calls.push(t),
      },
    );
    agent.request = async (url, options) => {
      if (url === speech + "/health") return json({ status: "ok" });
      if (url === speech + "/inference") {
        assert.equal(options.headers, undefined);
        assert.equal(await options.body.get("file").text(), "audio");
        calls.push("local");
        return json({ text: "Describe the window." });
      }
      assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
      assert.equal(options.headers.Authorization, "Bearer router-only");
      assert.equal(JSON.parse(options.body).model, model);
      assert.equal(options.body.includes("input_audio"), !!audioEnabled);
      assert.equal(options.body.includes("YXVkaW8="), !!audioEnabled);
      if (!audioEnabled) assert.match(options.body, /Describe the window/);
      return reply({ content: "Done" });
    };
    assert.equal(agent.rate, audioEnabled ? 24000 : 16000);
    await agent.voiceReady();
    await agent.ask(null, clip);
    assert.deepEqual(calls, audioEnabled ? ["Done"] : ["local", "Done"]);
  }
});

test("an early gateway answer after a focus click keeps the draft pending and out of memory", async () => {
  const { Journal } = require("../app/tasks");
  const { turnOutcome } = require("../app/turn-result");
  const { nextStep } = require("../app/workspace");
  const journal = new Journal();
  const task = journal.start("vercel");
  const click = { action: "click", x: 100, y: 100 };
  const type = { action: "type", text: "private draft" };
  const responses = [
    tool([click, type], "batch"),
    tool([click], "refocus"),
    reply({ content: "Done" }),
  ];
  const hints = [],
    inputs = [];
  let result;
  const bot = client(
    async (_, options) => {
      hints.push(
        JSON.parse(options.body)
          .messages.at(-1)
          .content.filter((c) => c.type === "text")
          .map((c) => c.text)
          .join(" "),
      );
      return responses.shift();
    },
    {
      defer: (steps) => journal.defer(steps),
      observe: () => {
        journal.observation()?.();
        return nextStep(task);
      },
      act: async (steps) => {
        const start = task.steps.length;
        for (const s of steps) {
          inputs.push(s);
          journal.step(s).state = "Sent";
        }
        journal.checkpoint(task, start, steps);
      },
      done: () => {
        result = turnOutcome(task, false);
        return result.accepted;
      },
    },
  );
  await bot.ask("Fill in the draft");
  assert.deepEqual(inputs, [click]);
  assert.match(hints[1], /Not executed.*click, type/);
  assert.match(hints[2], /Not executed in the previous plan: type\./);
  assert.doesNotMatch(hints[2], /private draft/);
  assert.equal(result.status, "Check result");
  assert.deepEqual(bot.history, []);
});

test("a gateway ending after selecting a moved target cannot put an unverified Done into history", async () => {
  const { Journal } = require("../app/tasks");
  const { turnOutcome } = require("../app/turn-result");
  const { nextStep } = require("../app/workspace");
  const j = new Journal();
  const task = j.start("vercel");
  const click = { action: "click", x: 100, y: 100 };
  const responses = [
    tool([click], "moved"),
    tool([{ action: "wait" }], "wait"),
    tool([{ ...click, y: 320 }], "select"),
    reply({ content: "Done" }),
  ];
  const states = ["Replanning", "Waited", "Sent"];
  let result;
  const bot = client(async () => responses.shift(), {
    observe: () => {
      j.observation()?.();
      return nextStep(task);
    },
    act: async (steps) => {
      const start = task.steps.length;
      const entry = j.step(steps[0]);
      entry.state = states.shift();
      if (entry.state === "Sent") entry.observedChange = true;
      j.checkpoint(task, start, steps);
    },
    done: () => {
      result = turnOutcome(task, false);
      return result.accepted;
    },
  });
  await bot.ask(
    "Select Release, set it to Ready and read the confirmation code",
  );
  assert.equal(responses.length, 0);
  assert.equal(task.remaining, undefined);
  assert.equal(result.status, "Check result");
  assert.deepEqual(bot.history, []);
});

test("one fresh decision can finish a moved target without replaying the selection", async () => {
  const { Journal, Recovery } = require("../app/tasks");
  const { reviewCompletion, turnOutcome } = require("../app/turn-result");
  const journal = new Journal(),
    recovery = new Recovery(),
    task = journal.start("vercel");
  const goal = "Select the project and apply the requested change";
  const click = (y) => ({ action: "click", x: 100, y });
  const replies = [
    tool([click(10)], "stale"),
    tool([click(200)], "select"),
    reply({ content: "premature answer" }),
    tool([click(300)], "apply"),
    reply({ content: "final answer" }),
  ];
  let frames = 0;
  const effects = [],
    answers = [];
  const bot = client(
    async (_, options) => {
      const { messages } = JSON.parse(options.body);
      assert.doesNotMatch(options.body, /premature answer/);
      if (replies.length === 2) {
        assert.match(messages.at(-1).content[0].text, /distinct safe action/);
        assert.match(messages.at(-1).content.at(-1).image_url.url, /frame4$/);
        assert.throws(() => recovery.assertFresh(click(200)), {
          code: "ALREADY_SENT",
        });
      }
      return replies.shift();
    },
    {
      frame: async () => "data:image/jpeg;base64,frame" + ++frames,
      observe: () => journal.observation()?.(),
      reviewCompletion: () => reviewCompletion(task, goal, recovery),
      act: async ([step]) => {
        const start = task.steps.length;
        const entry = journal.step(step);
        if (!start) entry.state = "Replanning";
        else {
          recovery.assertFresh(step);
          recovery.remember(entry, step);
          effects.push(step.y);
          entry.state = "Sent";
        }
        journal.checkpoint(task, start, [step]);
      },
      done: (answer) => {
        answers.push(answer);
        return turnOutcome(task, false).accepted;
      },
    },
  );
  await bot.ask(goal);
  assert.deepEqual(effects, [200, 300]);
  assert.deepEqual(answers, ["final answer"]);
  assert.equal(frames, 5);
  assert.equal(task.reviewed, true);
  assert.deepEqual(bot.history, []);
});
