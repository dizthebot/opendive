// Only run on the packaging runner's private Xvfb display. Never send
// physical input to a contributor's desktop from npm test or npm run smoke.
const assert = require("node:assert/strict");
const path = require("node:path");
const { once } = require("node:events");
const { setTimeout: wait } = require("node:timers/promises");
const { app, BrowserWindow, screen } = require("electron");
const { Guard } = require("../app/controls/guard");
const { patchMatches } = require("../app/controls/review");
const { Cua } = require("../app/cua");
const { nativeStep } = require("../app/cua-actions");
const { plan } = require("../app/driver-tools");

async function exercise() {
  assert.equal(process.platform, "linux");
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.match(process.env.XAUTHORITY || "", /xvfb-run/);
  const bounds = screen.getPrimaryDisplay().bounds;
  const win = new BrowserWindow({ ...bounds, frame: false, show: false });
  const cua = new Cua(
    path.join(__dirname, "../vendor/linux-" + process.arch),
    path.join(__dirname, "../packaging/cua/sunset.cua-theme"),
  );
  try {
    const painted = once(win, "ready-to-show", {
      signal: AbortSignal.timeout(10000),
    });
    await win.loadURL(
      "data:text/html," +
        encodeURIComponent(
          '<body style="margin:0;display:grid;place-items:center;height:100vh"><button style="width:240px;height:80px" onclick="this.textContent=String(++clicks)">Test</button><script>window.clicks=0;window.drags=0;let start;onmousedown=e=>start=e.clientX;onmouseup=e=>{if(e.clientX-start>65)window.drags++}</script>',
        ),
    );
    await painted;
    win.show();
    await cua.connect();
    const capture = async () => {
      // The Xvfb compositor can still be presenting the previous surface
      // after show() or a stylesheet change. Wait for a complete paint.
      await win.webContents.executeJavaScript(
        "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))",
      );
      const image = await win.webContents.capturePage();
      assert(!image.isEmpty());
      return image.toDataURL();
    };
    const step = { action: "click", x: 500, y: 500 };
    const initial = await capture();
    let reads = 0;
    const guard = new Guard({
      access: { close() {} },
      bounds: () => null,
      patchMatches,
      approve: async () => true,
      read: async () => {
        // Simulate a single obstructed frame while the approval closes.
        if (++reads === 1) {
          const key = await win.webContents.insertCSS(
            "button { background:red }",
          );
          await wait(100);
          const image = await capture();
          await win.webContents.removeInsertedCSS(key);
          assert(!patchMatches(initial, image, step));
          return image;
        }
        return capture();
      },
    });
    const check = () => assert(win.isVisible() && !win.isDestroyed());
    await guard.observe(initial);
    const proposal = await guard.before(step, check, { checkAtDispatch: true });
    await nativeStep(cua, step, null, bounds, guard.signal, () =>
      guard.recheck(proposal, step, { check }),
    );
    await wait(450);
    assert.equal(await win.webContents.executeJavaScript("window.clicks"), 1);
    // One obstructed frame and one retry. A third read would be redundant.
    assert.equal(reads, 2);
    console.log("One guarded Cua click received on X11.");
    // Make the only visible effect a short stroke in the middle of the
    // path. The endpoint patches used before dispatch stay unchanged.
    await win.webContents.executeJavaScript(`{
      document.body.addEventListener("mouseup", e => {
        if (e.clientX - start <= 65) return;
        const stroke = document.createElement("div");
        stroke.style.cssText = "position:fixed;left:45%;top:70%;width:10%;height:4px;background:black";
        document.body.append(stroke);
      }, {once:true});
    }`);
    const drag = { action: "drag", x: 300, y: 700, toX: 700, toY: 700 };
    await guard.observe(await capture());
    const source = await guard.before(drag, check, {
      checkAtDispatch: true,
      model: true,
    });
    await nativeStep(cua, drag, null, bounds, guard.signal, () =>
      guard.recheck(source, drag, { check }),
    );
    const feedback = await guard.after(drag, false, true);
    assert.equal(await win.webContents.executeJavaScript("window.drags"), 1);
    assert.match(feedback, /screen changed/);
    assert(guard.observedChange && !guard.confirmedChange);
    console.log("One native drag with mid-path feedback received on X11.");

    // Exercise the model argument adapter, confirmation guard and real
    // packaged driver together. No account or real desktop is involved.
    win.focus();
    await win.webContents.executeJavaScript(`{
      document.body.innerHTML = '<input id="field" style="width:240px">';
      document.getElementById("field").focus();
    }`);
    const field = await capture();
    const invalid = plan(undefined, "desktop", { steps: [{ action: "type" }] });
    assert(!invalid.steps && invalid.feedback.includes("No actions ran"));
    const text = "hello";
    const { steps } = plan(undefined, "desktop", {
      steps: [{ action: "type", text }],
    });
    const [type] = steps;
    await guard.observe(field);
    let checks = 0;
    guard.read = () => (++checks === 1 ? initial : capture());
    const keyboard = await guard.before(type, check, {
      checkAtDispatch: true,
      model: true,
    });
    assert(keyboard.screenOnly);
    await nativeStep(cua, type, null, bounds, guard.signal, () =>
      guard.checkKeyboard(keyboard, type, check),
    );
    await wait(350);
    assert.equal(checks, 2);
    assert.equal(
      await win.webContents.executeJavaScript(
        'document.getElementById("field").value',
      ),
      text,
    );
    console.log("Corrected model step typed exactly once through Cua on X11.");
    // An independent edit arrives after the proposed input was observed.
    // The stale keystrokes must never reach the native driver.
    const beforeEdit = await capture();
    await guard.observe(beforeEdit);
    const stale = await guard.before(type, check, {
      checkAtDispatch: true,
      model: true,
    });
    const edit = " independent edit by the operator";
    await win.webContents.insertText(edit);
    guard.read = capture;
    await assert.rejects(
      nativeStep(cua, type, null, bounds, guard.signal, () =>
        guard.checkKeyboard(stale, type, check),
      ),
      { beforeInput: true },
    );
    assert.equal(
      await win.webContents.executeJavaScript(
        'document.getElementById("field").value',
      ),
      text + edit,
    );
    console.log(
      "Concurrent field edit preserved before native dispatch on X11.",
    );
  } finally {
    await cua.close();
  }
}
app
  .whenReady()
  .then(exercise)
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
