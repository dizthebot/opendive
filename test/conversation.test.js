const test = require("node:test");
const assert = require("node:assert/strict");
const { conversation } = require("../app/conversation");
const { CustomGateway } = require("../app/vercel");
const LocalVision = require("../app/local-vision");

const prior = [
  { role: "user", content: "Compare a ferry and a train." },
  { role: "assistant", content: "The train is faster." },
];
const question = "No, I meant the ferry. Why is it slower?";

function setup(Client, request, extra = {}) {
  const frames = [],
    actions = [],
    answers = [],
    errors = [],
    hints = [];
  const client = new Client(
    "",
    {
      baseUrl: "https://gateway.example.com/v1",
      model: "sample:vision",
      preferences: "Answer in French.",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => {
        frames.push("capture");
        return "data:image/jpeg;base64,AA==";
      },
      observe: async () => {
        hints.push("read");
        return "Unrelated banner";
      },
      act: async (steps) => actions.push(steps),
      done: (t) => answers.push(t),
      error: (t) => errors.push(t),
      ...extra,
    },
    request,
  );
  return { client, frames, actions, answers, errors, hints };
}
const reply = (message) => Response.json({ choices: [{ message }] });

test("only explicit follow-ups with history take the conversation path", () => {
  for (const text of [
    "What did I just ask?",
    "Which one did you recommend?",
    "Do you remember what we discussed?",
    "Why did you misunderstand me?",
    "That’s not what I meant.",
    question,
  ]) {
    assert.equal(conversation(text, [], ""), undefined);
    assert.deepEqual(conversation(text, prior, "").slice(1), [
      ...prior,
      { role: "user", content: text },
    ]);
  }
  for (const text of [
    "Which one?",
    "Where is the ferry?",
    "What did I say about this screen?",
    "No, I meant the second button.",
    "No, I meant the ferry. Click it.",
    "What did I ask? Open the calendar.",
    "Explain this diagram.",
    "No, I meant the error on the left.",
  ])
    assert.equal(conversation(text, prior, ""), undefined, text);
});

test("a spoken correction uses the last exchange, then a visual request gets a fresh observation", async () => {
  const requests = [];
  const f = setup(CustomGateway, async (url, options) => {
    if (url.endsWith("/health")) return Response.json({ status: "ok" });
    if (url.endsWith("/inference")) return Response.json({ text: question });
    requests.push(JSON.parse(options.body));
    return reply({
      content: [
        prior[1].content,
        "It makes more stops.",
        "The heading is Tours.",
      ][requests.length - 1],
    });
  });
  await f.client.ask(prior[0].content);
  await f.client.ask(null, "data:audio/wav;base64,YXVkaW8=");
  await f.client.ask("Read the page heading.");
  assert.deepEqual(f.errors, []);
  assert.equal(requests.length, 3);
  const turn = requests[1];
  assert.deepEqual(turn.messages.slice(1), [
    ...prior,
    { role: "user", content: "No, I meant the ferry. Why is it slower" },
  ]);
  assert.match(turn.messages[0].content, /Answer in French/);
  assert.equal("tools" in turn, false);
  assert.doesNotMatch(
    JSON.stringify(turn),
    /image_url|Unrelated banner|input_audio/,
  );
  assert.equal(f.frames.length, 2);
  assert.equal(f.hints.length, 2);
  assert.equal(requests[2].tools[0].function.name, "desktop");
  assert.equal(requests[2].messages.at(-1).content.at(-1).type, "image_url");
  assert.equal(requests[2].messages.at(-2).content, "It makes more stops.");
  assert.deepEqual(f.actions, []);
});

test("a tool response to a discussion cannot dispatch input", async () => {
  const f = setup(CustomGateway, async () =>
    reply({
      role: "assistant",
      tool_calls: [
        {
          type: "function",
          id: "unexpected",
          function: {
            name: "desktop",
            arguments: JSON.stringify({ steps: [{ action: "wait" }] }),
          },
        },
      ],
    }),
  );
  f.client.history = prior.slice();
  await f.client.ask(question);
  assert.deepEqual(f.errors, ["Unsupported tool request."]);
  assert.deepEqual([f.frames, f.actions, f.answers], [[], [], []]);
});

test("a superseded answer cannot overwrite a newer one", async () => {
  const pending = Promise.withResolvers();
  let count = 0;
  const f = setup(CustomGateway, async () =>
    ++count === 1 ? pending.promise : reply({ content: "New answer" }),
  );
  f.client.history = prior.slice();
  const old = f.client.ask(question);
  await f.client.ask("What did I ask?");
  pending.resolve(reply({ content: "Late answer" }));
  await old;
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.answers, ["New answer"]);
  assert.equal(f.client.history.at(-1).content, "New answer");
  assert.equal(f.client.history.length, 4);
});

test("Ollama and Studio still check the model and return ordinary text without action parsing", async () => {
  for (const provider of ["ollama", "studio"]) {
    const calls = [];
    const f = setup(
      LocalVision,
      async (url, options) => {
        calls.push(url);
        if (url.endsWith("/api/show"))
          return Response.json({ capabilities: ["vision"] });
        if (url.endsWith("/v1/models"))
          return Response.json({
            data: [{ owned_by: "monstarx-studio", id: "sample:vision" }],
          });
        const body = JSON.parse(options.body);
        assert.equal("format" in body, false);
        assert.deepEqual(body.messages.slice(1), [
          ...prior,
          { role: "user", content: question },
        ]);
        const message = { content: "The ferry crosses the bay." };
        return provider === "studio"
          ? reply(message)
          : Response.json({ done: true, message });
      },
      { provider },
    );
    f.client.history = prior.slice();
    await f.client.ask(question);
    assert.equal(calls.length, 2);
    assert.deepEqual(f.errors, []);
    assert.deepEqual(f.answers, ["The ferry crosses the bay."]);
    assert.deepEqual([f.frames, f.actions, f.hints], [[], [], []]);
  }
});

for (const provider of ["custom", "ollama"]) {
  test(
    provider +
      " passes only completed turns to the next provider request after interruption",
    async () => {
      const started = Promise.withResolvers(),
        late = Promise.withResolvers(),
        calls = [];
      const local = provider === "ollama";
      const f = setup(
        local ? LocalVision : CustomGateway,
        async (url, options) => {
          if (url.endsWith("/api/show"))
            return Response.json({ capabilities: ["vision"] });
          calls.push(JSON.parse(options.body).messages);
          if (calls.length === 1) {
            started.resolve();
            return late.promise;
          }
          const answer = calls.length === 2 ? "1. Ferry 2. Train" : "Train";
          return local
            ? Response.json({
                done: true,
                message: { content: JSON.stringify({ answer, steps: [] }) },
              })
            : reply({ content: answer });
        },
        { provider },
      );
      const old = f.client.ask("Archive the old itinerary");
      await started.promise;
      f.client.interrupt();
      await f.client.ask("List travel options");
      const steps = [{ action: "click", x: 100, y: 100 }];
      late.resolve(
        local
          ? Response.json({
              done: true,
              message: { content: JSON.stringify({ answer: "Late", steps }) },
            })
          : reply({
              tool_calls: [
                {
                  id: "old",
                  type: "function",
                  function: {
                    name: "desktop",
                    arguments: JSON.stringify({ steps }),
                  },
                },
              ],
            }),
      );
      await old;
      await f.client.ask("Which is the second one?");
      assert.deepEqual(f.errors, []);
      assert.deepEqual(f.actions, []);
      assert.deepEqual(f.answers, ["1. Ferry 2. Train", "Train"]);
      assert.deepEqual(calls[2].slice(1, -1), [
        { role: "user", content: "List travel options" },
        { role: "assistant", content: "1. Ferry 2. Train" },
      ]);
      assert.doesNotMatch(JSON.stringify(calls[2]), /Archive the old|Late/);
      f.client.close();
      assert.deepEqual(f.client.history, []);
    },
  );
}
test("a rejected success cannot contaminate the next request", async () => {
  const f = setup(
    CustomGateway,
    async () => reply({ content: "Successfully sent" }),
    { done: () => false },
  );
  await f.client.ask("Send the draft");
  assert.deepEqual(f.client.history, []);
});

test("a voice list grounds a typed choice against fresh rows and expires on window change", async () => {
  let scope = 1;
  const calls = [];
  const f = setup(
    CustomGateway,
    async (url, options) => {
      if (url.endsWith("/health")) return Response.json({ status: "ok" });
      if (url.endsWith("/inference"))
        return Response.json({ text: "List the trips" });
      const { messages } = JSON.parse(options.body);
      calls.push(messages);
      if (calls.length === 1) return reply({ content: "1. Lyon 2. Brest" });
      if (calls.length === 2) {
        assert.match(messages[0].content, /identity/);
        assert.equal(messages.at(-2).content, "1. Lyon 2. Brest");
        assert.match(
          JSON.stringify(messages.at(-1)),
          /Brest first, Lyon second/,
        );
        return reply({ content: "Brest" });
      }
      assert.doesNotMatch(
        JSON.stringify(messages),
        /Brest|Lyon|List the trips/,
      );
      return reply({ content: "Which trip?" });
    },
    {
      contextScope: () => scope,
      observe: async () =>
        [
          "Lyon first, Brest second",
          "Brest first, Lyon second",
          "Other window",
        ][calls.length],
    },
  );
  await f.client.ask(null, "data:audio/wav;base64,YXVkaW8=");
  await f.client.ask("Summarize the second one");
  scope++;
  await f.client.ask("Summarize the second one");
  assert.deepEqual(f.answers, ["1. Lyon 2. Brest", "Brest", "Which trip?"]);
  assert.deepEqual(f.actions, []);
  assert.equal(f.frames.length, 3);
  assert.deepEqual(f.errors, []);
  f.client.close();
});
