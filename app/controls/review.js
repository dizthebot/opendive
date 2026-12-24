const path = require("node:path");
const { reviewBounds } = require("../bar-bounds");
const {
  BrowserWindow,
  ipcMain,
  globalShortcut,
  screen,
  nativeImage,
  nativeTheme,
} = require("electron");

// Compare the same patch of the proposed and current view. This catches a
// moving target even when the app offers no usable accessibility metadata.
function region(frame, step, marker, compare = false) {
  const image =
    typeof frame === "string" ? nativeImage.createFromDataURL(frame) : frame;
  const { width, height } = image.getSize();
  if (!width || !height) throw Error("Cannot check the current screen.");
  if (!step.action.includes("click")) return image;
  // Capture caps the long edge at 1440. On a 32:9 desktop a fixed patch
  // would cover twice as much in each direction as on a 16:9 desktop.
  // Keep the full preview for the user and scale only the comparison.
  const scale = compare
    ? Math.max(0.5, Math.min(1, (height * 16) / (width * 9)))
    : 1;
  const w = Math.min(Math.round(240 * scale), width),
    h = Math.min(Math.round(108 * scale), height);
  const x = Math.min(
    width - w,
    Math.max(0, Math.round((step.x * width) / 1000 - w / 2)),
  );
  const y = Math.min(
    height - h,
    Math.max(0, Math.round((step.y * height) / 1000 - h / 2)),
  );
  if (marker) {
    marker.x = Math.min(width - 1, Math.round((step.x * width) / 1000)) - x;
    marker.y = Math.min(height - 1, Math.round((step.y * height) / 1000)) - y;
  }
  return image.crop({ x, y, width: w, height: h });
}
function fieldPatch(image, field) {
  const size = image.getSize();
  if (!size.width || !size.height)
    throw Error("Cannot check the current screen.");
  const x = Math.max(0, Math.floor(field.x * size.width) - 6);
  const y = Math.max(0, Math.floor(field.y * size.height) - 6);
  return image.crop({
    x,
    y,
    width:
      Math.min(
        size.width,
        Math.ceil((field.x + field.width) * size.width) + 6,
      ) - x,
    height:
      Math.min(
        size.height,
        Math.ceil((field.y + field.height) * size.height) + 6,
      ) - y,
  });
}
function patchMatches(old, current, step, field) {
  if (!old || !current) return false;
  if (old === current) return !nativeImage.createFromDataURL(old).isEmpty();
  if (step.action === "drag" && !field)
    return (
      patchMatches(old, current, { action: "click", x: step.x, y: step.y }) &&
      patchMatches(old, current, { action: "click", x: step.toX, y: step.toY })
    );
  const previous = nativeImage.createFromDataURL(old);
  const next = nativeImage.createFromDataURL(current);
  const size = previous.getSize(),
    other = next.getSize();
  if (size.width !== other.width || size.height !== other.height) return false;
  const sample = (image) =>
    field ? fieldPatch(image, field) : region(image, step, null, true);
  const a = sample(previous),
    b = sample(next);
  const first = a.toBitmap(),
    second = b.toBitmap();
  if (!first.length || first.length !== second.length) return false;
  // Ignore small JPEG fluctuations and a blinking caret, not a new button.
  let different = 0;
  const limit = Math.min(320, Math.ceil((first.length / 4) * 0.003));
  for (let i = 0; i < first.length; i += 4) {
    if (
      Math.abs(first[i] - second[i]) +
        Math.abs(first[i + 1] - second[i + 1]) +
        Math.abs(first[i + 2] - second[i + 2]) >
        84 &&
      ++different > limit
    )
      return false;
  }
  return true;
}

let pending,
  counter = 0;
const shortcut = "CommandOrControl+Shift+Enter";
function approve(
  { step, item, frame, signal, area, kind, changed = false },
  tr,
  {
    locale = "en",
    display,
    anchor,
    globalKeys = true,
    onShortcut,
    listen,
    onVisible,
  } = {},
) {
  if (signal.aborted || pending) return Promise.resolve(false);
  const click = step.action.includes("click");
  const details =
    step.action === "drag"
      ? [step.x, step.y].map((n) => Math.round(n / 10) + "%").join(", ") +
        " → " +
        [step.toX, step.toY].map((n) => Math.round(n / 10) + "%").join(", ")
      : click
        ? (item?.number ? "#" + item.number + " · " : "") +
          (item ? item.name + " · " : "") +
          Math.round(step.x / 10) +
          "%, " +
          Math.round(step.y / 10) +
          "%"
        : step.action === "record"
          ? step.seconds + " s"
          : step.action === "copy_region"
            ? tr("Replace the clipboard with a screenshot")
            : step.text;
  const action = tr(
    {
      mcp: "OpenDive · MCP request",
      cua: "Cua Driver · Shared with model",
      launch: "Open installed app",
      visit: "Open website",
      drag: "Drag",
      click: "Click",
      double_click: "Double-click",
      right_click: "Right-click",
      record: "Record screen",
      copy_region: "Copy screenshot",
      press: "Press keys",
      type: "Type text",
    }[step.action],
  );
  const marker = click ? {} : null;
  let picture = click ? region(frame, step, marker).toDataURL() : null;
  if (area)
    picture = fieldPatch(
      nativeImage.createFromDataURL(frame),
      area,
    ).toDataURL();
  if (step.action === "copy_region") {
    const image = region(frame, step),
      { width, height } = image.getSize();
    picture = image
      .crop({
        x: Math.floor((width * step.x) / 1000),
        y: Math.floor((height * step.y) / 1000),
        width: Math.max(1, Math.floor((width * step.w) / 1000)),
        height: Math.max(1, Math.floor((height * step.h) / 1000)),
      })
      .resize(
        width * step.w > height * step.h ? { width: 320 } : { height: 180 },
      )
      .toDataURL();
  }
  return new Promise((resolve) => {
    const placement = () => {
      const bounds =
        anchor && !anchor.isDestroyed() && anchor.isVisible()
          ? anchor.getBounds()
          : null;
      const monitor = bounds
        ? screen.getDisplayMatching(bounds)
        : (!anchor && display) ||
          screen.getAllDisplays().find((d) => d.id === display?.id) ||
          screen.getPrimaryDisplay();
      return reviewBounds(monitor.workArea, bounds);
    };
    const panel = new BrowserWindow({
      focusable: false,
      frame: false,
      resizable: false,
      show: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      ...placement(),
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#211923" : "#fffcf8",
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        // The hidden panel must decode the preview before it can be shown.
        backgroundThrottling: false,
        preload: path.join(__dirname, "review-preload.js"),
      },
    });
    const windows = process.platform === "win32" ? require("../native") : null;
    const handle = windows && panel.getNativeWindowHandle().readBigUInt64LE();
    const raise = () => {
      if (!windows?.raiseReview(handle)) panel.moveTop();
    };
    const reposition = () => {
      if (pending !== panel || panel.isDestroyed()) return;
      const bounds = panel.getBounds();
      const next = placement();
      if (Object.keys(next).some((key) => bounds[key] !== next[key])) {
        panel.setBounds(next);
        if (panel.isVisible()) raise();
      }
    };
    const visible = () =>
      !panel.isDestroyed() && panel.isVisible() && !panel.isMinimized();
    const exposed = () =>
      visible() && (!windows || windows.reviewExposed(handle));
    let watch, listener;
    const trusted = (event) =>
      !panel.isDestroyed() &&
      event.sender === panel.webContents &&
      event.senderFrame === panel.webContents.mainFrame;
    const respond = (event, allow) => {
      if (!trusted(event)) return;
      if (allow === true && ready && !exposed()) return raise();
      finish(allow === true);
    };
    const painted = (event) => {
      if (!trusted(event) || ready || pending !== panel) return;
      onVisible?.(true);
      announced = true;
      reposition();
      panel.showInactive();
      if (windows && !visible()) return cancel();
      raise();
      if (windows) {
        // Repair a late z-order change without stealing focus. Do not
        // continuously fight another app that insists on being topmost.
        let covered = false;
        watch = setInterval(() => {
          if (!visible()) return cancel();
          if (exposed()) covered = false;
          else if (!covered) {
            covered = true;
            raise();
          }
        }, 350);
      }
      ready = true;
      if (listen) {
        listener = listen((allow) => {
          if (pending !== panel || signal.aborted || !ready) return;
          if (allow && !exposed()) return raise();
          finish(allow);
        });
        panel.webContents.send("voiceHint", listener.words);
      }
      registered =
        globalKeys &&
        globalShortcut.register(shortcut, () => {
          if (pending !== panel || signal.aborted || !visible()) return;
          if (!exposed()) return raise();
          onShortcut?.();
          finish(true);
        });
      if (registered)
        panel.webContents.send(
          "binding",
          process.platform === "darwin" ? "⌘ ⇧ ↵" : "Ctrl + Shift + Enter",
        );
    };
    let announced = false,
      registered = false,
      ready = false;
    const finish = (answer = false) => {
      if (pending !== panel) return;
      const approved = answer && ready && !signal.aborted && visible();
      pending = null;
      anchor?.off("move", reposition);
      anchor?.off("resize", reposition);
      screen.off("display-removed", reposition);
      screen.off("display-metrics-changed", reposition);
      listener?.close();
      clearInterval(watch);
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      ipcMain.off("opendive:review", respond);
      ipcMain.off("opendive:painted", painted);
      if (registered) globalShortcut.unregister(shortcut);
      if (!panel.isDestroyed()) panel.destroy();
      if (announced) onVisible?.(false);
      resolve(approved);
    };
    const cancel = () => finish(false);
    pending = panel;
    counter++;
    const timer = setTimeout(cancel, 24000);
    signal.addEventListener("abort", cancel, { once: true });
    ipcMain.on("opendive:review", respond);
    ipcMain.on("opendive:painted", painted);
    panel.webContents.once("preload-error", cancel);
    anchor?.on("move", reposition);
    anchor?.on("resize", reposition);
    screen.on("display-removed", reposition);
    screen.on("display-metrics-changed", reposition);
    panel.once("hide", cancel);
    panel.once("minimize", cancel);
    panel.on("closed", cancel);
    panel.webContents.once("render-process-gone", cancel);
    panel.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    panel.webContents.on("will-navigate", (e) => e.preventDefault());
    panel.setContentProtection(true);
    panel.setAlwaysOnTop(true, "floating");
    panel.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    panel
      .loadFile(path.join(__dirname, "review.html"))
      .then(() => {
        if (pending !== panel) return;
        panel.webContents.send("proposal", {
          locale,
          action: kind ? action + " · " + kind : action,
          details,
          picture,
          marker,
          shortcut: "",
          title: changed
            ? tr("Target looks different")
            : tr("Review this action"),
          cancel: tr("Cancel"),
          allow: tr("Allow once"),
          note: area
            ? tr("Check the focused field before allowing keyboard input.")
            : changed
              ? tr("Review the new image before allowing this click.")
              : globalKeys
                ? tr("Check the active app before continuing. Esc cancels.")
                : tr("Check the active app before continuing."),
        });
      })
      .catch(cancel);
  });
}
module.exports = {
  approve,
  patchMatches,
  reviewing: () => !!pending,
  reviewCount: () => counter,
};
