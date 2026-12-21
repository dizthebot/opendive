// The only allowed destination is this process's own fixture HWND.
// Foreground is opt-in for interactive Windows desktops.
const foreground = process.argv.includes("--test-foreground");
const assert = require("node:assert/strict");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const { app, BrowserWindow } = require("electron");
const { Cua } = require("../app/cua");
const { confirmTarget, restricted } = require("../app/workspace");
const { Recovery } = require("../app/tasks");
const { actions, definitions } = require("../app/driver-tools");
const { modelTool, windowTool } = require("../app/cua-actions");
async function checkDraft(driver, win, target) {
  // Compare the driver's postconditions with independent state in our own
  // window. No model, global input, account or real draft is involved.
  const html = `<title>Draft fixture</title><input aria-label="Reference" value="Before">
    <button onclick="window.saves++;document.querySelector('p').textContent='Saved 84'">Save draft</button>
    <p>Unsaved</p><script>window.saves=0</script>`;
  const catalog = definitions(await driver.connect(), false, true);
  const state = () =>
    win.webContents.executeJavaScript(
      "[document.querySelector('input').value, window.saves, document.querySelector('p').textContent]",
    );
  for (const fail of [false, true]) {
    await win.loadURL("data:text/html," + encodeURIComponent(html));
    win.showInactive();
    const [step] = actions(catalog, "run_steps", {
      ...target,
      steps: [
        {
          tool: "set_value",
          args: { role: "Edit", name: "Reference", value: "After" },
          wait_for: { name: "Reference", timeout_ms: 3000 },
          expect: [{ role: "Edit", name: "Reference", value: "After" }],
        },
      ],
    });
    const review = async (text) => {
      const args = JSON.parse(text.slice(text.indexOf("\n") + 1));
      assert.equal(args.pid, target.pid);
      assert.equal(args.window_id, target.window_id);
      assert.equal(args.delivery_mode, "background");
    };
    const dispatch = (input, onBatch) =>
      modelTool(
        driver,
        input,
        AbortSignal.timeout(12000),
        review,
        onBatch,
        false,
      );
    const edited = await dispatch(step, (ok) => assert.equal(ok, true));
    assert.match(edited, /Unsaved/);
    assert.deepEqual(await state(), ["After", 0, "Unsaved"]);
    const verify = async (afterSave) => {
      const [check] = actions(catalog, "verify_state", {
        ...target,
        timeout_ms: 500,
        expect: [
          {
            element: { selector: { label_contains: "Saved 84" }, exists: true },
          },
        ],
      });
      let verified;
      const feedback = await modelTool(
        driver,
        check,
        AbortSignal.timeout(6000),
        async () => {},
        undefined,
        false,
        (ok) => {
          verified = ok;
        },
      );
      // A matching label on untrusted web content can still be unknown.
      // Even if the driver starts trusting this fixture, never accept it
      // before Save or contradict the driver's uncertainty.
      assert.equal(typeof verified, "boolean");
      if (!afterSave || feedback.includes('"status":"unknown"'))
        assert.equal(verified, false);
      assert.equal(feedback.includes("Result not verified"), !verified);
      assert.equal((await state())[1], Number(afterSave));
    };
    await verify(false);
    const [save] = actions(catalog, "run_steps", {
      ...target,
      steps: [
        {
          tool: "click",
          args: { role: "Button", name: "Save draft" },
          expect: [
            {
              role: "Text",
              name: fail ? "Missing confirmation" : "Saved 84",
              timeout_ms: 1200,
            },
          ],
        },
      ],
    });
    const recovery = new Recovery();
    const output = await dispatch(save, (ok, report) => {
      assert.equal(ok, !fail);
      if (fail) {
        assert(report.failedExpectation);
        recovery.partial(save, report);
      }
    });
    if (fail)
      assert.throws(() => recovery.assertFresh(save), { code: "ALREADY_SENT" });
    await verify(true);
    assert.match(output, /Saved 84/);
    assert.deepEqual(await state(), ["After", 1, "Saved 84"]);
    console.log("Draft saved once, postcondition", fail ? "failed" : "passed");
  }
}

async function compare(driver, win, fixture, tools, target, binding, steps) {
  // Alternate order. Exclude fixture loading and initial binding from timings.
  for (const split of [false, true, true, false, false, true]) {
    await win.loadURL("data:text/html," + encodeURIComponent(fixture));
    win.showInactive();
    await wait(320);
    const calls = {};
    const counted = Object.create(driver);
    counted.call = (tool, ...args) => {
      calls[tool] = (calls[tool] || 0) + 1;
      return driver.call(tool, ...args);
    };
    const start = performance.now();
    for (const group of split ? steps.map((step) => [step]) : [steps]) {
      const [input] = actions(tools, "run_steps", { ...target, steps: group });
      let verified = false;
      await modelTool(
        counted,
        restricted(input, binding),
        AbortSignal.timeout(15000),
        () => confirmTarget(counted, binding, AbortSignal.timeout(3000)),
        (ok, report) => {
          verified = ok && report.checked;
        },
        false,
      );
      assert.equal(verified, true);
    }
    const elapsedMs = Math.round(performance.now() - start);
    const result = await win.webContents.executeJavaScript(
      "[window.first,window.second,document.querySelectorAll('button')[1].textContent]",
    );
    assert.deepEqual(result, [1, 1, "Complete"]);
    console.log(JSON.stringify({ split, calls, elapsedMs, result }));
  }
}

async function checkStop(driver, win, target) {
  // A second button becomes available only after the first click. Compare
  // a complete control run with interruptions of the very same native plan.
  const source = `<title>Interrupt fixture</title><button onclick="
    window.events.push({label:this.textContent, at:performance.now()});
    setTimeout(() => document.querySelectorAll('button')[1].textContent='Continue', 400)
  ">Begin</button><button onclick="
    window.events.push({label:this.textContent, at:performance.now()});
    this.textContent='Finished'
  ">Pending</button>
  <script>window.events=[]</script>`;
  const events = () =>
    win.webContents.executeJavaScript("window.events.slice()");
  const rows = [];
  const desktop = require("../app/native");
  const handle = BigInt(target.window_id);
  for (let n = 0; n <= 10; n++) {
    await win.loadURL("data:text/html," + encodeURIComponent(source));
    // Keep focus constant to isolate Stop from Cua's independent focus
    // guard. Only the test window is activated. Delivery stays background.
    win.show();
    win.focus();
    const tools = definitions(await driver.connect());
    for (let i = 0; i < 3 && desktop.active() !== handle; i++) {
      desktop.focus(handle);
      await wait(150);
    }
    assert.equal(desktop.active(), handle, "Stop fixture must own focus");
    const [plan] = actions(tools, "run_steps", {
      ...target,
      steps: [
        {
          tool: "click",
          args: { role: "Button", name: "Begin" },
          wait_for: { role: "Button", name: "Begin", timeout_ms: 1500 },
        },
        {
          tool: "click",
          args: { role: "Button", name: "Continue" },
          wait_for: { role: "Button", name: "Continue", timeout_ms: 1200 },
          // UI Automation can return before the renderer receives the click.
          // Require its visible effect, then verify both handlers independently.
          expect: [{ role: "Button", name: "Finished", timeout_ms: 1200 }],
        },
      ],
    });
    const abort = new AbortController();
    let batch;
    const pending = modelTool(
      driver,
      plan,
      AbortSignal.any([abort.signal, AbortSignal.timeout(6000)]),
      async (text) => {
        const args = JSON.parse(text.slice(text.indexOf("\n") + 1));
        assert.equal(args.pid, target.pid);
        assert.equal(args.window_id, target.window_id);
        assert.equal(args.delivery_mode, "background");
        assert.equal(desktop.active(), handle);
      },
      (complete, report) => {
        batch = { complete, sent: report.sent };
      },
      false,
    ).then(
      (reply) => {
        if (!n && !batch?.complete) console.log(reply.slice(0, 1500));
        return true;
      },
      (err) => {
        if (!abort.signal.aborted) throw err;
        return false;
      },
    );
    if (!n) {
      assert(await pending);
      const hits = await events();
      console.log("Uninterrupted native control", batch, hits);
      assert.deepEqual(batch, { complete: true, sent: 2 });
      assert.deepEqual(
        hits.map((hit) => hit.label),
        ["Begin", "Continue"],
      );
      continue;
    }
    const deadline = performance.now() + 3000;
    while (!(await events()).length && performance.now() < deadline)
      await wait(8);
    // Mark the boundary on the same monotonic clock as the handlers.
    // The marker precedes abort, so even a click in transit counts.
    const marker = await win.webContents.executeJavaScript(
      "({at:performance.now(),count:window.events.length})",
    );
    const stop = performance.now();
    abort.abort();
    assert.equal(await pending, false);
    const settledMs = Math.round(performance.now() - stop);
    assert.equal(marker.count, 1);
    await driver.close();
    await wait(1300);
    const hits = await events();
    const row = {
      n,
      hits: hits.length,
      afterStop: hits.length - marker.count,
      lastInputMs: Math.max(0, hits.at(-1).at - marker.at),
      settledMs,
    };
    console.log(JSON.stringify(row));
    assert.deepEqual(
      hits.map((hit) => hit.label),
      ["Begin"],
    );
    rows.push(row);
  }
  assert(rows.every((row) => !row.afterStop));
}

async function run() {
  assert.equal(process.platform, "win32");
  app.setAccessibilitySupportEnabled(true);
  const driver = new Cua(
    path.join(__dirname, "../vendor/win32-" + process.arch),
    path.join(__dirname, "../packaging/cua/sunset.cua-theme"),
    () => ({ showCursor: foreground }),
  );
  const win = new BrowserWindow({
    width: 540,
    height: 320,
    frame: false,
    show: false,
    webPreferences: { backgroundThrottling: false, sandbox: true },
  });
  try {
    const target = {
      pid: process.pid,
      window_id: Number(win.getNativeWindowHandle().readBigUInt64LE()),
    };
    if (!foreground && process.argv.includes("--interrupt"))
      return await checkStop(driver, win, target);
    const tools = definitions(await driver.connect());
    if (!foreground) await checkDraft(driver, win, target);
    const fixture = `<title>OpenDive sequence test</title>
<button onclick="window.first++;this.textContent='Ready'">Prepare</button>
<button onclick="window.second++;setTimeout(()=>this.textContent='Complete',180)">Review</button>
<script>window.first=window.second=0</script>`;
    if (foreground) {
      await win.loadURL("data:text/html," + encodeURIComponent(fixture));
      win.show();
      await wait(400);
      const state = await driver.call("get_window_state", {
        ...target,
        include_screenshot: false,
        full_output: true,
      });
      assert.equal(state.pid, target.pid);
      assert.equal(state.window_id, target.window_id);
      const button = state.elements.find(
        (e) => e.role === "Button" && e.label === "Prepare",
      );
      assert(button?.element_token);
      const [input] = actions(tools, "click", {
        element_token: button.element_token,
        ui_tree_revision: state.ui_tree_revision,
      });
      assert(windowTool(input));
      await modelTool(
        driver,
        input,
        AbortSignal.timeout(8000),
        async (text) => {
          const args = JSON.parse(text.slice(text.indexOf("\n") + 1));
          assert.equal(args.element_token, button.element_token);
          assert.equal(args.delivery_mode, "foreground");
        },
        undefined,
        true,
      );
      await wait(250);
      assert.deepEqual(
        await win.webContents.executeJavaScript("[window.first,window.second]"),
        [1, 0],
      );
      console.log("Native token reached the intended button once.");
    }
    for (const partial of [true, false]) {
      await win.loadURL("data:text/html," + encodeURIComponent(fixture));
      if (foreground) win.show();
      else win.showInactive();
      await wait(320);
      const windows = await driver.call("list_windows", {
        pid: target.pid,
        on_screen_only: true,
      });
      const binding = windows.windows.find(
        (w) => w.window_id === target.window_id,
      );
      assert(binding?.app_name);
      const [step] = actions(tools, "run_steps", {
        ...target,
        steps: [
          {
            tool: "click",
            args: { role: "button", name: "Prepare" },
            expect: [
              {
                role: "Button",
                name: partial ? "Missing fixture control" : "Ready",
                timeout_ms: 1200,
              },
            ],
          },
          {
            tool: "click",
            args: { role: "button", name: "Review" },
            wait_for: { role: "Button", name: "Ready", timeout_ms: 1200 },
            expect: [{ role: "Button", name: "Complete", timeout_ms: 1200 }],
          },
        ],
      });
      const recovery = new Recovery();
      const started = performance.now();
      let reviews = 0,
        ok;
      const out = await modelTool(
        driver,
        foreground ? step : restricted(step, binding),
        AbortSignal.timeout(15000),
        async (text) => {
          const request = JSON.parse(text.slice(text.indexOf("\n") + 1));
          assert.equal(request.pid, process.pid);
          assert.equal(request.window_id, target.window_id);
          assert.equal(
            request.delivery_mode,
            foreground ? "foreground" : "background",
          );
          if (foreground) assert(win.isFocused());
          assert(!win.isDestroyed());
          await confirmTarget(driver, binding, AbortSignal.timeout(3000));
          reviews++;
        },
        (complete, report) => {
          ok = complete;
          assert.equal(report.checked, !partial);
          assert.equal(!!report.failedExpectation, partial);
          if (!complete) recovery.partial(step, report);
        },
        foreground,
      );
      if (foreground) {
        const state = await driver.call("get_agent_cursor_state");
        assert.equal(state.enabled, true);
        assert.equal(state.motion.idle_hide_ms, 4000);
        assert.equal(state.theme.id, "app.opendive.halo");
      }
      if (partial) {
        assert.match(out, /Not run: click/);
        const [remaining] = actions(tools, "run_steps", {
          ...target,
          steps: [{ tool: "click", args: { name: "Review", role: "button" } }],
        });
        recovery.assertFresh(remaining);
        const [retry] = actions(tools, "run_steps", {
          ...target,
          steps: [{ tool: "click", args: { name: "Prepare", role: "button" } }],
        });
        assert.throws(() => recovery.assertFresh(retry), {
          code: "ALREADY_SENT",
        });
      }
      console.log(
        "Reviewed sequence time (ms)",
        Math.round(performance.now() - started),
      );
      assert.equal(ok, !partial);
      assert.equal(reviews, 1);
      assert.equal(out.includes("Never replay"), partial);
      const counts = await win.webContents.executeJavaScript(
        "[window.first,window.second]",
      );
      assert.deepEqual(counts, partial ? [1, 0] : [1, 1]);
      assert.equal(
        await win.webContents.executeJavaScript(
          "document.querySelectorAll('button')[1].textContent",
        ),
        partial ? "Review" : "Complete",
      );
      console.log(
        "Native sequence",
        partial ? "stopped at failed check" : "finished",
        counts,
      );
      if (!foreground && !partial && process.argv.includes("--compare"))
        await compare(
          driver,
          win,
          fixture,
          tools,
          target,
          binding,
          JSON.parse(step.text).arguments.steps,
        );
    }
  } finally {
    await driver.close();
    win.destroy();
  }
}
app
  .whenReady()
  .then(run)
  .then(() => app.exit(0))
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
