const { cost } = require("./cost");
const { frontApp } = require("./front");
const { setTimeout: wait } = require("node:timers/promises");
const { controlMap, hints, hit, pointTarget, findLabel } = require("./map");

function sameField(expected, field) {
  return (
    !!field &&
    (!expected.editable || field.editable === true) &&
    ["id", "x", "y", "width", "height"].every(
      (key) => field[key] === expected[key],
    )
  );
}

const uncertain =
  "No visible change confirmed by the local check. Inspect the fresh image for effects elsewhere. Do not repeat this input or assume it worked. Continue other safe steps toward the original goal.";
const uncertainClick =
  "No visible change near the click. Inspect the new image for effects elsewhere. Do not repeat the click or assume it worked.";
const changed =
  "The screen changed. Check the result in the new image before continuing.";
const safeKey =
  /^(?:tab|shift\+tab|escape|left|right|up|down|home|end|pageup|pagedown|primary\+[lfta=\-1-9]|ctrl\+(?:shift\+)?tab)$/i;

// A model cannot grant itself permission with a "confirmed" flag or a reply.
// Unknown targets get the same review as explicitly sensitive ones.
function centerButton(step, item) {
  return (
    step.action === "click" &&
    item?.role === "button" &&
    Math.abs(step.x - item.x) <= 1 &&
    Math.abs(step.y - item.y) <= 1
  );
}
function needsReview(step) {
  // A control's name comes from the active app and cannot establish intent.
  if (step.action.includes("click")) return true;
  if (step.action === "press") return !safeKey.test(step.text);
  return ["drag", "record", "copy_region", "type"].includes(step.action);
}
const mutates = (s) =>
  s.action.includes("click") ||
  ["drag", "type", "press", "scroll", "open"].includes(s.action);
function signature({ action, x, y, toX, toY, dy, text }, item) {
  if (action === "drag") return JSON.stringify([action, x, y, toX, toY]);
  if (action.includes("click")) {
    if (!item) return { action, x, y };
    return JSON.stringify([action, item.target.window, item.target.control.id]);
  }
  if (action === "scroll") return JSON.stringify([action, dy]);
  return JSON.stringify([action, text]);
}
function repeats(attempt, retry) {
  if (!retry || typeof retry !== "object" || typeof attempt !== "object")
    return attempt === retry;
  return (
    attempt.action === retry.action &&
    Math.abs(attempt.x - retry.x) < 5 &&
    Math.abs(attempt.y - retry.y) < 5
  );
}
const { beforeInput } = require("../tasks");
const stale = (reason = "Paused · The target changed. Ask again.") => {
  throw Error(reason);
};
function shifted(reason = "Paused · The target changed. Ask again.", cause) {
  throw beforeInput(reason, cause);
}

class Guard {
  constructor({
    access,
    bounds,
    read,
    approve,
    patchMatches,
    showLabel,
    delay = wait,
    reviewMode = () => "all",
    active = () => undefined,
    windowTarget,
    diagnostic = () => {},
  }) {
    Object.assign(this, {
      access,
      bounds,
      read,
      showApproval: approve,
      patchMatches,
      showLabel,
      delay,
      reviewMode,
      active,
      windowTarget,
      diagnostic,
    });
    this.reset();
  }
  get resultPending() {
    return this.awaitingScreen || this.unverifiedClick || this.unverified;
  }
  // "never" is the original limited mode persisted by older releases.
  // Only an explicit selection of the new mode covers advanced actions.
  automatic() {
    return this.reviewMode() === "automatic";
  }
  approve(proposal) {
    proposal.signal.throwIfAborted();
    if (
      this.automatic() &&
      proposal.step.action !== "mcp" &&
      !proposal.permissionOnly
    )
      return true;
    return this.showApproval(proposal);
  }
  asks(step, item, kind) {
    if (this.automatic()) return false;
    if (item?.number != null) return true;
    const mode = this.reviewMode();
    if (mode === "matters") return !!kind;
    if (mode === "never") return false;
    if (mode === "clicks")
      return step.action.includes("click") || step.action === "drag";
    return true;
  }
  reset(keepAccess = false) {
    this.preparing = null;
    this.controller?.abort();
    this.controller = new AbortController();
    // A numbered selection spans two commands and needs the original AX references.
    if (!keepAccess) this.access.close();
    this.observation = this.retry = this.cached = this.attempt = null;
    this.confirmedChange = false;
    this.observedChange = false;
    this.unverified = false;
    this.unverifiedClick = false;
    this.observedFocus = this.focusClick = null;
    this.preview = this.observedWindow = null;
    this.newPlan = false;
    this.awaitingScreen = false;
  }
  get signal() {
    return this.controller.signal;
  }
  map(observation) {
    const bounds = this.bounds();
    if (!bounds) return Promise.resolve([]);
    return this.access.run("snapshot").then((s) => {
      if (observation) observation.keyboard = s?.keyboard;
      return controlMap(s, bounds);
    });
  }
  // Bind the review to the exact control shown, even when several have
  // the same name. Never replace it with a new snapshot at this position.
  async select(item) {
    const { signal } = this;
    if (!(await this.access.run("matches", item.target))) stale();
    signal.throwIfAborted();
    const frame = await this.read();
    signal.throwIfAborted();
    if (!frame || hit([item], item.x, item.y) !== item) stale();
    this.observation = { frame, map: [item] };
    this.observedFocus = this.active();
  }
  async point(text, language) {
    const target = pointTarget(text, language);
    if (!target) return false;
    const { signal } = this;
    const item = findLabel(await this.map(), target);
    if (
      !item ||
      signal.aborted ||
      !(await this.access.run("matches", item.target)) ||
      signal.aborted
    )
      return false;
    this.showLabel({
      action: "label",
      text: target.label,
      x: item.x,
      y: item.y,
    });
    return true;
  }
  // Idle video has no control map. Remember the window at capture time,
  // not whichever window happens to be active when the first call arrives.
  async capturePreview(read) {
    const { signal } = this;
    const focus = this.active();
    const target = this.windowTarget?.(focus);
    const frame = await read();
    if (signal.aborted || !frame || focus !== this.active()) return "";
    this.preview = { frame, focus, target };
    return frame;
  }
  // Capture and accessibility belong to one observation. Begin both before
  // waiting on either, and discard a read spanning a window transition.
  async capture(read, onTransition, acknowledge) {
    const { signal } = this;
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      const current = { focus: this.active() };
      current.target = this.windowTarget?.(current.focus);
      this.preparing = current;
      current.map = this.map(current);
      // Capture can fail or be superseded before observe consumes this.
      current.map.catch(() => {});
      const frame = await read();
      signal.throwIfAborted();
      if (this.preparing !== current) return "";
      if (current.focus && current.focus !== this.active()) {
        this.preparing = null;
        if (attempt) {
          if (!onTransition) throw Error("Paused · Focus changed.");
          await onTransition(signal);
        }
        continue;
      }
      current.frame = frame;
      current.acknowledge = acknowledge;
      return frame;
    }
  }
  // Start a read only for a command, never for idle live video. Without
  // permission to share labels, model inference starts without waiting for it.
  async observe(frame, share = false) {
    const prepared =
      this.preparing?.frame === frame ? this.preparing : this.preview;
    this.preparing = this.preview = null;
    if (!frame) {
      this.requireObservation();
      this.access.close();
      return "";
    }
    this.newPlan = false;
    const matching = prepared?.frame === frame;
    this.observedFocus = matching ? prepared.focus : this.active();
    this.observedWindow = matching ? prepared.target : undefined;
    this.awaitingScreen = false;
    const current = (this.observation = matching ? prepared : { frame });
    current.map ??= this.map(current);
    const controls = share && (await current.map);
    if (
      this.observation !== current ||
      (this.observedFocus && this.active() !== this.observedFocus)
    )
      return "";
    current.acknowledge?.();
    return share ? hints(controls, current.keyboard?.editable) : "";
  }
  async bindInsertion() {
    const signal = this.signal;
    const frame = await this.capturePreview(() => this.read(true));
    signal.throwIfAborted();
    if (!frame) throw Error("Select the field again. Nothing was typed.");
    await this.observe(frame, false);
    signal.throwIfAborted();
    this.keyboardTarget();
  }
  keyboardTarget() {
    if (!this.windowTarget) return;
    const target = this.observedWindow;
    const current = this.windowTarget(this.active());
    if (!current || !target)
      throw beforeInput("No shared keyboard target.", "display");
    if (current.pid !== target.pid || current.window_id !== target.window_id)
      throw beforeInput("The active window changed.", "window");
    return target;
  }
  takeFrame() {
    const cached = this.cached;
    this.cached = null;
    return cached &&
      cached.focus === this.active() &&
      performance.now() - cached.at < 180
      ? cached.frame
      : null;
  }
  requireObservation() {
    this.observation = this.cached = this.preparing = this.preview = null;
    this.observedWindow = null;
    this.awaitingScreen = true;
  }
  invalidate() {
    this.requireObservation();
    this.focusClick = this.retry = null;
    this.unverified = this.unverifiedClick = false;
  }
  websiteRequested() {
    this.invalidate();
    return "Website requested in the default browser. Remaining steps were skipped. Check the new screen before continuing the original task. If still loading, wait. Never open it twice.";
  }
  // A new foreground window invalidates every pending action, including
  // later tool calls already queued in the same model response.
  focusChanged(step) {
    this.invalidate();
    const click = step.action.includes("click");
    this.focusClick = click ? { x: step.x, y: step.y } : null;
    this.unverified = this.unverifiedClick = false;
    this.retry = click ? this.attempt : null;
    return (
      (click ? "Click sent. " : "") +
      "The foreground window changed. Remaining actions were skipped. Inspect the new screen. Do not repeat the input or assume it worked."
    );
  }
  async keyboardArea(keyboard, check, signal) {
    signal.throwIfAborted();
    let snapshot = await this.access.run("keyboard");
    signal.throwIfAborted();
    // Windows UI Automation can briefly omit focus during a repaint.
    // Retry only a read, only in the exact window captured with the frame.
    const expected = this.observedWindow;
    const matchesWindow = (target) =>
      expected &&
      target &&
      target.pid === expected.pid &&
      target.window_id === expected.window_id;
    if (!snapshot?.keyboard && matchesWindow(snapshot?.nativeWindow)) {
      await this.delay(60, undefined, { signal });
      signal.throwIfAborted();
      await check();
      signal.throwIfAborted();
      if (matchesWindow(this.keyboardTarget())) {
        snapshot = await this.access.run("keyboard");
        signal.throwIfAborted();
        this.keyboardTarget();
        if (!matchesWindow(snapshot?.nativeWindow)) snapshot = null;
      }
    }
    const field =
      expected &&
      snapshot?.nativeWindow &&
      !matchesWindow(snapshot.nativeWindow)
        ? undefined
        : snapshot?.keyboard;
    if (!sameField(keyboard, field)) {
      this.diagnostic(
        !field
          ? "focus-missing"
          : field.id !== keyboard.id
            ? "identity-changed"
            : "bounds-changed",
      );
      shifted("Paused · Keyboard focus changed. Nothing was typed.", "field");
    }
    await check();
    const display = this.bounds();
    if (
      !display ||
      field.x < display.x ||
      field.y < display.y ||
      field.x + field.width > display.x + display.width ||
      field.y + field.height > display.y + display.height
    )
      stale("Paused · The focused control is outside the shared screen.");
    return {
      x: (field.x - display.x) / display.width,
      y: (field.y - display.y) / display.height,
      width: field.width / display.width,
      height: field.height / display.height,
    };
  }
  async checkKeyboard(proposal, step, check) {
    const { signal } = this;
    const { keyboard } = proposal;
    const verify = async () => {
      if (proposal.screenOnly) {
        await check();
        signal.throwIfAborted();
        return;
      }
      const area = await this.keyboardArea(keyboard, check, signal);
      signal.throwIfAborted();
      if (
        proposal.area &&
        Object.keys(area).some((k) => area[k] !== proposal.area[k])
      )
        stale("Paused · The display changed. Check the primary screen.");
      return area;
    };
    // Let a closing review panel, caret blink or focus animation settle.
    // Retry only observations. The driver has not received any keys yet.
    const compare = async (frame) => {
      let current, area;
      for (const ms of [0, 130, 380]) {
        if (ms) await this.delay(ms);
        signal.throwIfAborted();
        await check();
        area = await verify();
        current = await this.read(true);
        signal.throwIfAborted();
        if (!current) stale("Paused · No screen image. Check screen sharing.");
        if (this.patchMatches(frame, current, step, area)) {
          await verify();
          if (ms) this.diagnostic("repaint-settled");
          return null;
        }
      }
      return { frame: current, area };
    };
    const fresh = await compare(proposal.frame);
    if (!fresh) return;
    if (proposal.screenOnly)
      shifted("Paused · The target changed on screen.", "pixels");
    if (proposal.reobserve)
      shifted("Paused · The field changed before input.", "field");
    this.diagnostic("field-preview-renewed");
    // A lasting visual change requires a new decision on the same field.
    // Never switch targets, retry a keystroke or loop approval dialogs.
    await verify();
    if (!(await this.approve({ step, signal, ...fresh, changed: true })))
      throw Error("Action cancelled");
    signal.throwIfAborted();
    await this.delay(85);
    signal.throwIfAborted();
    await check(true);
    if (await compare(fresh.frame)) {
      this.diagnostic("persistent-repaint");
      shifted(
        "Paused · Wait for the field to settle before continuing.",
        "field",
      );
    }
    this.observation = { frame: fresh.frame, map: null };
  }
  async before(
    step,
    check,
    {
      requireReview = false,
      preflight = false,
      checkAtDispatch = false,
      model = false,
    } = {},
  ) {
    const { signal, observation } = this;
    if (this.automatic()) requireReview = false;
    this.cached = null;
    signal.throwIfAborted();
    if (this.awaitingScreen) throw Error("Paused · Waiting for a new screen.");
    if (
      this.observedFocus &&
      this.active() !== this.observedFocus &&
      mutates(step)
    )
      shifted("Paused · Focus changed.", "window");
    if (this.unverified && !observation?.map && mutates(step))
      throw Error("Paused · Waiting for a new screen.");
    const click = step.action.includes("click");
    if (
      !model &&
      click &&
      this.focusClick &&
      repeats({ x: step.x, y: step.y }, this.focusClick)
    )
      stale("Paused · Click already sent. Check the new window.");
    const item =
      click && step.x != null && observation
        ? hit(await (observation.map ??= this.map()), step.x, step.y)
        : null;
    signal.throwIfAborted();
    if (mutates(step)) {
      this.attempt = signature(step, item);
      if (!model && repeats(this.attempt, this.retry))
        throw Error("Paused · That action had no visible effect.");
    }
    const review =
      needsReview(step) ||
      (this.reviewMode() === "matters" &&
        step.action === "press" &&
        step.effect &&
        step.effect !== "none");
    if (!click && !review) return {};
    await check();
    let frame = observation?.frame ?? (await this.read());
    signal.throwIfAborted();
    if (!frame) stale("Paused · No screen image. Check screen sharing.");
    if (!observation && !this.observation)
      this.observation = { frame, map: null };
    let keyboard;
    if (this.observedFocus && ["type", "press"].includes(step.action)) {
      // Reuse the local fingerprint taken alongside the model image. Within
      // a batch, read the field following the previous step before review.
      if (observation?.pinnedField) keyboard = observation.pinnedField;
      else if (observation?.map) {
        await observation.map;
        keyboard = observation.keyboard;
      } else keyboard = (await this.access.run("keyboard"))?.keyboard;
      signal.throwIfAborted();
      await check();
    }
    // A saved sequence can outlive the connection for which someone
    // reduced model prompts. Always review its sensitive steps.
    let area;
    const kind =
      review &&
      !this.automatic() &&
      (requireReview || this.reviewMode() !== "never")
        ? cost(step, {
            item,
            app: ["press", "type"].includes(step.action) ? frontApp() : null,
          }) ||
          ((click && (!item?.name || step.action === "right_click")) ||
          ["drag", "copy_region"].includes(step.action)
            ? "unknown"
            : null)
        : null;
    const reobserve =
      this.automatic() ||
      (!requireReview && item?.number == null && this.reviewMode() === "never");
    if (review && (requireReview || this.asks(step, item, kind))) {
      if (keyboard) {
        // A previous click or shortcut can leave an older screen in the
        // batch. Show the actual destination before asking for consent.
        area = await this.keyboardArea(keyboard, check, signal);
        signal.throwIfAborted();
        frame = await this.read();
        signal.throwIfAborted();
        if (!frame) stale("Paused · No screen image. Check screen sharing.");
        await check();
      }
      if (
        !(await this.approve({
          step,
          item,
          frame,
          signal,
          area,
          kind,
          allowSpoken:
            !requireReview &&
            !kind &&
            item?.number == null &&
            ((step.action === "click" && !!item?.name) ||
              (step.action === "type" && !/[\r\n]/.test(step.text))),
        }))
      )
        throw Error("Action cancelled");
      signal.throwIfAborted();
      await this.delay(85);
      signal.throwIfAborted();
      await check(true);
    }
    // Validate the focused control immediately before dispatch, after the
    // driver has connected. A blinking video outside this field is irrelevant.
    if (keyboard) return { keyboard, frame, area, reobserve };
    // Without a native field identity compare the entire original screen.
    // Wait for the driver before checking, just like field-bound input.
    if (checkAtDispatch && ["type", "press"].includes(step.action))
      return { frame, screenOnly: true };
    // Cua does not move the pointer before dispatch. Production checks the
    // approved target once, immediately before sending input.
    if ((preflight || checkAtDispatch) && (click || step.action === "drag")) {
      const proposal = { frame, target: item?.target, item, reobserve };
      if (checkAtDispatch) return proposal;
      await this.recheck(proposal, step, { check }, true);
      await check();
      return proposal;
    }
    // A target must still look as it did in the proposal after confirmation.
    // This also protects unlabelled controls and apps with no accessibility API.
    {
      const now = await this.read();
      signal.throwIfAborted();
      if (!this.patchMatches(frame, now, step))
        shifted(
          step.action.includes("click")
            ? "Paused · The target changed near the click."
            : "Paused · The target changed on screen.",
          "pixels",
        );
    }
    await check();
    return item ? { frame, target: item.target, item } : { frame };
  }
  async recheck(proposal, step, context, afterReview = false) {
    const { target, frame, item } = proposal;
    const { signal } = this;
    const verifyIdentity = async () => {
      signal.throwIfAborted();
      if (target && !(await this.access.run("matches", target))) shifted();
      signal.throwIfAborted();
    };
    const read = async (verify = true) => {
      if (verify) await verifyIdentity();
      signal.throwIfAborted();
      const image = await this.read();
      signal.throwIfAborted();
      if (!image) stale();
      return image;
    };
    const changed =
      step.action === "drag"
        ? "Paused · The drag target changed."
        : "Paused · The target changed near the click.";
    // Dispatch always verifies the native identity. The earlier post-dialog
    // check only needs to query accessibility if the preview changed.
    const now = await read(!afterReview);
    if (this.patchMatches(frame, now, step)) return;
    if (!context) shifted(changed, "pixels");
    // A closing dialog, pointer or animation can appear in one video frame.
    // Retry the observation once, never the input, even without an AX label.
    await this.delay(125);
    signal.throwIfAborted();
    await context.check();
    const preview = await read();
    if (this.patchMatches(frame, preview, step)) return;
    // A verified, centered button can share the preview rectangle with
    // animated content. Compare the entire button plus its border instead,
    // only after revalidating its native identity in the original window.
    if (
      target &&
      item?.target === target &&
      centerButton(step, item) &&
      item.w >= 10 &&
      item.h >= 8 &&
      this.patchMatches(frame, preview, step, {
        x: item.left / 1000,
        y: item.top / 1000,
        width: item.w / 1000,
        height: item.h / 1000,
      })
    ) {
      await verifyIdentity();
      return;
    }
    // Never transfer an approval to a changed image. Only the original,
    // verified control may receive one fresh review for a single click.
    if (
      proposal.reobserve ||
      proposal.renewed ||
      !target ||
      item?.target !== target ||
      step.action !== "click"
    )
      shifted(changed, "pixels");
    await context.check();
    signal.throwIfAborted();
    if (
      !(await this.approve({
        step,
        item,
        frame: preview,
        signal,
        changed: true,
      }))
    )
      throw Error("Action cancelled");
    signal.throwIfAborted();
    await this.delay(85);
    signal.throwIfAborted();
    await context.check(true);
    if (context.restore) {
      await verifyIdentity();
      await context.restore();
    }
    const fresh = await read();
    if (!this.patchMatches(preview, fresh, step)) shifted(changed, "pixels");
    await context.check();
    signal.throwIfAborted();
    proposal.frame = preview;
    proposal.renewed = true;
    // Feedback must be measured from the confirmed hover state.
    this.observation = { frame: preview, map: null };
  }
  // A model wait sends no input. A window transition ends the old batch
  // without spending an input retry or assuming a previous click succeeded.
  async waitForScreen() {
    this.cached = null;
    const { signal } = this;
    signal.throwIfAborted();
    const focus = this.observedFocus ?? this.active();
    if (this.active() === focus) {
      await this.settle(400);
      signal.throwIfAborted();
      if (this.active() === focus) return "";
    }
    this.requireObservation();
    return "The foreground window changed while waiting. Remaining actions were skipped. Inspect the new screen before continuing. Do not repeat previous input.";
  }
  // Wait for a changed, settled desktop. The timeout bounds observation, never retries input.
  async settle(limit) {
    const { signal, observation } = this;
    if (!observation?.frame) {
      await this.delay(limit, undefined, { signal });
      return;
    }
    let last;
    const deadline = performance.now() + limit;
    for (const ms of [24, 42, 64, 92, 125, 155, 190]) {
      const remaining = deadline - performance.now();
      if (remaining <= 0) break;
      await this.delay(Math.min(ms, remaining), undefined, { signal });
      signal.throwIfAborted();
      const now = await this.read();
      signal.throwIfAborted();
      if (!now) continue;
      if (now !== observation.frame && last === now) return;
      last = now;
    }
  }
  // Only continue a click → type pair when the original writable field
  // already held focus. Never infer a successful toggle or submit from focus.
  async retainedField(step, field, signal) {
    const display = this.bounds();
    if (
      !field?.editable ||
      !display ||
      !this.observedFocus ||
      this.active() !== this.observedFocus
    )
      return;
    const x = display.x + (display.width * step.x) / 1000;
    const y = display.y + (display.height * step.y) / 1000;
    if (!(
      x > field.x &&
      x < field.x + field.width &&
      y > field.y &&
      y < field.y + field.height
    ))
      return;
    const current = await this.access.run("keyboard");
    signal.throwIfAborted();
    if (
      this.active() === this.observedFocus &&
      sameField(field, current?.keyboard)
    )
      return field;
  }
  // Screen coordinates belong to the view the model actually received.
  // Never authorize another target from a local post-action image. Keep
  // same-field typing together. Cua handles longer, named run_steps plans.
  finishPlan(step, following) {
    if (!mutates(step)) return false;
    this.newPlan = true;
    if (following?.action === "wait") return false;
    if (step.action === "type" && ["type", "press"].includes(following?.action))
      return false;
    if (
      step.action === "click" &&
      following?.action === "type" &&
      this.observation?.pinnedField
    )
      return false;
    return true;
  }
  async after(step, more, fresh = false, target, following) {
    this.confirmedChange = false;
    this.observedChange = false;
    if (!mutates(step)) return "";
    const { signal, observation } = this;
    if (!observation) return "";
    const next = async () => {
      signal.throwIfAborted();
      const frame = await this.read(fresh);
      signal.throwIfAborted();
      if (!frame) throw Error("No current screen. Paused.");
      return frame;
    };
    const local =
      (step.action.includes("click") || step.action === "drag") &&
      Number.isFinite(step.x) &&
      Number.isFinite(step.y);
    const unchanged = (frame) => {
      if (frame === observation.frame) return true;
      if (!local || !this.patchMatches(observation.frame, frame, step))
        return false;
      if (step.action !== "drag") return true;
      // Endpoint checks protect the targets before dispatch. Afterwards the
      // visible effect can be anywhere between them, including a thin line.
      // Pixel differences are evidence for the model, never verification.
      return this.patchMatches(observation.frame, frame, step, {
        x: Math.min(step.x, step.toX) / 1000,
        y: Math.min(step.y, step.toY) / 1000,
        width: Math.abs(step.toX - step.x) / 1000,
        height: Math.abs(step.toY - step.y) / 1000,
      });
    };
    // A blink or animation must not turn a failed toggle into success.
    // Read the same window and control locally, alongside the post-click frame.
    const control = target?.control;
    const binary =
      step.action === "click" && typeof control?.selected === "boolean";
    // Never cache this frame across a potentially slow accessibility query.
    const [image, state] = await Promise.all([
      next(),
      binary ? this.access.run("snapshot") : null,
    ]);
    signal.throwIfAborted();
    let frame = image;
    const findControl = (snapshot) =>
      binary && snapshot?.window === target.window
        ? snapshot.controls?.find(
            (c) =>
              c.id === control.id &&
              c.role === control.role &&
              c.name === control.name,
          )
        : null;
    let match = findControl(state);
    // Native controls may publish their new state one UI tick later. Only
    // poll the same, still-present control. Never retry the input itself.
    if (binary && match?.selected === control.selected) {
      await this.delay(120, undefined, { signal });
      signal.throwIfAborted();
      match = findControl(await this.access.run("snapshot"));
      signal.throwIfAborted();
    }
    const confirmed =
      binary &&
      typeof match?.selected === "boolean" &&
      match.selected !== control.selected;
    let same = binary ? !confirmed : unchanged(frame);
    if (same && !binary) {
      await this.delay(120, undefined, { signal });
      frame = await next();
      same = unchanged(frame);
    }
    const pinnedField =
      same &&
      more &&
      !target &&
      step.action === "click" &&
      following?.action === "type"
        ? await this.retainedField(step, observation.keyboard, signal)
        : undefined;
    signal.throwIfAborted();
    this.unverified = same && !pinnedField;
    this.unverifiedClick =
      this.unverified && local && step.action.includes("click");
    this.retry = same ? this.attempt : null;
    this.focusClick = null;
    this.cached =
      binary || pinnedField || this.unverified
        ? null
        : { frame, at: performance.now(), focus: this.active() };
    // Another complete call can arrive in this same model response.
    // Keep its baseline, but never reuse the previous control identities.
    this.observation = { frame, map: null, pinnedField };
    this.confirmedChange = confirmed;
    // A changed view is evidence of activity, not confirmation of the goal.
    this.observedChange = !same;
    if (pinnedField)
      return "The same writable field still has focus. Do not repeat the click.";
    if (confirmed)
      return (
        "Accessibility confirmed the same control is now " +
        (match.selected ? "selected or on." : "unselected or off.") +
        " Check the rest of the goal."
      );
    if (binary)
      return "Click sent. The control state change could not be confirmed. Inspect the new screen. Do not retry the click.";
    return this.unverified
      ? (this.unverifiedClick ? uncertainClick : uncertain) +
          (more ? " Remaining actions were skipped." : "")
      : changed;
  }
}
module.exports = { Guard, needsReview, mutates };
