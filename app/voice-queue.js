// One queue per local microphone. Retire the previous waiter on speech onset,
// but keep its Whisper request running until the full sentence is ready.
class VoiceQueue {
  constructor(maxSegments = 4) {
    this.maxSegments = maxSegments;
    this.segments = [];
  }

  get full() {
    return this.segments.length >= this.maxSegments;
  }

  resume() {
    if (!this.waiter) return false;
    this.waiter.resolve(null);
    this.waiter = null;
    return true;
  }

  // null means superseded. An empty string asks the speaker to repeat the
  // whole request. An omitted segment could have contained a negation.
  async collect(run, controller = new AbortController()) {
    if (this.waiter) this.clear(); // New request without a continuation.
    if (this.full) {
      this.clear();
      controller.abort();
      return "";
    }
    const waiter = (this.waiter = Promise.withResolvers());
    const promise = Promise.resolve().then(() => {
      controller.signal.throwIfAborted();
      return run(controller.signal);
    });
    this.segments.push({ promise, controller });
    const work = Promise.all(this.segments.map((item) => item.promise));
    try {
      const texts = await Promise.race([work, waiter.promise]);
      if (this.waiter !== waiter) return null;
      this.waiter = null;
      this.segments = [];
      if (texts.some((t) => typeof t !== "string" || !t.trim())) return "";
      return texts.map((t) => t.trim()).join(" ");
    } catch (error) {
      if (this.waiter !== waiter) return null;
      this.clear();
      throw error;
    }
  }

  clear() {
    this.resume();
    const items = this.segments;
    this.segments = [];
    for (const item of items) item.controller.abort();
  }
}

module.exports = { VoiceQueue };
