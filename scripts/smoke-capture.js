// Exercise the real bar, IPC, main capture guard and live adapter. Only
// canvas frames and an in-memory provider socket are used by this check.
const assert = require("node:assert/strict");
const { EventEmitter, once } = require("node:events");
const { ipcMain } = require("electron");
const { Gemini } = require("../app/gemini");
const { defaults } = require("../app/providers");
const gateway = require("../app/vercel");
const { submit } = require("../app/main");

module.exports = async function checkCapture(run, check) {
  const original = gateway.CustomGateway;
  const sessions = [];
  class Socket extends EventEmitter {
    readyState = 1;
    frames = 0;
    constructor() {
      super();
      sessions.push(this);
      queueMicrotask(() => this.emit("open"));
    }
    send(payload) {
      const packet = JSON.parse(payload);
      if (packet.setup)
        queueMicrotask(() =>
          this.emit("message", Buffer.from('{"setupComplete":{}}')),
        );
      if (
        packet.realtimeInput?.video ||
        packet.clientContent?.turns.some((t) =>
          t.parts.some((p) => p.inlineData),
        )
      )
        this.frames++;
    }
    close() {
      this.readyState = 3;
    }
  }
  gateway.CustomGateway = class extends Gemini {
    constructor(_, options) {
      super(
        "fixture",
        {
          ...options,
          provider: "gemini",
          model: defaults.gemini,
          nativeCatalog: undefined,
        },
        Socket,
      );
    }
  };
  const results = [];
  const count = (_, id) => results.push(id);
  ipcMain.on("result", count);
  try {
    for (const action of ["revoke", "stop"]) {
      await run(
        `window.gate=Promise.withResolvers();video.play=()=>gate.promise;undefined`,
      );
      const pending = submit(null, "Describe the canvas");
      await check("!!display && !!opening && busy");
      const stopped = once(ipcMain, "stop");
      await run(
        action === "revoke"
          ? "display.getVideoTracks()[0].onended()"
          : 'dive.send("stop")',
      );
      await stopped;
      await pending;
      await check('!display && !busy && $("sharing").hidden');
      await run("delete video.play;gate.resolve();delete window.gate");
      assert.equal(sessions.at(-1).readyState, 3);
      assert.equal(sessions.at(-1).frames, 0);
    }
    await submit(null, "Describe the new canvas");
    assert.deepEqual(
      sessions.map((s) => s.frames),
      [0, 0, 1],
    );
    assert.equal(results.length, 1);
    console.log(
      "Revocation and Stop dropped pending frames before Gemini. New session delivered one.",
    );
  } finally {
    ipcMain.removeListener("result", count);
    gateway.CustomGateway = original;
    const stopped = once(ipcMain, "stop");
    await run('delete video.play;window.gate?.resolve();dive.send("stop")');
    await stopped;
    await check("!busy && !display");
  }
};
