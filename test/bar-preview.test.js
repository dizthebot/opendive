const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

function loadBar(options = {}) {
  const elements = new Map();
  const sent = [];
  let emit;
  function element(id, extra = {}) {
    const classes = new Set();
    return {
      id,
      value: "",
      placeholder: "",
      textContent: "",
      hidden: false,
      children: [],
      style: {},
      offsetHeight: 0,
      getBoundingClientRect: () => ({ height: 84 }),
      scrollHeight: 0,
      clientHeight: 0,
      scrollTop: 0,
      classList: {
        toggle(name, on) {
          if (on) classes.add(name);
          else classes.delete(name);
        },
        contains: (name) => classes.has(name),
      },
      contains(node) {
        return node === this;
      },
      setAttribute(name, value) {
        this[name] = value;
      },
      removeAttribute(name) {
        delete this[name];
      },
      addEventListener() {},
      focus() {},
      ...extra,
    };
  }
  const prompt = element("prompt", { placeholder: "Ask OpenDive…" });
  elements.set("prompt", prompt);
  for (const id of [
    "answer",
    "go",
    "stop",
    "state",
    "identity",
    "approval",
    "response",
    "dismiss",
    "command",
    "settings",
    "back",
  ]) {
    elements.set(
      id,
      element(id, {
        hidden: [
          "identity",
          "approval",
          "response",
          "stop",
          "settings",
        ].includes(id),
      }),
    );
  }
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element(id));
      return elements.get(id);
    },
    querySelector: () => element("main"),
    createElement: (tag) =>
      element(tag, {
        muted: false,
        ...(tag === "video"
          ? {
              videoWidth: options.videoWidth ?? 1920,
              videoHeight: options.videoHeight ?? 1080,
            }
          : {}),
        play: options.play || (async () => {}),
        getContext: () => ({ drawImage() {} }),
        toDataURL: () => "data:",
      }),
    onkeydown: null,
  };
  const stream = {
    getAudioTracks: () => [{ onended: null }],
    getTracks: () => [],
  };
  class AudioContext {
    constructor() {
      this.audioWorklet = { addModule: async () => {} };
      this.destination = {};
    }
    createMediaStreamSource() {
      return { connect: () => ({ connect: () => ({}) }) };
    }
    async resume() {}
    async close() {}
  }
  class AudioWorkletNode {
    constructor() {
      this.port = {};
      sandbox.processor = this;
    }
  }
  const sandbox = {
    companion: { paint() {}, sync() {}, render() {}, reset() {} },
    performance,
    setTimeout: options.setTimeout || (() => 0),
    clearTimeout,
    document,
    ResizeObserver: class {
      observe() {}
    },
    navigator: {
      mediaDevices: {
        getUserMedia: options.getUserMedia || (async () => stream),
        getDisplayMedia: options.getDisplayMedia || (async () => stream),
      },
    },
    modelMode: require("../app/model-mode").modelMode,
    ReplyAudio: require("../app/speaker"),
    AudioContext,
    AudioWorkletNode,
    dive: {
      send: (...args) => sent.push(args),
      invoke:
        options.invoke ||
        (async (name) =>
          name === "voice" ? { rate: 24000, capture: false } : {}),
      on: (name, fn) => {
        if (name === "ui") emit = fn;
      },
    },
    prefs: {
      onboarded: true,
      wayland: false,
      provider: "chatgpt",
      ...options.prefs,
    },
    getComputedStyle: () => ({ marginTop: "0", marginBottom: "0" }),
    tr: (text) => text,
    renderReply(root, value) {
      root.textContent = value;
    },
    displayModel() {},
    openSettings() {},
  };
  const source = fs.readFileSync(
    path.join(__dirname, "..", "app", "bar.js"),
    "utf8",
  );
  vm.runInNewContext(source, sandbox, { filename: "bar.js" });
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "..", "app", "activity.js"), "utf8"),
    sandbox,
    { filename: "activity.js" },
  );
  return {
    elements,
    processor: () => sandbox.processor,
    escape: () => document.onkeydown({ key: "Escape" }),
    micBands: sandbox.micBands,
    sent,
    ui: (name, data) => emit(name, data),
    showApprovalReset: sandbox.showApprovalReset,
    submit: () => elements.get("command").onsubmit({ preventDefault() {} }),
  };
}
test("the bar distinguishes live sharing from snapshots while speaking and stops on Escape", async () => {
  for (const provider of [
    "gemini",
    "routerlive",
    "minicpm",
    "chatgpt",
    "api",
  ]) {
    const { elements, ui, submit, sent, escape } = loadBar({
      prefs: {
        provider,
        liveModels: { gemini: ["model"], routerlive: ["model"] },
      },
    });
    await submit();
    await ui("narrate", { pending: true });
    assert.equal(elements.get("sharing").hidden, false);
    assert.match(
      elements.get("sharingMode").textContent,
      ["chatgpt", "api"].includes(provider) ? /Snapshots/ : /Live screen/,
    );
    const description = elements.get("go")["aria-description"];
    assert.match(
      description,
      provider === "chatgpt" ? /Audio clips/ : /Streaming microphone/,
    );
    assert.equal(description, elements.get("sharing").title);
    escape();
    assert.equal(sent.at(-1)[0], "stop");
    await ui("reset");
    assert.equal(elements.get("go")["aria-description"], undefined);
    assert.equal(elements.get("sharing").hidden, true);
  }
});
test("the microphone reports real audio readiness and stops on an invalid frame", async () => {
  const { elements, submit, sent, processor } = loadBar();
  await submit();
  assert.equal(elements.get("state").textContent, "Starting mic…");
  processor().port.onmessage({ data: new ArrayBuffer(960) });
  assert.equal(elements.get("state").textContent, "Listening");
  processor().port.onmessage({ data: new ArrayBuffer(2) });
  assert.deepEqual(sent.at(-1), ["stop", "microphone"]);
  assert.equal(elements.get("sharing").hidden, true);
});
test("the microphone display follows speech frequencies and rests in silence", () => {
  const { micBands } = loadBar();
  for (const rate of [16000, 24000, 48000]) {
    const bins = new Uint8Array(256);
    assert.deepEqual([...micBands(bins, 512, rate)], Array(5).fill(0.14));
    bins[Math.round((600 * 512) / rate)] = 255;
    assert.deepEqual(
      [...micBands(bins, 512, rate)],
      [0.14, 0.14, 1, 0.14, 0.14],
    );
  }
});

test("a late Whisper refresh cannot reopen a dismissed message or overwrite a new turn", async () => {
  for (const dismiss of [false, true]) {
    const check = Promise.withResolvers();
    const { elements, ui } = loadBar({ invoke: () => check.promise });
    await ui("whisperUnavailable", "Offline");
    const pending = elements.get("whisperCheck").onclick();
    if (dismiss) elements.get("dismiss").onclick();
    else await ui("status", "New reply");
    check.resolve("Still offline");
    await pending;
    assert.equal(
      elements.get("answer").textContent,
      dismiss ? "" : "New reply",
    );
    assert(elements.get("whisperHelp").hidden);
  }
});

test("a pending Whisper check cannot replace the approval reset notice", async () => {
  const check = Promise.withResolvers();
  const { elements, ui, showApprovalReset } = loadBar({
    invoke: () => check.promise,
  });
  await ui("whisperUnavailable", "Offline");
  const pending = elements.get("whisperCheck").onclick();
  showApprovalReset("never", "all");
  check.resolve("Still offline");
  await pending;
  assert.match(elements.get("answer").textContent, /Connection changed/);
  assert(elements.get("whisperHelp").hidden);
});

test("tell the user when a connection change resets their approval choice", () => {
  const { elements, showApprovalReset } = loadBar();
  const answer = elements.get("answer");
  showApprovalReset("all", "all");
  showApprovalReset("never", "never");
  assert.equal(answer.textContent, "");
  for (const mode of ["clicks", "never"]) {
    answer.textContent = "";
    showApprovalReset(mode, "all");
    assert.match(
      answer.textContent,
      /Connection changed.*Ask for sensitive actions/,
    );
    assert.equal(elements.get("response").hidden, false);
  }
});

test("the approval notice survives voice updates and clears on dismissal or Stop", async () => {
  const { elements, ui, submit } = loadBar();
  const approval = elements.get("approval");
  const response = elements.get("response");
  elements.get("identity").hidden = false;
  await submit();
  await ui("status", "click…");
  assert.equal(response.hidden, false);
  await ui("review", true);
  await ui("status", "Listening…");
  await ui("busy", false);
  assert.equal(approval.hidden, false);
  assert.equal(response.hidden, true);
  assert.equal(elements.get("stop").hidden, false);
  await ui("review", false);
  assert.equal(approval.hidden, true);
  assert.equal(response.hidden, true);
  await ui("status", "Done");
  assert.equal(response.hidden, false);
  await ui("review", true);
  await ui("reset");
  assert.equal(approval.hidden, true);
});

test("spoken preview stays out of the input draft and submitting it ends voice", async () => {
  const { elements, sent, ui, submit } = loadBar();
  const input = elements.get("prompt");
  const go = elements.get("go");
  await submit();
  assert.equal(go.title, "End voice");
  await ui("partial", "open discord");
  assert.equal(input.value, "");
  assert.equal(input.placeholder, "open discord");
  assert.equal(go.title, "End voice");
  assert(!go.classList.contains("text"));
  await ui("partial", "open discord please");
  assert.equal(input.value, "");
  assert.equal(input.placeholder, "open discord please");
  await submit();
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], "stop");
});

test("voice transcription uses the existing line until an actual reply arrives", async () => {
  const { elements, ui, submit } = loadBar();
  elements.get("identity").hidden = false;
  await submit();
  await ui("busy", true);
  await ui("status", "Transcribing locally…");
  assert.equal(elements.get("state").textContent, "Transcribing locally…");
  assert(elements.get("response").hidden);
  await ui("partial", "ouvre\n  mon document");
  assert.equal(elements.get("prompt").placeholder, "ouvre mon document");
  await ui("status", "Thinking…");
  assert(elements.get("response").hidden);
  await ui("previewReply", "Here it is");
  assert(!elements.get("response").hidden);
  await ui("busy", false);
  assert.equal(elements.get("prompt").placeholder, "Ask OpenDive…");
});

test("a typed draft survives partial and final previews and submits as typed", async () => {
  const { elements, sent, ui, submit } = loadBar();
  const input = elements.get("prompt");
  await submit();
  input.value = "my draft";
  input.oninput?.();
  await ui("partial", "click save");
  await ui("partial", "click save now");
  assert.equal(input.value, "my draft");
  assert(elements.get("go").classList.contains("text"));
  await submit();
  assert.deepEqual(sent, [["command", "my draft"]]);
  assert.equal(input.placeholder, "Ask OpenDive…");
});

test("a second press while voice connects opens no extra microphone", async () => {
  let resolveVoice;
  const connecting = new Promise((resolve) => (resolveVoice = resolve));
  let opened = 0;
  let stopped = 0;
  const { sent, ui, submit } = loadBar({
    invoke: (name) => (name === "voice" ? connecting : Promise.resolve({})),
    getUserMedia: async () => {
      opened++;
      const track = { stop: () => stopped++ };
      return { getAudioTracks: () => [track], getTracks: () => [track] };
    },
  });
  const first = submit();
  const second = submit();
  resolveVoice({ rate: 24000, capture: false });
  await Promise.all([first, second]);
  assert.equal(opened, 1);
  assert.deepEqual(sent, []);
  await ui("reset");
  assert.equal(stopped, 1);
});

test("a failed screen open is not reused by the next frame request", async () => {
  let calls = 0;
  const { sent, ui } = loadBar({
    getDisplayMedia: async () => {
      calls++;
      if (calls === 1) throw Error("Could not start video source");
      return { getTracks: () => [], getVideoTracks: () => [{}] };
    },
  });
  await ui("media", { id: 1, kind: "frame" });
  await ui("cancel");
  await ui("media", { id: 2, kind: "frame" });
  assert.equal(calls, 2);
  assert.equal(sent[0][3], "Could not start video source");
  assert.equal(sent[1][3], undefined);
});

test("an open screen stream without an image cannot pass an access check", async () => {
  const { sent, ui } = loadBar({
    videoWidth: 0,
    videoHeight: 0,
    getDisplayMedia: async () => ({
      getTracks: () => [],
      getVideoTracks: () => [{}],
    }),
  });
  await ui("media", { id: 1, kind: "frame" });
  assert.equal(sent[0][3], "No screen image from the desktop.");
});

test("a failed video start releases its own stream without stopping a later one", async () => {
  for (const stale of [false, true]) {
    const stopped = [];
    let fail,
      calls = 0;
    const started = Promise.withResolvers();
    const { ui } = loadBar({
      getDisplayMedia: async () => {
        const id = ++calls;
        return {
          getVideoTracks: () => [{}],
          getTracks: () => [{ stop: () => stopped.push(id) }],
        };
      },
      play: async () => {
        if (calls === 1) {
          started.resolve();
          await new Promise((_, reject) => {
            fail = reject;
          });
        }
      },
    });
    const first = ui("media", { id: 1, kind: "frame" });
    await started.promise;
    if (stale) {
      await ui("reset");
      await ui("media", { id: 2, kind: "frame" });
    }
    fail(Error("play failed"));
    await first;
    assert.deepEqual(stopped, [1]);
    await ui("media", { id: 3, kind: "frame" });
    assert.equal(calls, 2);
    await ui("reset");
    assert.deepEqual(stopped, [1, 2]);
  }
});

test("empty voice previews and completed turns restore the prompt without erasing a draft", async () => {
  const { elements, ui, submit } = loadBar();
  const input = elements.get("prompt");
  input.value = "  ";
  await submit();
  assert.equal(input.value, "");
  await ui("partial", "   ");
  assert.equal(input.placeholder, "Ask OpenDive…");
  await ui("partial", "find receipts");
  input.value = "my draft";
  await ui("busy", false);
  assert.equal(input.placeholder, "Ask OpenDive…");
  assert.equal(input.value, "my draft");
  input.value = " ";
  await ui("reset");
  assert.equal(input.value, "");
});

test("Continue sends one ticket, leaves the draft alone and honors dismissal", async () => {
  const { elements, sent, ui } = loadBar();
  await ui("status", "Inspect the draft");
  await ui("continueTask", 9);
  const button = elements.get("continueTask");
  assert.equal(button.hidden, false);
  elements.get("prompt").value = "other request";
  button.onclick();
  button.onclick();
  assert.equal(button.hidden, true);
  assert.equal(elements.get("prompt").value, "other request");
  await ui("continueTask", 10);
  elements.get("dismiss").onclick();
  assert.deepEqual(
    sent.filter(([name]) => name === "continueTask"),
    [
      ["continueTask", 9, true],
      ["continueTask", 10, false],
    ],
  );
});

test("typed requests show the phase once and keep streamed replies visible", async () => {
  const { elements, ui } = loadBar();
  elements.get("identity").hidden = false;
  await ui("busy", true);
  await ui("status", "Thinking…");
  assert.equal(elements.get("state").textContent, "Thinking…");
  assert.equal(elements.get("response").hidden, true);
  await ui("previewReply", "Thinking…");
  assert.equal(elements.get("response").hidden, false);
  await ui("busy", false);
});

test("revocation, replacement and cancellation drop a frame waiting for playback", async () => {
  for (const boundary of ["revoke", "reset", "cancel", "release"]) {
    const started = Promise.withResolvers(),
      resume = Promise.withResolvers();
    const tracks = [];
    let stopped = 0;
    const { sent, ui } = loadBar({
      getDisplayMedia: async () => {
        const track = { stop: () => stopped++ };
        tracks.push(track);
        return { getTracks: () => [track], getVideoTracks: () => [track] };
      },
      play: async () => {
        if (tracks.length === 1) {
          started.resolve();
          await resume.promise;
        }
      },
    });
    const first = ui("media", { id: 1, kind: "frame" });
    await started.promise;
    if (boundary === "revoke") {
      tracks[0].onended();
      assert.equal(stopped, 1);
      assert.deepEqual(sent, [["stop"]]);
    } else await ui(boundary);
    if (boundary !== "cancel") await ui("media", { id: 2, kind: "frame" });
    resume.resolve();
    await first;
    if (boundary === "cancel") await ui("media", { id: 2, kind: "frame" });
    assert.deepEqual(
      sent.filter((m) => m[0] === "result"),
      [["result", 2, "data:"]],
    );
    if (tracks.length > 1) tracks[0].onended();
    assert.equal(
      sent.filter((m) => m[0] === "stop").length,
      Number(boundary === "revoke"),
    );
    await ui("reset");
    assert.equal(stopped, tracks.length);
  }
});
test("a typed correction is available while an outdated approval is visible", async () => {
  const { elements, sent, ui } = loadBar();
  await ui("busy", true);
  await ui("editable", true);
  await ui("review", true);
  const edit = elements.get("editTask");
  assert.equal(edit.hidden, false);
  assert.equal(edit.textContent, "Change request");
  edit.onclick();
  assert.deepEqual(sent.at(-1), ["revise"]);
});
