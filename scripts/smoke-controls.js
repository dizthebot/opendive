// Exercise the isolated approval surface without reading the desktop, sending
// input to a real app, or contacting a model.
const {
  BrowserWindow,
  ipcMain,
  nativeImage,
  nativeTheme,
  screen,
} = require("electron");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { setTimeout: wait } = require("node:timers/promises");
const { approve, patchMatches, reviewing } = require("../app/controls/review");
const { translate } = require("../app/i18n");
const { portalDisplay } = require("../app/gnome");
const { Guard } = require("../app/controls/guard");
const { nativeStep } = require("../app/cua-actions");

async function checkClick(step) {
  const bounds = { width: 3840, height: 1080, x: 0, y: 0 };
  const jpeg = (left, height = 405) => {
    const width = 1440;
    const pixels = Buffer.alloc(width * height * 4, 255);
    for (let y = 192; y < 212; y++) {
      for (let x = left; x < left + 20; x++)
        pixels.writeUInt32LE(0xff000000, 4 * (y * width + x));
    }
    return (
      "data:image/jpeg;base64," +
      nativeImage
        .createFromBitmap(pixels, { width, height })
        .toJPEG(78)
        .toString("base64")
    );
  };
  const initial = jpeg(0),
    nearby = jpeg(804),
    covered = jpeg(710);
  assert(!patchMatches(initial, jpeg(0, 410), step));
  assert(!patchMatches(initial, covered, step));
  assert(patchMatches(initial, nearby, step));
  const frames = [covered, nearby, covered, covered];
  const guard = new Guard({
    bounds: () => null,
    access: { close() {} },
    read: () => frames.shift(),
    approve: async () => true,
    patchMatches,
  });
  let clicks = 0;
  const check = async () => {};
  const driver = {
    connect: check,
    cursor: check,
    call: async (name, args) => {
      if (name === "get_desktop_state") return bounds;
      assert.equal(name, "click");
      assert.deepEqual(args, { scope: "desktop", x: 1920, y: 540 });
      clicks++;
    },
  };
  const run = async () => {
    await guard.observe(initial);
    const proposal = await guard.before(step, check, { checkAtDispatch: true });
    await nativeStep(driver, step, null, bounds, guard.signal, () =>
      guard.recheck(proposal, step, { check }),
    );
  };
  await run();
  await assert.rejects(run(), /target changed near the click/);
  assert.equal(clicks, 1);
  assert.equal(frames.length, 0);
  console.log(
    "Ultrawide JPEG review, transient repaint and changed click target passed",
  );
}

async function checkTheme(bar, panel) {
  const saved = nativeTheme.themeSource;
  const surface = (win, selector) =>
    win.webContents.executeJavaScript(
      `getComputedStyle(document.querySelector("${selector}")).backgroundColor`,
    );
  try {
    for (const [mode, expected] of [
      ["light", "rgb(255, 252, 248)"],
      ["dark", "rgb(33, 25, 35)"],
    ]) {
      nativeTheme.themeSource = mode;
      for (let i = 0; i < 80; i++) {
        if (
          (await surface(bar, "main")) === expected &&
          (await surface(panel, "body")) === expected
        )
          break;
        await wait(25);
      }
      assert.equal(await surface(bar, "main"), expected);
      assert.equal(await surface(panel, "body"), expected);
      assert(
        await panel.webContents.executeJavaScript(`(() => {
          const preview = document.getElementById("preview").getBoundingClientRect();
          return preview.height > 0 && ["allow", "cancel"].every(id => {
            const r = document.getElementById(id).getBoundingClientRect();
            return r.top >= preview.bottom && r.bottom <= innerHeight &&
              r.left >= 0 && r.right <= innerWidth;
          });
        })()`),
      );
    }
  } finally {
    nativeTheme.themeSource = saved;
  }
}

module.exports = async function checkControls(bar) {
  const step = { action: "click", x: 500, y: 500 };
  await checkClick(step);
  const image = (value) =>
    nativeImage
      .createFromBitmap(Buffer.alloc(320 * 140 * 4, value), {
        width: 320,
        height: 140,
      })
      .toDataURL();
  const frame = image(255);
  assert.equal(patchMatches(frame, frame, step), true);
  assert.equal(patchMatches(frame, image(0), step), false);
  assert.equal(patchMatches("", "", step), false);
  const request = { frame, step, item: { name: "Test button", number: 2 } };
  // Put the fake secondary work area inside the real one so window managers
  // don't move the panel back on screen during this test.
  const primary = screen.getPrimaryDisplay();
  const selected = {
    bounds: { ...primary.bounds, x: primary.bounds.x + primary.bounds.width },
    workArea: { ...primary.workArea, width: primary.workArea.width - 80 },
  };
  const display = portalDisplay([primary, selected], selected.bounds);
  for (const allow of [false, true]) {
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(10000),
    ]);
    const painted = once(ipcMain, "opendive:painted", { signal });
    const visibility = [];
    const approval = approve(
      { ...request, signal: controller.signal },
      (text) => (allow ? translate("zh-Hans", text) : text),
      {
        ...(allow ? { display, globalKeys: false, locale: "zh-Hans" } : {}),
        onVisible: (visible) => visibility.push(visible),
      },
    );
    try {
      // Wait for the same ready message as the app. A closed panel should
      // fail immediately, even when the renderer never sent that message.
      const result = await Promise.race([
        painted,
        approval.then(() => null),
      ]).catch((error) => {
        throw Error("Approval preview did not finish rendering", {
          cause: error,
        });
      });
      assert(result, "Approval panel closed before rendering");
      const panel = BrowserWindow.fromWebContents(result[0].sender);
      assert(panel?.webContents.getURL().endsWith("/review.html"));
      if (!panel.isVisible()) {
        await once(panel, "show", { signal }).catch((error) => {
          throw Error("Approval panel rendered but stayed hidden", {
            cause: error,
          });
        });
      }
      assert(panel.isVisible());
      assert.deepEqual(visibility, [true]);
      if (!allow) await checkTheme(bar, panel);
      if (allow) {
        const area = selected.workArea;
        assert(
          Math.abs(panel.getBounds().x - (area.x + area.width / 2 - 199)) <= 1,
        );
        assert.equal(
          await panel.webContents.executeJavaScript(
            'document.documentElement.lang === "zh-Hans" && document.getElementById("title").textContent === "确认此操作"',
          ),
          true,
        );
        assert.equal(
          await panel.webContents.executeJavaScript(
            'document.getElementById("shortcut").textContent === "" && !document.getElementById("note").textContent.includes("Esc")',
          ),
          true,
        );
      }
      assert.equal(
        await panel.webContents.executeJavaScript(
          '!!(document.getElementById("preview").naturalWidth && document.getElementById("details").textContent.includes("#2 · Test button") && !window.dive)',
        ),
        true,
      );
      assert.equal(
        await approve(
          { ...request, signal: controller.signal },
          (text) => text,
        ),
        false,
      );
      // Renderer script clicks and IPC from a different window cannot approve.
      await panel.webContents.executeJavaScript(
        'document.getElementById("allow").click()',
      );
      ipcMain.emit(
        "opendive:review",
        { sender: bar.webContents, senderFrame: bar.webContents.mainFrame },
        true,
      );
      await wait(30);
      assert(reviewing());
      if (allow) {
        const accept = () =>
          ipcMain.emit(
            "opendive:review",
            {
              sender: panel.webContents,
              senderFrame: panel.webContents.mainFrame,
            },
            true,
          );
        if (process.platform !== "win32") accept();
        else {
          const driver = require("../app/native");
          const handle = panel.getNativeWindowHandle().readBigUInt64LE();
          const probe = driver.reviewExposed;
          try {
            // A covered preview must reject even trusted IPC. Test this
            // independently from the runner's desktop and animation timing.
            driver.reviewExposed = () => false;
            accept();
            assert(reviewing(), "Covered panel accepted an approval");
            driver.reviewExposed = probe;
            for (let i = 0; i < 40 && !probe(handle); i++) await wait(50);
            if (!probe(handle)) {
              // A hosted Windows desktop can have a foreground window over
              // the entire panel. Independently confirm all four hits belong
              // to that other window and require the real guard to refuse.
              assert(
                process.env.GITHUB_ACTIONS === "true",
                "Review is covered",
              );
              const user = require("koffi").load("user32.dll");
              const root = user.func("void *GetAncestor(void *, unsigned int)");
              const at = user.func("void *WindowFromPoint(uint64_t)");
              const foreground = driver.active();
              assert(
                foreground &&
                  foreground !== handle &&
                  foreground !== bar.getNativeWindowHandle().readBigUInt64LE(),
              );
              const b = panel.getBounds();
              for (const [x, y] of [
                [0.25, 0.22],
                [0.4, 0.52],
                [0.15, 0.88],
                [0.83, 0.88],
              ]) {
                const px = screen.dipToScreenPoint({
                  x: b.x + Math.round(b.width * x),
                  y: b.y + Math.round(b.height * y),
                });
                const hit = at(
                  BigInt(px.x >>> 0) | (BigInt(px.y >>> 0) << 32n),
                );
                assert(hit);
                assert.equal(root(hit, 2), foreground);
              }
              accept();
              assert(
                reviewing(),
                "A real foreground window covered the preview",
              );
              console.log(
                "Verified refusal under a covering window. Simulating exposure only for trusted IPC.",
              );
              driver.reviewExposed = () => true;
            }
            accept();
          } finally {
            driver.reviewExposed = probe;
          }
        }
      } else controller.abort();
      assert.equal(await approval, allow);
      assert.equal(reviewing(), false);
      assert.deepEqual(visibility, [true, false]);
    } finally {
      controller.abort();
    }
  }
  console.log("Action review isolation, approval and cancellation passed");
};
