const test = require("node:test");
const assert = require("node:assert/strict");
const ChatCompletions = require("../app/chat-completions");
const { VoiceQueue } = require("../app/voice-queue");

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeClient(recognize, request) {
  const answers = [];
  const statuses = [];
  const partials = [];
  const cancelled = [];
  class TestProvider extends ChatCompletions {
    static label = "Test";
    static endpoint = "https://example.invalid/v1/chat/completions";
    static rate = 16000;
  }
  const client = new TestProvider(
    "test-key",
    {
      model: "test-model",
      preferences: "",
      language: "en",
      arm() {},
      cancel: () => cancelled.push(true),
      frame: async () => "data:image/jpeg;base64,AA==",
      status: (text) => statuses.push(text),
      partial: (text) => partials.push(text),
      done: (text) => answers.push(text),
      error: (err) => {
        throw Error(err);
      },
    },
    request,
  );
  client.speech.useLocalTranscription(recognize);
  return { client, answers, statuses, partials, cancelled };
}

function responseOf(text) {
  return new Response(
    JSON.stringify({
      choices: [{ message: { role: "assistant", content: text } }],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

test("VoiceQueue coalesces consecutive segments and enforces maxSegments", async () => {
  const queue = new VoiceQueue(2);
  const first = deferred();
  const second = deferred();
  const turn1 = new AbortController();
  const turn2 = new AbortController();

  assert.equal(queue.canCoalesce(), false);
  queue.enqueue(() => first.promise);
  assert.equal(queue.canCoalesce(), true);
  const draining1 = queue.drain(turn1.signal);

  // Simulate user continuing to speak before segment 1 finishes transcribing.
  turn1.abort();
  assert.equal(await draining1, null);

  queue.enqueue(() => second.promise);
  assert.equal(queue.canCoalesce(), false);
  const draining2 = queue.drain(turn2.signal);

  first.resolve("Open the browser");
  second.resolve("and click Save");
  assert.equal(await draining2, "Open the browser and click Save");
  assert.equal(queue.canCoalesce(), false);
});

test("ChatCompletions pipelines two voice segments into one model prompt", async () => {
  const d1 = deferred();
  const d2 = deferred();
  const signals = [];
  const prompts = [];
  let call = 0;

  const { client, answers, cancelled } = makeClient(
    (_wav, signal) => {
      signals.push(signal);
      return ++call === 1 ? d1.promise : d2.promise;
    },
    async (_url, { body }) => {
      const parsed = JSON.parse(body);
      prompts.push(parsed.messages.at(-1).content[0].text);
      return responseOf("Done");
    },
  );

  const p1 = client.ask(null, "data:audio/wav;base64,AA==");
  await new Promise(setImmediate);

  // User resumes speaking while segment 1 is still transcribing.
  assert.equal(client.continueUtterance(), true);
  assert.equal(cancelled.length, 0);
  assert.equal(signals[0].aborted, false);

  const p2 = client.ask(null, "data:audio/wav;base64,AQ==");
  await new Promise(setImmediate);

  d1.resolve("Fill the name field");
  d2.resolve("with Eric Nunes");
  await Promise.all([p1, p2]);

  assert.deepEqual(prompts, ["Fill the name field with Eric Nunes"]);
  assert.deepEqual(answers, ["Done"]);
});

test("interrupt and close abort all queued voice segments and never call the model", async () => {
  const signals = [];
  let modelCalls = 0;

  const { client } = makeClient(
    (_wav, signal) => {
      signals.push(signal);
      return new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      );
    },
    async () => {
      modelCalls++;
      return responseOf("Should not run");
    },
  );

  const p1 = client.ask(null, "data:audio/wav;base64,AA==");
  await new Promise(setImmediate);
  assert.equal(client.continueUtterance(), true);
  const p2 = client.ask(null, "data:audio/wav;base64,AQ==");
  await new Promise(setImmediate);

  client.interrupt();
  await Promise.all([p1, p2]);

  assert.equal(signals.length, 2);
  assert.equal(signals[0].aborted, true);
  assert.equal(signals[1].aborted, true);
  assert.equal(modelCalls, 0);
});

test("does not coalesce after transcription has already dispatched to the model", async () => {
  const modelDeferred = deferred();
  const prompts = [];
  let call = 0;

  const { client } = makeClient(
    async () => (++call === 1 ? "first command" : "second command"),
    async (_url, { body }) => {
      const parsed = JSON.parse(body);
      prompts.push(parsed.messages.at(-1).content[0].text);
      return call === 1 ? modelDeferred.promise : responseOf("Second done");
    },
  );

  const p1 = client.ask(null, "data:audio/wav;base64,AA==");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(client.continueUtterance(), false);

  const p2 = client.ask(null, "data:audio/wav;base64,AQ==");
  modelDeferred.resolve(responseOf("First done"));
  await Promise.all([p1, p2]);

  assert.deepEqual(prompts, ["first command", "second command"]);
});

test("typed command clears any pending voice segment before calling the model", async () => {
  const signals = [];
  const prompts = [];

  const { client, answers } = makeClient(
    (_wav, signal) => {
      signals.push(signal);
      return new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      );
    },
    async (_url, { body }) => {
      const parsed = JSON.parse(body);
      prompts.push(parsed.messages.at(-1).content[0].text);
      return responseOf("Typed done");
    },
  );

  const voiceTurn = client.ask(null, "data:audio/wav;base64,AA==");
  await new Promise(setImmediate);

  const typedTurn = client.ask("typed command");
  await Promise.all([voiceTurn, typedTurn]);

  assert.equal(signals.length, 1);
  assert.equal(signals[0].aborted, true);
  assert.deepEqual(prompts, ["typed command"]);
  assert.deepEqual(answers, ["Typed done"]);
});
