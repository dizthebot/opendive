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

test("VoiceQueue preserves the spoken order when the last segment finishes first", async () => {
  const queue = new VoiceQueue(2);
  const first = deferred();
  const second = deferred();
  assert.equal(queue.resume(), false);
  const draining1 = queue.collect(() => first.promise);
  assert.equal(queue.resume(), true);
  assert.equal(await draining1, null);
  const draining2 = queue.collect(() => second.promise);
  assert.equal(queue.full, true);
  second.resolve("and click Save");
  first.resolve("Open the browser");
  assert.equal(await draining2, "Open the browser and click Save");
  assert.equal(queue.resume(), false);
});

test("an empty or missing part cannot turn the rest into a standalone action", async () => {
  for (const pair of [
    ["", "scroll down"],
    ["send the message", "  "],
  ]) {
    const queue = new VoiceQueue();
    const previous = queue.collect(() => pair[0]);
    assert(queue.resume());
    assert.equal(await queue.collect(() => pair[1]), "");
    assert.equal(await previous, null);
    assert.equal(await queue.collect(() => "next"), "next");
  }
});

test("a failed transcription aborts the other clip and leaves the next request independent", async () => {
  const queue = new VoiceQueue();
  const first = deferred();
  const previous = queue.collect(() => first.promise);
  assert(queue.resume());
  const pending = new AbortController();
  const latest = queue.collect(() => new Promise(() => {}), pending);
  first.reject(Error("Whisper failed"));
  await assert.rejects(latest, /Whisper failed/);
  assert.equal(await previous, null);
  assert(pending.signal.aborted);
  assert.equal(await queue.collect(() => "new request"), "new request");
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
  assert.equal(client.speech.queue.resume(), true);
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

for (const cancel of ["interrupt", "close"]) {
  test(
    cancel + " aborts all queued voice segments and never calls the model",
    async () => {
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
      assert.equal(client.speech.queue.resume(), true);
      const p2 = client.ask(null, "data:audio/wav;base64,AQ==");
      await new Promise(setImmediate);

      client[cancel]();
      await Promise.all([p1, p2]);

      assert.equal(signals.length, 2);
      assert.equal(signals[0].aborted, true);
      assert.equal(signals[1].aborted, true);
      assert.equal(modelCalls, 0);
    },
  );
}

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
  await new Promise(setImmediate);
  assert.equal(client.speech.queue.resume(), false);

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
