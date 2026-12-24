const {
  toolLimit,
  limitMessage,
  unconfirmed,
  skipped,
} = require("./turn-result");

const native = require("./driver-tools");
const WebSocket = require("ws");

const { setTimeout: delay } = require("node:timers/promises");
const { validate, planFeedback, local, trimSentence } = require("./commands");
const { matchLabel, readWords } = require("./pointing");
const { recoverIdle, ready, transientDisconnect } = require("./live-recovery");
const { SpeechOnset } = require("./speech");
const { google, router } = require("./gemini-wire");
const { liveModels } = require("./providers");

const jpeg = "data:image/jpeg;base64,";
const frameInterval = 1000;

// Before the socket opens, a transport error says nothing about the API key.
// Match only known codes. The error text can contain a credential or URL.
function openingFailure(code, label = "Gemini Live") {
  switch (code) {
    case "ECONNREFUSED":
      return `The ${label} connection was refused. Check your network or proxy settings.`;
    case "ENETUNREACH":
    case "EHOSTUNREACH":
    case "ENETDOWN":
      return `Could not reach ${label}. Check your network or proxy settings.`;
    case "CERT_NOT_YET_VALID":
    case "CERT_HAS_EXPIRED":
    case "CERT_REVOKED":
    case "CERT_UNTRUSTED":
    case "CERT_REJECTED":
    case "CERT_SIGNATURE_FAILURE":
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "UNABLE_TO_GET_ISSUER_CERT":
    case "UNABLE_TO_GET_ISSUER_CERT_LOCALLY":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
    case "ERR_TLS_CERT_ALTNAME_INVALID":
      return `Could not verify the ${label} server certificate. Check your device clock or contact your network administrator.`;
    default:
      return `${label} connection failed. Try again.`;
  }
}

// One capture at a time. Skip unchanged background frames.
// A tool result must never be paired with a frame taken before the action.
class ScreenStream {
  constructor(frame, send, error, congested = () => false) {
    this.congested = congested;
    this.revision = 0;
    this.interval = frameInterval;
    this.frame = frame;
    this.send = send;
    this.error = error;
    this.lastSent = -Infinity;
    this.controller = new AbortController();
  }
  close() {
    clearTimeout(this.timer);
    this.controller.abort();
    this.previous = null;
  }
  // A background read can span an action, a correction or a scope change.
  // Never publish that result as a new observation after the boundary.
  invalidate() {
    this.revision++;
    this.interval = frameInterval;
  }
  async update(inline = false, background = false) {
    const { signal } = this.controller;
    if (!background) this.invalidate();
    const revision = this.revision;
    while (this.reading) await this.reading;
    if (revision !== this.revision) return;
    if (signal.aborted) return;
    clearTimeout(this.timer);
    this.reading = this.capture(signal, inline, background, revision);
    try {
      return await this.reading;
    } finally {
      this.reading = null;
      if (!signal.aborted && this.continuous)
        this.timer = setTimeout(
          () => this.update(false, true).catch(this.error),
          this.interval,
        );
    }
  }
  async capture(signal, inline, background, revision) {
    const stale = () =>
      signal.aborted ||
      revision !== this.revision ||
      (background && this.congested());
    if (stale()) return;
    // Only idle video bypasses the foreground guard. A tool result must
    // pair its image with focus and accessibility, even with the mic on.
    let frame = await this.frame(background);
    if (stale()) return;
    if (background)
      this.interval =
        frame && frame === this.previous
          ? Math.min(3000, this.interval + 500)
          : frameInterval;
    // Gemini's ordered content and tool responses accept an inline image.
    // This keeps a new observation tied to the exact request that needs it.
    if (inline && !signal.aborted) {
      if (!frame?.startsWith(jpeg))
        throw Error("Missing Gemini Live screen frame.");
      this.previous = frame;
      return frame.slice(jpeg.length);
    }
    if (signal.aborted || !frame || this.previous === frame) return;
    const wait = this.lastSent + frameInterval - performance.now();
    if (wait > 0) {
      // A just-completed action may still have the same view. In that case
      // we already returned above, without holding up the tool response.
      await delay(Math.ceil(wait), null, { signal }).catch(() => {});
      if (stale()) return;
      frame = await this.frame(background);
      if (stale()) return;
    }
    if (signal.aborted || !frame || this.previous === frame) return;
    if (!frame.startsWith(jpeg))
      throw Error("Gemini Live needs a JPEG screen frame.");
    this.send(frame.slice(jpeg.length));
    this.lastSent = performance.now();
    this.previous = frame;
  }
}

class Gemini {
  onset = new SpeechOnset();
  constructor(key, callbacks, Socket = WebSocket) {
    Object.assign(this, callbacks);
    this.Socket = Socket;
    this.direct = this.provider === "gemini";
    this.liveLabel =
      this.direct || this.model?.startsWith("google/")
        ? "Gemini Live"
        : "OpenRouter Live";
    if (!liveModels[this.provider]?.includes(this.model))
      throw Error("Choose a Gemini Live model in Settings.");
    if (
      !key ||
      (!this.direct && !key.startsWith("sk-or-")) ||
      (this.direct && key.startsWith("sk-"))
    )
      throw Error(
        this.direct
          ? "Add a Google Gemini API key in Settings."
          : "Add an OpenRouter API key in Settings.",
      );
    this.wire = (this.direct ? google : router)(
      key,
      this.model,
      this.preferences,
      this.direct
        ? this.speaker
          ? this.replyVoice
          : undefined
        : Boolean(this.speaker),
    );
    this.rate = this.wire.rate;
    this.seen = new Set();
  }
  async voiceReady() {
    await this.connect();
  }
  connect() {
    if (this.closed) return Promise.resolve();
    return (this.connection ??= this.open());
  }
  open(retry = true) {
    return new Promise((resolve, reject) => {
      const { url, headers } = this.wire;
      const ws = (this.ws = new this.Socket(url, {
        headers,
        perMessageDeflate: false,
        handshakeTimeout: 10000,
      }));
      const current = () => !this.closed && ws === this.ws;
      const recover = (code) =>
        current() &&
        !this.closingInterrupted &&
        recoverIdle(this, code, () => {
          this.disconnect();
          // Only a provider-issued idle checkpoint belongs to this scope.
          // Never resume an interrupted turn or replay local audio or input.
          this.handle = this.direct ? this.idleHandle : null;
          this.idleHandle = null;
          this.renew = false;
          this.connect().catch((e) => this.fail(e.message));
        });
      const fail = (message, disconnected = false) => {
        if (!current()) return;
        if (this.ready) this.fail(message, disconnected);
        else {
          reject(Error(message));
          this.disconnect();
        }
      };
      const setup = async () => {
        // Gemini fixes tool declarations in setup. Never reconnect over speech
        // or silently pin a reduced catalog after a slow driver startup.
        const tools =
          this.nativeCatalog &&
          (await (this.nativeCatalog.ready ?? this.nativeCatalog));
        if (!current()) return;
        this.tools = tools;
        this.send(this.wire.setup(this.handle, this.tools));
      };
      this.finishConnect = resolve;
      this.timeout = setTimeout(
        () => fail(`${this.liveLabel} connection timed out.`),
        15000,
      );
      const retryHandshake = () => {
        // No session was established, so no input or action is replayed.
        this.finishConnect = null;
        this.disconnect({ keepDeadline: true });
        const retrying = delay(400).then(() =>
          this.closed || this.connection !== retrying
            ? undefined
            : this.open(false),
        );
        this.connection = retrying;
        resolve(retrying);
      };
      let opened = false;
      ws.on("open", () => {
        opened = true;
        if (current() && this.direct) setup();
      });
      ws.on("error", (error) => {
        if (!current()) return;
        if (recover(error?.code)) return;
        // The socket URL may contain a key. Never display the raw error.
        // ws emits a code-less handshake timeout before the setup timer fires.
        if (
          !opened &&
          (error?.code === "ETIMEDOUT" ||
            error?.message === "Opening handshake has timed out")
        )
          return fail(`${this.liveLabel} connection timed out.`);
        switch (error?.code) {
          case "ECONNRESET":
            if (retry && !opened) return retryHandshake();
            return fail(
              `${this.liveLabel} connection was reset. Check your network and try again.`,
              true,
            );
          case "ENOTFOUND":
          case "EAI_AGAIN":
            return fail(
              `Could not resolve the ${this.liveLabel} server. Check your network and DNS.`,
            );
          default:
            if (!opened) {
              const message = openingFailure(error?.code, this.liveLabel);
              return fail(this.tr?.(message) ?? message);
            }
            fail(
              `${this.liveLabel} connection failed. Check your network and API key.`,
              transientDisconnect(error?.code),
            );
        }
      });
      ws.on("unexpected-response", (_, res) => {
        res.resume();
        if (!current()) return;
        if (retry && res.statusCode === 503) return retryHandshake();
        fail(
          {
            401: `Check your ${this.liveLabel} provider key.`,
            402: "OpenRouter needs more credits.",
            403: "Check your API key and access to this Live model.",
            429: `${this.liveLabel} rate limit reached. Try again shortly.`,
            503: `${this.liveLabel} is temporarily unavailable. Try again shortly.`,
          }[res.statusCode] ||
            `${this.liveLabel} refused the connection (${res.statusCode}).`,
        );
      });
      ws.on("close", (code, reason) => {
        if (recover(code)) return;
        // Google can accept the WebSocket and then refuse the session.
        // 1011 alone is generic. Never display the provider's raw reason.
        if (
          this.direct &&
          code === 1011 &&
          /^You exceeded your current quota\b/i.test(reason?.toString())
        ) {
          const message =
            "Gemini Live quota exceeded. Check your Google AI Studio limits.";
          return fail(this.tr?.(message) ?? message);
        }
        fail(
          code === 1008 || code === 1007
            ? "Check your API key and access to " + this.model + "."
            : `${this.liveLabel} disconnected. Start again to reconnect.`,
          transientDisconnect(code),
        );
      });
      ws.on("message", (data) => {
        if (!current()) return;
        let event;
        try {
          event = this.wire.read(JSON.parse(data));
        } catch {
          return fail(`Invalid ${this.liveLabel} message.`);
        }
        if (event.error)
          return fail(
            `${this.liveLabel} request failed. Check model access and quota.`,
          );
        if (event.setup) return setup();
        if (event.ready && !this.ready) {
          clearTimeout(this.timeout);
          ready(this);
          this.finishConnect = null;
          this.screen = new ScreenStream(
            this.frame,
            (data) => this.send(this.wire.image(data)),
            (e) => fail(e.message),
            () =>
              this.ws?.readyState !== 1 || this.ws.bufferedAmount > 256 * 1024,
          );
          if (this.streaming) this.startVideo();
          resolve();
          return;
        }
        if (this.ready) this.receive(event).catch((e) => fail(e.message));
      });
    });
  }
  send(message) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(message));
  }
  startVideo() {
    const screen = this.screen;
    screen.continuous = true;
    screen.update(false, true).catch((e) => {
      if (screen === this.screen) this.fail(e.message);
    });
  }
  audio(bytes) {
    if (this.closed || !this.ready) return;
    const data = Buffer.from(bytes);
    if (data.length !== this.rate / 25) return;
    if (!this.streaming) {
      this.streaming = true;
      this.startVideo();
    }
    // Bound the backlog on a slow uplink. Acting on seconds-old input is unsafe.
    if (this.ws.bufferedAmount > 1024 * 1024)
      return this.fail("Gemini Live upload stalled. Check your connection.");
    this.send(this.wire.audio(data.toString("base64")));
    // Detect onset even before a turn exists. A transcript fragment
    // starting a turn mid-sentence must not re-arm the same utterance.
    if (
      this.onset.push(data, this.rate) &&
      this.turn &&
      (!this.direct || this.turn.pending || this.turn.rounds || this.turn.reply)
    )
      this.barge();
  }
  begin() {
    this.idleHandle = null;
    this.speaker?.(null);
    this.turn?.controller.abort();
    const turn = (this.turn = {
      rounds: 0,
      reply: "",
      controller: new AbortController(),
    });
    this.screen?.invalidate();
    this.arm();
    this.prepare?.();
    this.status("Thinking…");
    this.deadline(turn);
    return turn;
  }
  // Count only pauses after delivered characters. Reserving time for the
  // whole string would also extend approval waits and stalled actions.
  typingPause(ms) {
    if (this.turn?.pending) this.turn.pacing += ms;
  }
  // A review has its own bounded timeout. It must not also exhaust
  // the provider watchdog while the user is deciding.
  reviewVisible(visible) {
    const turn = this.turn;
    if (!turn?.pending || turn.controller.signal.aborted) return;
    turn.reviewing = visible;
    this.deadline(turn);
  }
  deadline(turn) {
    clearTimeout(this.timer);
    if (turn.reviewing) return;
    turn.pacing = 0;
    const expire = () => {
      if (this.turn !== turn) return;
      if (turn.pacing) {
        this.timer = setTimeout(expire, turn.pacing);
        turn.pacing = 0;
        return;
      }
      this.fail("Gemini Live timed out. Start again to retry.");
    };
    this.timer = setTimeout(expire, 30000);
  }
  async ask(text, reviewOf) {
    if (this.closed) return;
    const turn = this.begin();
    turn.preparing = true;
    await this.connect();
    if (this.turn !== turn) return;
    const data = await this.screen.update(this.direct);
    if (this.turn !== turn) return;
    if (!this.screen.previous?.startsWith(jpeg))
      throw Error("Gemini Live needs a JPEG screen frame.");
    turn.request = reviewOf?.request || text;
    if (reviewOf) turn.rounds = reviewOf.rounds;
    else this.expect(turn, text);
    const hint = this.observe && (await this.observe(this.screen.previous));
    if (this.turn !== turn) return;
    turn.observed = true;
    turn.preparing = false;
    for (const message of this.wire.text(
      hint ? hint + "\n" + text : text,
      data,
    ))
      this.send(message);
  }
  // Only constrain the next tool call. A transcript never triggers input by itself.
  expect(turn, raw) {
    if (this.guide || this.bound || turn.rounds || typeof raw !== "string")
      return;
    const text = trimSentence(raw);
    const step = local(text, this.language);
    turn.builtin =
      step?.action === "scroll" || /^press space$/i.test(text) ? step : null;
    turn.target = /^(?:point (?:at|to)|highlight) (?:the )?(.{1,120})$/i.exec(
      text,
    )?.[1];
    if (turn.target && this.screen?.previous) {
      turn.reading = this.findLabel(
        this.screen.previous,
        turn.target,
        turn.controller.signal,
        turn,
      );
    }
  }
  // Transcript fragments refine the target on one frame. Read its words once
  // per turn, so the cache ends with the turn.
  findLabel(frame, text, signal, turn = {}) {
    if (turn.ocr?.frame !== frame)
      turn.ocr = { frame, words: this.readWords(frame, signal) };
    return turn.ocr.words.then(
      (r) => r && matchLabel(r.words, text, r.width, r.height),
    );
  }
  readWords(frame, signal) {
    return readWords(frame, signal);
  }
  async receive(e) {
    if (e.resume) {
      this.handle = e.resume.resumable ? e.resume.newHandle : null;
      this.idleHandle =
        this.direct && !this.turn && !this.speaking ? this.handle : null;
    }
    if (e.started || e.interrupted) this.idleHandle = null;
    if (e.renew) {
      this.renew = true;
      return this.renewIfIdle();
    }
    if (e.cost != null) this.cost?.(e.cost);
    if (this.turn && e.usage) this.usage?.(e.usage);
    // Google sends interrupted → turnComplete for the old generation. The
    // next input transcript can already be in progress at that boundary.
    if (this.direct && e.interrupted)
      this.closingInterrupted = !(e.done || e.intermediate);
    else if (this.closingInterrupted) {
      if (e.calls?.length || e.delta || e.pcm?.length)
        this.closingInterrupted = false;
      else if (e.done || e.intermediate) {
        this.closingInterrupted = false;
        if (!e.transcript) return;
        e = { ...e, done: false, intermediate: false };
      }
    }
    if (e.cancelled && this.turn?.deferred) {
      this.turn.deferred = this.turn.deferred.filter(
        (c) => !e.cancelled.includes(c.id),
      );
    }
    if (e.started) this.speaking = true;
    if (
      e.started ||
      e.interrupted ||
      e.cancelled?.some((id) => this.turn?.pending?.has(id))
    ) {
      this.barge();
      return;
    }
    if (e.spoken && this.streaming) {
      this.speaking = false;
      if (!this.turn) this.begin();
    }
    const turn = this.turn;
    // Never let a frame, a greeting or a late response initiate desktop input.
    if (!turn || turn.preparing) return;
    if (e.transcript && this.streaming) {
      // Google streams input transcription in fragments; OpenRouter sends it whole.
      turn.heard = this.direct
        ? (turn.heard || "") + e.transcript
        : e.transcript;
      this.expect(turn, turn.heard);
      this.goalKnown?.(turn.heard);
      if (!turn.rounds) this.deadline(turn);
    }
    if (e.pcm?.length && this.speaker && !turn.pending) {
      turn.played = true;
      for (const chunk of e.pcm) this.speaker(chunk);
      this.deadline(turn);
    }
    if (e.delta && !turn.pending) {
      turn.reply += e.delta;
      this.status(turn.reply, true);
      // Audio playback can outlast the transcript by more than a second.
      if (!turn.previewed && !turn.rounds && turn.reply.trim()) {
        turn.previewed = true;
        this.preview?.(turn.reply);
      }
      this.deadline(turn);
    }
    if (e.calls?.length) return this.execute(turn, e.calls);
    if (e.intermediate) turn.toolTurn = false;
    if (e.done) {
      // A boundary for the tool request can arrive before its follow-up.
      // An explicit terminal status or actual response always wins.
      if (turn.toolTurn && !e.completed && !turn.reply && !turn.played) {
        turn.toolTurn = false;
        return;
      }
      if (turn.pending) return;
      turn.controller.abort();
      this.turn = null;
      clearTimeout(this.timer);
      const answer = turn.reply.trim();
      const review =
        !turn.played &&
        turn.rounds &&
        turn.rounds < toolLimit(this) &&
        this.reviewCompletion?.();
      if (review) return this.ask(review, turn);
      if (answer || turn.played) this.done(answer || "Voice reply");
      else unconfirmed(this, turn.rounds);
      this.renewIfIdle();
    }
  }
  renewIfIdle() {
    if (!this.renew || this.turn || this.speaking || this.closed) return;
    this.renew = false;
    this.disconnect();
    this.connect().catch((err) => this.fail(err.message));
  }
  async execute(turn, calls) {
    if (calls.every((c) => this.seen.has(c.id))) return;
    const single = !!(turn.builtin || turn.target);
    // Do not queue actions planned against an obsolete frame. Acknowledge
    // their IDs alongside the active tool's result and one fresh observation.
    if (turn.pending) {
      for (const { id, name } of calls) {
        if (this.seen.has(id)) continue;
        if (typeof id !== "string" || !id || !native.supports(this.tools, name))
          throw Error("Invalid Gemini Live tool call.");
        if (turn.rounds >= toolLimit(this)) throw Error(limitMessage);
        this.seen.add(id);
        turn.rounds++;
        (turn.deferred ??= []).push({
          id,
          name,
          response: {
            output: skipped,
          },
        });
      }
      return;
    }
    if (turn.rounds + calls.length > toolLimit(this)) throw Error(limitMessage);
    const ids = new Set();
    for (const c of calls) {
      if (
        !native.supports(this.tools, c.name) ||
        typeof c.id !== "string" ||
        !c.id ||
        ids.has(c.id) ||
        this.seen.has(c.id)
      )
        throw Error("Invalid Gemini Live tool call.");
      ids.add(c.id);
    }
    const batches = [];
    if (!this.screen.previous)
      throw Error("Waiting for a screen image. Retry your request.");
    let invalid = false,
      feedback;
    for (const [i, call] of calls.entries()) {
      try {
        batches[i] = native.actions(
          this.tools,
          call.name,
          call.args,
          this.defer,
          single,
        );
      } catch (e) {
        batches[i] = [];
        if (e.code === "INVALID_DESTINATION") invalid = true;
        else feedback = planFeedback(e);
      }
    }
    if (invalid || feedback) {
      if (!single && batches.some((batch) => batch.length))
        this.defer?.(batches.flat());
      for (const id of ids) this.seen.add(id);
      const stop = invalid && !!turn.rejectedLocation;
      if (invalid) turn.rejectedLocation = true;
      turn.reply = "";
      turn.played = false;
      turn.rounds += calls.length;
      turn.toolTurn = this.direct;
      const results = calls.map(({ id, name }) => ({
        id,
        name,
        response: {
          output: !invalid
            ? feedback
            : "No actions ran in this batch. Use visit with a public HTTPS homepage only, or launch with an installed app name. If unsure, ask for clarification.",
        },
      }));
      if (!stop) {
        turn.pending = ids;
        try {
          return await this.replyWithObservation(turn, results);
        } catch (e) {
          if (this.turn === turn) throw e;
          return;
        }
      }
      for (const message of this.wire.results(results, null, true))
        this.send(message);
      turn.controller.abort();
      this.turn = null;
      clearTimeout(this.timer);
      this.done(
        "Couldn’t open that destination. Try the website’s homepage or the full app name.",
        false,
        "Stopped · Destination",
      );
      this.renewIfIdle();
      return;
    }
    if (single) {
      const first = batches[0][0];
      if (turn.builtin) {
        if (first.action !== turn.builtin.action)
          throw Error("Action did not match the spoken command.");
        // Preserve the model's target when a transcript corrects direction.
        batches[0] = validate([
          first.action === "scroll" && first.x != null
            ? { ...turn.builtin, x: first.x, y: first.y }
            : turn.builtin,
        ]);
      } else if (!["label", "box"].includes(first.action)) {
        throw Error("A pointing request can only draw a marker.");
      } else batches[0] = [first];
    }
    // Transport IDs above deduplicate actual retransmissions. New calls
    // after a fresh observation can legitimately use identical arguments.
    turn.pending = ids;
    turn.toolTurn = this.direct;
    turn.rounds += calls.length;
    for (const id of ids) this.seen.add(id);
    const results = [];
    let needsObservation = false;
    try {
      // Live audio has no initial text turn. Keep the first lookup local.
      if (!turn.observed && this.observe) {
        await this.observe(this.screen.previous, false);
        if (this.turn !== turn) return;
        turn.observed = true;
      }
      for (const [i, steps] of batches.entries()) {
        const skip = needsObservation || (i > 0 && single);
        let input = steps;
        if (!skip && turn.target && turn.reading) {
          const point = await turn.reading;
          if (this.turn !== turn) return;
          if (point)
            input = validate([
              { action: "label", text: turn.target, ...point },
            ]);
        }
        if (skip && !single) this.defer?.(input);
        if (!skip) this.screen.invalidate();
        const output = skip
          ? "Skipped. Inspect the updated screen and plan the remaining steps."
          : await this.act(input);
        if (this.turn !== turn) return;
        if (!skip) this.screen.invalidate();
        // Separate tool calls in a single event were planned on one frame.
        // Never let one spill into a new window or an unverified result.
        if (
          !skip &&
          (input.some((s) => s.action === "visit") ||
            this.needsScreen?.() ||
            this.needsPlan?.())
        )
          needsObservation = true;
        results.push({
          id: calls[i].id,
          name: calls[i].name,
          response: { output: output || "Executed" },
        });
      }
      // The app already knows when an exact one-step request is complete.
      // Acknowledge it without asking the model to act or narrate again.
      if (single && !this.speaker && !this.needsScreen?.()) {
        if (turn.deferred) results.push(...turn.deferred);
        for (const message of this.wire.results(results, null, true))
          this.send(message);
        this.turn = null;
        turn.controller.abort();
        clearTimeout(this.timer);
        this.done(turn.target ? "Marked · " + turn.target : "Done");
        this.renewIfIdle();
        return;
      }
      await this.replyWithObservation(turn, results);
    } catch (e) {
      if (this.turn === turn) throw e;
    }
  }
  // Recoverable validation errors also need a fresh foreground observation.
  // Never send the pre-call frame as evidence for another decision.
  async replyWithObservation(turn, results) {
    this.arm();
    const data = await this.screen.update(this.direct);
    if (this.turn !== turn) return;
    const hint = this.observe && (await this.observe(this.screen.previous));
    if (this.turn !== turn) return;
    if (turn.deferred) results.push(...turn.deferred);
    turn.deferred = null;
    const feedback = results.at(-1).response;
    if (hint) feedback.output += "\n" + hint;
    const goal = turn.request || turn.heard;
    if (goal && goal.length <= 2048) feedback.task = goal;
    // Narration produced before the result cannot confirm its outcome.
    turn.reply = "";
    turn.played = false;
    turn.pending = null;
    this.deadline(turn);
    for (const message of this.wire.results(results, data)) this.send(message);
  }
  barge() {
    this.screen?.invalidate();
    this.speaker?.(null);
    if (!this.turn) return;
    this.turn.controller.abort();
    this.turn = null;
    clearTimeout(this.timer);
    this.cancel();
    this.done("Listening…");
  }
  interrupt() {
    this.turn?.controller.abort();
    this.cancel();
    if (this.turn || this.speaking) {
      this.turn = null;
      this.speaking = false;
      this.handle = null;
      this.disconnect();
      if (this.streaming) this.connect().catch((e) => this.fail(e.message));
    }
  }
  // Typed idle timeout. Retain only the provider's in-memory resume token
  // for the next connection. Stop and changes of scope still call close().
  suspend() {
    if (
      !this.direct ||
      this.turn ||
      !this.ready ||
      !this.handle ||
      this.streaming
    )
      return false;
    this.disconnect();
    return true;
  }
  disconnect({ keepDeadline = false } = {}) {
    clearTimeout(this.timeout);
    if (!keepDeadline) clearTimeout(this.timer);
    this.closingInterrupted = false;
    this.screen?.close();
    this.screen = null;
    this.ready = false;
    this.connection = null;
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.finishConnect?.();
    this.finishConnect = null;
  }
  close() {
    this.idleHandle = null;
    this.turn?.controller.abort();
    this.closed = true;
    this.turn = null;
    this.disconnect();
    this.handle = null;
  }
  fail(message, disconnected = false) {
    if (this.closed) return;
    this.close();
    this.error(message, disconnected);
  }
}
module.exports = { Gemini };
