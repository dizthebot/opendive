class VoiceQueue {
  constructor(maxSegments = 4) {
    this.maxSegments = maxSegments;
    this.segments = [];
    this.transcribing = false;
  }

  canCoalesce() {
    return this.transcribing && this.segments.length < this.maxSegments;
  }

  enqueue(run, pendingController) {
    const controller = new AbortController();
    if (pendingController) {
      controller.signal.addEventListener(
        "abort",
        () => pendingController.abort(controller.signal.reason),
        { once: true },
      );
    }
    this.transcribing = true;
    const promise = Promise.resolve().then(() => run(controller.signal));
    // Avoid unhandled rejection while a segment completes in the background.
    promise.catch(() => {});
    this.segments.push({ promise, controller });
    return controller;
  }

  async drain(signal) {
    if (signal?.aborted) return null;
    const items = this.segments;
    const onAbort = signal
      ? new Promise((resolve) =>
          signal.addEventListener("abort", () => resolve(null), { once: true }),
        )
      : null;
    const work = Promise.all(items.map((item) => item.promise));
    try {
      const texts = onAbort ? await Promise.race([work, onAbort]) : await work;
      if (texts === null || signal?.aborted) return null;
      this.segments = [];
      this.transcribing = false;
      return texts
        .map((t) => (typeof t === "string" ? t.trim() : ""))
        .filter(Boolean)
        .join(" ")
        .trim();
    } catch (error) {
      if (signal?.aborted) return null;
      this.clear();
      throw error;
    }
  }

  clear() {
    const items = this.segments;
    this.segments = [];
    this.transcribing = false;
    for (const item of items) item.controller.abort();
  }
}

module.exports = { VoiceQueue };
