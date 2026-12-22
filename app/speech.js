const { VoiceQueue } = require("./voice-queue");

// The renderer sends 20 ms mono PCM16 blocks at the provider’s native rate.
function wave(data, rate = 24000) {
  const h = Buffer.alloc(44);
  h.write("RIFF");
  h.writeUInt32LE(data.length + 36, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return "data:audio/wav;base64," + Buffer.concat([h, data]).toString("base64");
}
// Learn the quiet end of the last second, including fan noise just below
// the old cutoff. Never learn from a loud block or raise the threshold
// indefinitely. Server VAD and explicit stops remain independent.
class NoiseFloor {
  samples = new Uint16Array(50);
  index = 0;
  threshold = 380;
  loud(data) {
    let power = 0;
    for (let i = 0; i < data.length; i += 2) power += data.readInt16LE(i) ** 2;
    const rms = Math.sqrt(power / (data.length / 2));
    const loud = rms > this.threshold;
    if (!loud) {
      this.samples[this.index++ % this.samples.length] = rms;
      if (this.index % 10 === 0)
        this.threshold = Math.min(
          650,
          Math.max(380, this.samples.slice().sort()[9] * 1.65),
        );
    }
    return loud;
  }
}
// Keep sending audio to the live service. Only the local action queue is
// time-critical. Wait for the service's own speech event to start a new turn.
class SpeechOnset {
  floor = new NoiseFloor();
  blocks = 0;
  push(data, rate) {
    this.blocks =
      data.length === rate / 25 && this.floor.loud(data) ? this.blocks + 1 : 0;
    return this.blocks === 4;
  }
}
function beginUtterance(client) {
  const { speech } = client;
  if (!speech.queue?.resume()) {
    const revision = speech.recognize && client.voiceRevision?.();
    client.interrupt();
    speech.revision = revision;
  }
  client.status("Listening…");
}
function noTranscript(client) {
  // Clear any provisional words so they don't look like an accepted command.
  client.partial?.("");
  const message = "Whisper didn’t recognize a command. Try again or type it.";
  client.done(client.tr?.(message) ?? message);
}
class Speech {
  floor = new NoiseFloor();
  constructor(start, submit, prepare, rate = 24000) {
    this.rate = rate;
    this.pauseBlocks = 18;
    this.prepare = prepare;
    this.start = start;
    this.submit = submit;
    this.reset();
  }
  useLocalTranscription(recognize, onPartial) {
    this.queue = new VoiceQueue();
    this.pauseBlocks = 13;
    this.recognize = recognize;
    this.onPartial = onPartial;
  }
  discardTranscript() {
    this.pending?.controller.abort();
    this.pending = null;
  }
  discardPartial() {
    this.partialRequest?.controller.abort();
    this.partialRequest = null;
  }
  startPartial() {
    if (
      !this.onPartial ||
      this.queue.full ||
      this.parts.length < 12 ||
      this.parts.length > 150
    )
      return;
    const controller = new AbortController();
    const request = { controller };
    this.partialRequest = request;
    this.recognize(
      wave(Buffer.concat(this.parts), this.rate),
      controller.signal,
    )
      .then((text) => {
        if (this.partialRequest === request && text && text.trim())
          this.onPartial(text.trim());
      })
      .catch(() => {})
      .finally(() => {
        if (this.partialRequest === request) this.partialRequest = null;
      });
  }
  transcript(audio, pending) {
    return this.queue.collect(
      (signal) => this.recognizeClip(audio, signal, pending),
      pending?.controller,
    );
  }
  async recognizeClip(audio, signal, pending) {
    if (pending) {
      const text = await pending.result;
      signal.throwIfAborted();
      if (pending.timeout) throw pending.timeout;
      if (text) return text;
    }
    return this.recognize(audio, signal);
  }
  reset() {
    this.revision = null;
    this.queue?.clear();
    this.resetClip();
  }
  resetClip() {
    this.discardTranscript();
    this.discardPartial();
    this.partialBlocks = 0;
    this.attempts = 0;
    this.parts = [];
    this.loud = 0;
    this.quiet = 0;
    this.active = false;
  }
  push(bytes) {
    const data = Buffer.from(bytes);
    if (data.length !== this.rate / 25) return;
    const loud = this.floor.loud(data);
    this.parts.push(data);
    if (!this.active) {
      if (this.parts.length > 14) this.parts.shift();
      this.loud = loud ? this.loud + 1 : 0;
      if (this.loud >= 4) {
        const prefix = this.parts;
        this.start();
        this.parts = prefix;
        this.active = true;
        this.partialBlocks = 0;
      }
    } else {
      if (loud && this.pending) this.discardTranscript();
      if (!loud) this.discardPartial();
      if (loud && !this.partialRequest) {
        this.partialBlocks++;
        if (this.partialBlocks >= 15) {
          this.partialBlocks = 0;
          this.startPartial();
        }
      }
      this.quiet = loud ? 0 : this.quiet + 1;
      // Hide the bar while waiting for the end of speech. The screenshot itself
      // is still acquired at submission so a resumed sentence gets a fresh view.
      if (this.quiet === this.pauseBlocks - 7) {
        this.prepare?.();
        // Only Whisper can start early. Keep every action, screenshot and
        // remote request behind the normal end-of-speech boundary.
        // Limit repeat work on the local server during longer dictation.
        if (
          this.recognize &&
          !this.queue.full &&
          this.parts.length <= 150 &&
          this.attempts < 2
        ) {
          this.attempts++;
          const controller = new AbortController();
          const clip = wave(Buffer.concat(this.parts), this.rate);
          // A timed-out clip already used the full Whisper budget. Report it
          // only if this pause ends the sentence. Other failures can retry.
          const pending = { controller };
          pending.result = this.recognize(clip, controller.signal).catch(
            (error) => {
              if (error?.cause?.name === "TimeoutError")
                pending.timeout = error;
            },
          );
          this.pending = pending;
        }
      }
      if (this.quiet >= this.pauseBlocks || this.parts.length >= 1500) {
        const revision = this.revision;
        // Hand the early request to the queue. Keep the revision across
        // a breath, but clear both on explicit interruption or review.
        const pending = this.pending;
        this.pending = null;
        const audio = wave(Buffer.concat(this.parts), this.rate);
        this.resetClip();
        this.submit(audio, pending, revision);
      }
    }
  }
}
module.exports = {
  Speech,
  wave,
  noTranscript,
  SpeechOnset,
  beginUtterance,
};
