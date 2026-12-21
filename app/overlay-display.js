const { plainReply } = require("./reader");

// The bar can move to a different display from the one used for desktop
// actions. Never move a guide, a click target or a number to follow a reply.
module.exports = function overlayDisplay({
  overlay,
  bar,
  screen,
  shared,
  allowCaption,
}) {
  let marks, reply, marksTimer, replyTimer;

  function show(display) {
    const b = overlay.getBounds();
    if (
      !overlay.isVisible() ||
      ["x", "y", "width", "height"].some((k) => b[k] !== display.bounds[k])
    )
      overlay.setBounds(display.bounds);
    if (!overlay.isVisible()) overlay.showInactive();
  }
  function clearCaption() {
    if (!reply) return;
    clearTimeout(replyTimer);
    reply = undefined;
    if (overlay.isDestroyed()) return;
    overlay.webContents.send("mark", { action: "caption", text: "" });
    if (marks === undefined) overlay.hide();
  }
  function clear() {
    clearTimeout(marksTimer);
    clearTimeout(replyTimer);
    marks = reply = undefined;
    if (overlay.isDestroyed()) return;
    overlay.hide();
    overlay.webContents.send("clear");
  }
  function mark(step, guide) {
    if (overlay.isDestroyed()) return;
    const display = shared();
    if (step.action === "numbers" || (reply && reply.display !== display.id))
      clearCaption();
    marks = display.id;
    show(display);
    overlay.webContents.send("mark", { ...step, guide });
    clearTimeout(marksTimer);
    if (step.action !== "numbers")
      marksTimer = setTimeout(() => {
        marks = undefined;
        if (!reply) return clear();
        if (!overlay.isDestroyed()) overlay.webContents.send("clear", "marks");
      }, 7000);
  }
  function position() {
    if (!reply) return;
    if (
      overlay.isDestroyed() ||
      bar.isDestroyed() ||
      !bar.isVisible() ||
      !allowCaption()
    )
      return clearCaption();
    const b = bar.getBounds();
    const display = screen.getDisplayMatching(b);
    if (marks !== undefined && marks !== display.id) return clearCaption();
    const { bounds, workArea } = display;
    const left = workArea.x - bounds.x + 12;
    const top = workArea.y - bounds.y + 12;
    const right = left + workArea.width - 24;
    const bottom = top + workArea.height - 24;
    const above = Math.min(bottom, b.y - bounds.y - 10);
    const below = Math.max(top, b.y - bounds.y + b.height + 10);
    if (right - left < 80 || Math.max(above - top, bottom - below) < 48)
      return clearCaption();
    reply.display = display.id;
    show(display);
    overlay.webContents.send("mark", {
      action: "caption",
      text: reply.text,
      streaming: reply.streaming,
      x: b.x - bounds.x + b.width / 2,
      above,
      below,
      top,
      bottom,
      left,
      right,
    });
  }
  function caption(raw, streaming = false) {
    if (!allowCaption()) return clearCaption();
    const cleaned = plainReply(raw);
    if (!cleaned) return clearCaption();
    const chars = Array.from(cleaned);
    const text =
      chars.length > 280
        ? chars.slice(0, 279).join("").trimEnd() + "…"
        : cleaned;
    clearTimeout(replyTimer);
    if (!reply || reply.text !== text || reply.streaming !== streaming) {
      reply = { text, streaming };
      position();
    }
    if (reply) replyTimer = setTimeout(clearCaption, streaming ? 20000 : 6500);
  }
  bar.on("move", position);
  bar.on("resize", position);
  bar.on("hide", clearCaption);
  return { caption, clearCaption, mark, clear, position };
};
