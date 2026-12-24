const assert = require("node:assert/strict");
const {
  BrowserWindow,
  ipcMain,
  nativeImage,
  screen,
  systemPreferences,
} = require("electron");
const { Guard } = require("../app/controls/guard");

// Exercise the real command handler, including the post-action read. Supply
// synthetic frames and intercept input before submitting any scroll command.
module.exports = async function testReplay({ bar, driver, send, check }) {
  const original = {
    scroll: driver.scroll,
    move: driver.move,
    physicalCursor: driver.physicalCursor,
    focus: driver.focus,
    active: driver.active,
    ownFocus: driver.ownFocus,
    isFocused: bar.isFocused,
    map: Guard.prototype.map,
    send: bar.webContents.send,
    cursor: screen.getCursorScreenPoint,
    trusted: systemPreferences.isTrustedAccessibilityClient,
  };
  const scrolls = [];
  let frame = 0;
  let approvalFrame;
  try {
    driver.scroll = (dy) => scrolls.push(dy);
    driver.move = () => assert.fail("unexpected pointer movement");
    Guard.prototype.map = async () => [];
    if (process.platform === "darwin")
      systemPreferences.isTrustedAccessibilityClient = () => true;
    // Move during the first scroll's result check. Starting a new action
    // batch for the next scroll would accept the new position as its origin.
    screen.getCursorScreenPoint = () => ({ x: frame >= 2 ? 180 : 100, y: 100 });
    if (process.platform === "win32")
      driver.physicalCursor = () =>
        screen.dipToScreenPoint(screen.getCursorScreenPoint());
    bar.webContents.send = function (channel, event, data) {
      if (channel !== "ui" || event !== "media")
        return original.send.apply(this, arguments);
      assert.equal(data.kind, "frame");
      ipcMain.emit(
        "result",
        { sender: bar.webContents, senderFrame: bar.webContents.mainFrame },
        data.id,
        approvalFrame || "synthetic frame " + ++frame,
      );
    };
    // With no other foreground window, Windows can leave the bar focused.
    // Labels still display, but a mixed workflow must stop before any input.
    driver.focus = () => {};
    bar.isFocused = () => true;
    if (process.platform === "win32")
      driver.active = () => bar.getNativeWindowHandle().readBigUInt64LE();
    await send('save workflow visual ["label Ready"]');
    await check('$("answer").textContent==="Saved visual"');
    await send("run workflow visual");
    await check('$("answer").textContent==="Workflow complete"');
    await send('save workflow mixed ["label Ready","scroll down"]');
    await check('$("answer").textContent==="Saved mixed"');
    await send("run workflow mixed");
    await check(
      '$("answer").textContent==="Paused · Focus the intended window and try again."',
    );
    assert.equal(frame, 0);
    assert.deepEqual(scrolls, []);
    bar.isFocused = original.isFocused;
    console.log("Retained focus allows labels and blocks mixed workflows");
    // The pointer replay uses a stable synthetic foreground just like its
    // screen frames. Hiding the bar can deactivate the fixture on macOS.
    if (driver.active) driver.active = () => "workflow-target";
    if (driver.ownFocus) driver.ownFocus = () => false;
    await send('save workflow twice ["scroll down","scroll down"]');
    await check('$("answer").textContent==="Saved twice"');
    await send("run workflow twice");
    await check('$("answer").textContent==="Paused · Pointer moved"');
    assert.deepEqual(scrolls, [600]);
    assert.equal(frame, 2);
    console.log("Pointer takeover stopped workflow replay after one scroll");
    if (process.platform === "win32") driver.active = () => 1n;
    await checkContinuation(bar, send, check, scrolls);
    approvalFrame = nativeImage
      .createFromBitmap(Buffer.alloc(320 * 140 * 4, 255), {
        width: 320,
        height: 140,
      })
      .toDataURL();
    await checkRevision(bar, send, check, driver);
  } finally {
    driver.scroll = original.scroll;
    driver.move = original.move;
    if (process.platform === "win32")
      driver.physicalCursor = original.physicalCursor;
    driver.focus = original.focus;
    driver.active = original.active;
    driver.ownFocus = original.ownFocus;
    bar.isFocused = original.isFocused;
    Guard.prototype.map = original.map;
    screen.getCursorScreenPoint = original.cursor;
    bar.webContents.send = original.send;
    if (process.platform === "darwin")
      systemPreferences.isTrustedAccessibilityClient = original.trusted;
  }
};

// Exercise the actual gateway, main process and Continue button. The only
// transport is this scripted responder and the desktop above is synthetic.
async function checkContinuation(bar, send, check, scrolls) {
  const run = (code) => bar.webContents.executeJavaScript(code);
  const mark = { action: "label", text: "Target", x: 400, y: 500 };
  const scroll = { action: "scroll", x: 400, y: 500, dy: 240 };
  const call = (id, ...steps) => ({
    tool_calls: [
      {
        id,
        type: "function",
        function: { name: "desktop", arguments: JSON.stringify({ steps }) },
      },
    ],
  });
  const replies = [
    call("both", mark, scroll),
    call("mark", mark),
    { content: "First draft" },
    { content: "Target marked" },
    { content: "Checking" },
    call("scroll", scroll),
    { content: "Scrolled" },
  ];
  const saved = global.fetch;
  try {
    global.fetch = async (url, options) => {
      assert.equal(url, "http://127.0.0.1:8081/v1/chat/completions");
      assert(!options.headers.Authorization);
      assert(replies.length);
      return Response.json({ choices: [{ message: replies.shift() }] });
    };
    await send("Mark the target and scroll the list");
    for (const answer of ["Target marked", "Checking"]) {
      await check(
        '!busy && !$("continueTask").hidden && !$("resultNotice").hidden && $("answer").textContent==="' +
          answer +
          '"',
      );
      const entry = await run('dive.invoke("activity").then(a=>a.entries[0])');
      assert.equal(entry.status, "Check result");
      assert.deepEqual(entry.remaining, ["scroll"]);
      assert.deepEqual(scrolls, [600]);
      await run('$("continueTask").click()');
    }
    await check(
      '!busy && $("answer").textContent==="Scrolled" && $("continueTask").hidden && $("resultNotice").hidden',
    );
    assert.equal(replies.length, 0);
    assert.deepEqual(scrolls, [600, 240]);
    console.log(
      "Unfinished input survived two continuations and ran exactly once",
    );
  } finally {
    await run('dive.send("stop")');
    global.fetch = saved;
  }
}

// Start a real review with a synthetic frame. A stale Allow event from the
// old panel must not be able to dispatch anything after the edit.
async function checkRevision(bar, send, check, driver) {
  const run = (code) => bar.webContents.executeJavaScript(code);
  const original = global.fetch,
    click = driver.click;
  const prompts = [];
  let clicks = 0;
  try {
    driver.click = () => {
      clicks++;
    };
    global.fetch = async (_, options) => {
      const { messages } = JSON.parse(options.body);
      prompts.push(messages.at(-1).content[0].text);
      const message =
        prompts.length === 1
          ? {
              tool_calls: [
                {
                  id: "old",
                  type: "function",
                  function: {
                    name: "desktop",
                    arguments: JSON.stringify({
                      steps: [{ action: "click", x: 500, y: 500 }],
                    }),
                  },
                },
              ],
            }
          : { content: "Revised" };
      return Response.json({ choices: [{ message }] });
    };
    await send("Select the original item");
    await check('!$("approval").hidden && !$("editTask").hidden');
    const panel = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().endsWith("/review.html"),
    );
    assert(panel);
    const stale = {
      sender: panel.webContents,
      senderFrame: panel.webContents.mainFrame,
    };
    const start = performance.now();
    await run('$("editTask").click()');
    await check('changing && $("approval").hidden');
    assert(panel.isDestroyed());
    const elapsed = Math.round(performance.now() - start);
    ipcMain.emit("opendive:review", stale, true);
    await send("Describe it instead");
    await check('!busy && !changing && $("answer").textContent==="Revised"');
    assert.equal(prompts.length, 2);
    assert.match(prompts[1], /Original request: Select the original item/);
    assert.match(prompts[1], /Latest instruction: Describe it instead/);
    assert.equal(clicks, 0);
    console.log(
      "Correction dismissed pending approval in",
      elapsed,
      "ms. Late Allow sent no click.",
    );
  } finally {
    await run('dive.send("stop")');
    global.fetch = original;
    driver.click = click;
  }
}
