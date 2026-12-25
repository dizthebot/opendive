// Opt-in interactive test. Only dispatch to a button in our own child process.
// Do not use a shared desktop while running this test.
const { app, BrowserWindow, screen } = require("electron");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: wait } = require("node:timers/promises");
const { Cua } = require("../app/cua");
const { nativeStep } = require("../app/cua-actions");
const { Guard } = require("../app/controls/guard");
const { platformAccess } = require("../app/controls/platform");
assert.equal(process.platform, "win32");
const win = require("../app/native");
app.setPath(
  "userData",
  fs.mkdtempSync(path.join(process.env.TEMP, "opendive-focus-")),
);
app.commandLine.appendSwitch("force-renderer-accessibility");

// On the hosted Windows ARM image an on-screen, topmost fixture can be
// denied foreground activation. Never send a desktop click in that state.
// Require a real background delivery to this child's exact UIA element.
async function checkBackground(cua, target, window_id, handle, clicks) {
  console.warn(
    "::warning::Windows ARM runner did not grant foreground. Checking refusal and native background delivery only.",
  );
  assert.notEqual(win.active(), handle);
  const step = { action: "click", x: 500, y: 500 };
  const bounds = screen.getPrimaryDisplay().bounds;
  const signal = new AbortController().signal;
  await assert.rejects(
    nativeStep(cua, step, null, bounds, signal, async () => {
      assert.notEqual(win.active(), handle);
      throw Error("Test window unavailable");
    }),
    /Test window unavailable/,
  );
  assert.equal(clicks(), 0);
  const nativeWindow = { pid: target.pid, window_id };
  // Chromium may expose the HWND before its UIA provider is ready on ARM.
  // Retry only discovery, never delivery. Fail immediately on ambiguity.
  let buttons = [];
  for (let i = 0; i < 6 && !buttons.length; i++) {
    if (i) await wait(200);
    assert(target.connected);
    const state = await cua.call("get_window_state", {
      ...nativeWindow,
      include_screenshot: false,
      include_accessibility_tree: true,
      full_output: true,
    });
    assert.equal(state.pid, target.pid);
    assert.equal(state.window_id, window_id);
    buttons = state.elements.filter(
      (e) => e.role === "Button" && e.label === "OpenDive test",
    );
  }
  assert.equal(buttons.length, 1);
  const { x, y, w: width, h: height } = buttons[0].frame;
  const item = {
    role: "button",
    x: 500,
    y: 500,
    nativeWindow,
    target: { control: { x, y, width, height, name: buttons[0].label } },
  };
  const restricted = Object.create(cua);
  restricted.call = async (name, args, ...rest) => {
    assert(target.connected);
    if (name === "click") {
      assert.equal(args.delivery_mode, "background");
      assert(args.element_token);
    } else assert.equal(name, "get_window_state");
    return cua.call(name, args, ...rest);
  };
  const result = await nativeStep(
    restricted,
    step,
    null,
    bounds,
    signal,
    async () => assert(target.connected),
    item,
  );
  await wait(500);
  assert.equal(result.delivery.mode, "background");
  assert.equal(clicks(), 1);
  console.log("Foreground input blocked. One background click received.");
}

async function test() {
  const bounds = screen.getPrimaryDisplay().bounds;
  const w = new BrowserWindow({
    width: 480,
    height: 320,
    x: Math.round(bounds.width / 2) - 240,
    y: Math.round(bounds.height / 2) - 160,
    show: false,
    frame: false,
    webPreferences: { backgroundThrottling: false },
  });
  const self = w.getNativeWindowHandle().readBigUInt64LE();
  if (process.send) {
    const destination = BigInt(process.argv.at(-1));
    const timer = setTimeout(() => app.exit(1), 45000);
    process.on("disconnect", () => app.exit(0));
    await w.loadURL(
      "data:text/html," +
        encodeURIComponent(
          '<style>body{margin:0;display:grid;place-items:center;height:100vh;background:#f8e5d6}button{width:280px;height:120px;background:#30202e;border-radius:20px;color:white;font:18px system-ui}input{position:absolute;top:24px}</style><input autofocus aria-label="Test input"><button onclick="document.title=String(++clicks)">OpenDive test</button><script>window.clicks=0;let start;onmousedown=e=>start=e.clientX;onmouseup=e=>{if(e.clientX-start>65)document.title="dragged"}</script>',
        ),
    );
    w.on("page-title-updated", (_, title) => {
      if (title === "dragged") {
        process.send({ dragged: true });
        return;
      }
      if (!Number(title)) return;
      w.setAlwaysOnTop(false);
      win.focus(destination);
      process.send({ clicks: Number(title) });
    });
    w.setAlwaysOnTop(true);
    w.show();
    await wait(250);
    w.show();
    w.focus();
    await wait(350);
    await w.webContents.executeJavaScript(
      'document.querySelector("input").focus()',
    );
    const r = w.getBounds();
    assert(Math.abs(r.x + r.width / 2 - bounds.width / 2) <= 1);
    assert(Math.abs(r.y + r.height / 2 - bounds.height / 2) <= 1);
    console.log(
      "Test window",
      r,
      "visible",
      w.isVisible(),
      "active",
      win.active() === self,
      "exposed",
      win.reviewExposed(self),
    );
    process.send({ window_id: Number(self) });
    await once(process, "message");
    const text = await w.webContents.executeJavaScript(
      'document.querySelector("input").value',
    );
    process.send({ typed: text === "opendive" });
    await once(process, "message");
    clearTimeout(timer);
    return;
  }
  await w.loadURL("data:text/html,<center>OpenDive test destination</center>");
  w.show();
  await wait(250);
  w.show();
  w.focus();
  const cua = new Cua(
    path.resolve("vendor/win32-" + process.arch),
    path.resolve("packaging/cua/sunset.cua-theme"),
  );
  try {
    const size = await cua.call("get_desktop_state", {
      metadata_only: "display",
    });
    const display = screen.dipToScreenRect(null, bounds);
    assert.equal(size.width, display.width);
    assert.equal(size.height, display.height);
    for (const button of [false, true]) {
      const target = spawn(process.execPath, [__filename, String(self)], {
        stdio: ["ignore", "inherit", "inherit", "ipc"],
      });
      try {
        const [{ window_id }] = await once(target, "message", {
          signal: AbortSignal.timeout(8000),
        });
        const handle = BigInt(window_id);
        let count = 0;
        target.on("message", (m) => {
          if (m.clicks) count = m.clicks;
        });
        // Establish fixture focus before exercising input. Windows grants
        // foreground activation to the owning process, not always to Cua.
        for (let i = 0; i < 3; i++) {
          win.raiseReview(handle);
          win.focus(handle);
          await wait(300);
          if (win.active() === handle && win.reviewExposed(handle)) break;
          console.log(
            "Awaiting test foreground",
            i,
            win.active() === self,
            win.active() === handle,
            win.reviewExposed(handle),
          );
          await cua
            .call("bring_to_front", { window_id, pid: target.pid })
            .catch((e) => {
              if (!e.message.includes("foreground activation failed")) throw e;
            });
          await wait(500);
        }
        if (win.active() !== handle || !win.reviewExposed(handle)) {
          const windows = await cua.call("list_windows", { pid: target.pid });
          console.log(
            "Test windows",
            windows.windows.map((v) => [
              v.window_id === window_id,
              v.bounds,
              v.is_on_screen,
              v.minimized,
              v.z_index,
            ]),
          );
          if (
            process.env.GITHUB_ACTIONS === "true" &&
            process.arch === "arm64" &&
            !button &&
            win.active() !== handle &&
            !win.reviewExposed(handle)
          ) {
            assert(
              windows.windows.some(
                (v) =>
                  v.window_id === window_id && v.is_on_screen && !v.minimized,
              ),
            );
            await checkBackground(cua, target, window_id, handle, () => count);
            return;
          }
        }
        const check = async () =>
          assert(
            target.connected &&
              win.active() === handle &&
              win.reviewExposed(handle) &&
              !win.mouseDown() &&
              !win.typing(),
            "Test window unavailable",
          );
        await check();
        if (!button && process.env.GITHUB_ACTIONS === "true") {
          const gesture = {
            action: "drag",
            x: 500 - (50 * 1000) / bounds.width,
            y: 500 + (100 * 1000) / bounds.height,
            toX: 500 + (50 * 1000) / bounds.width,
            toY: 500 + (100 * 1000) / bounds.height,
          };
          const delivered = once(target, "message", {
            signal: AbortSignal.timeout(6000),
          });
          await nativeStep(
            cua,
            gesture,
            null,
            bounds,
            AbortSignal.timeout(5000),
            check,
          );
          assert.equal((await delivered)[0].dragged, true);
          await check();
          console.log("Native desktop drag reached the child window.");
        }
        const access = platformAccess();
        if (button && process.env.GITHUB_ACTIONS === "true") {
          // Keep diagnostics scoped to the hosted fixture. Never print a
          // window title, control name, or field contents from a desktop.
          access.adapter = require("../app/controls/windows").createAdapter(
            (exe, args, options) => {
              const child = spawn(exe, args, {
                ...options,
                stdio: ["pipe", "pipe", "pipe"],
              });
              let error = "";
              child.stderr.on("data", (data) => (error += data));
              child.on("close", (code) => {
                if (code !== 0)
                  console.warn(
                    "UIA helper exit",
                    code,
                    error.match(
                      /(?:[\w.]+Exception|CS\d+|line:\d+|FullyQualifiedErrorId\s*:\s*\w+)/gi,
                    ),
                  );
              });
              return child;
            },
          );
        }
        const guard = new Guard({
          access,
          bounds: () => (button ? display : null),
          active: win.active,
          windowTarget: win.windowTarget,
          read: async () => "test",
          patchMatches: () => true,
          approve: async () => true,
        });
        // A cold hosted runner can spend the first read starting the UIA
        // provider. Wait for the test button BEFORE creating the proposal.
        if (button) {
          for (let i = 0; i < 4; i++) {
            await check();
            const start = performance.now();
            const observation = {};
            const items = await guard.map(observation);
            console.log(
              "UIA startup",
              Math.round(performance.now() - start),
              "ms",
              items.length,
              "controls",
              "field",
              Boolean(observation.keyboard),
            );
            if (
              observation.keyboard &&
              items.some((item) => item.name === "OpenDive test")
            )
              break;
            await wait(350);
          }
        }
        await check();
        await guard.observe(await guard.capture(async () => "test"));
        if (button && process.env.GITHUB_ACTIONS === "true") {
          // Validate the unchanged-frame decision against the real UIA field
          // before dispatching the fixture's single keyboard input.
          await guard.observation.map;
          const field = guard.observation.keyboard;
          assert(field?.editable, "Expected writable UIA test input");
          const inside = {
            action: "click",
            x: ((field.x - display.x + field.width / 2) * 1000) / display.width,
            y:
              ((field.y - display.y + field.height / 2) * 1000) /
              display.height,
          };
          const type = { action: "type", text: "opendive" };
          await guard.after(inside, true, true, undefined, type);
          assert.equal(guard.observation.pinnedField, field);
          // Exercise real JPEG field comparisons through a transient repaint
          // without capturing the runner desktop or retrying any input.
          const { nativeImage } = require("electron");
          const { read, patchMatches } = guard;
          let reads = 0;
          guard.read = async () => {
            const rgba = Buffer.alloc(320 * 180 * 4, ++reads === 2 ? 32 : 238);
            for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
            const image = nativeImage.createFromBitmap(rgba, {
              width: 320,
              height: 180,
            });
            return (
              "data:image/jpeg;base64," + image.toJPEG(78).toString("base64")
            );
          };
          guard.patchMatches = require("../app/controls/review").patchMatches;
          const input = await guard.before(type, check, {
            checkAtDispatch: true,
          });
          assert(input.keyboard, "Missing Windows UIA keyboard target");
          const keyboardTarget = guard.keyboardTarget();
          assert.deepEqual(keyboardTarget, { pid: target.pid, window_id });
          await nativeStep(
            cua,
            type,
            null,
            bounds,
            guard.signal,
            async () => {
              await check();
              await guard.checkKeyboard(input, type, check);
              assert.deepEqual(guard.keyboardTarget(), keyboardTarget);
              await check();
            },
            undefined,
            true,
            keyboardTarget,
          );
          await wait(350);
          const reply = once(target, "message", {
            signal: AbortSignal.timeout(3000),
          });
          target.send("verify");
          assert.equal((await reply)[0].typed, true);
          assert.equal(reads, 3);
          Object.assign(guard, { read, patchMatches });
          console.log("Cua typed into the verified field");
          await guard.observe("test");
        }
        const step = { action: "click", x: 500, y: 500 };
        const proposal = await guard.before(step, check, {
          checkAtDispatch: true,
        });
        if (button) {
          assert.deepEqual(proposal.item?.nativeWindow, {
            pid: target.pid,
            window_id,
          });
          assert.equal(proposal.item.name, "OpenDive test");
        }
        const result = await nativeStep(
          cua,
          step,
          null,
          bounds,
          guard.signal,
          async () => {
            await check();
            await guard.recheck(proposal, step, { check });
            await check();
          },
          proposal.item,
        );
        await wait(250);
        assert.equal(count, 1);
        assert.equal(win.active(), self);
        if (button) assert.equal(result.delivery.mode, "background");
        else assert(result.focusChanged || result.effect === "unverifiable");
        console.log(
          cua.version,
          button ? "background element" : "desktop",
          "clicks",
          count,
          "focus transferred",
          result.focusChanged ? "post-dispatch warning" : "sent",
        );
        guard.reset();
      } finally {
        if (target.connected) target.disconnect();
      }
    }
  } finally {
    await cua.close();
  }
}
app
  .whenReady()
  .then(test)
  .then(() => app.exit(0))
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
