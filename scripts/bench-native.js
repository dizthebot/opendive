// Opt-in, Linux X11. The local model only sees synthetic button names.
// Never forward arbitrary model arguments, window IDs or coordinates to Cua.
const assert = require("node:assert/strict");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const { app, BrowserWindow } = require("electron");
const { Cua } = require("../app/cua");
const { modelTool } = require("../app/cua-actions");
const { actions, definitions } = require("../app/driver-tools");
const { restricted, confirmTarget } = require("../app/workspace");
const { localEndpoint } = require("./bench-results");
const fixture = `<title>OpenDive sequence test</title>
<button onclick="window.first++;this.textContent='Ready'">Prepare</button>
<button onclick="window.second++;setTimeout(()=>this.textContent='Complete',180)">Review</button>
<script>window.first=window.second=0</script>`;
const names = ["Prepare", "Review"];
async function plan(endpoint, model, labels, limit, completed) {
  const res = await fetch(endpoint + "/chat/completions", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(60000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: 80,
      messages: [
        {
          role: "user",
          content: `Your task is to click Prepare, then Review once each. Verified clicks so far: ${JSON.stringify(completed)}. Do not select any of them again. The current visible buttons are ${JSON.stringify(labels)}. Return the next ${limit} available clicks in order as JSON with a clicks array. Use the exact button labels.`,
        },
      ],
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "plan",
          strict: true,
          schema: {
            type: "object",
            properties: {
              clicks: {
                type: "array",
                items: { type: "string", enum: names },
                minItems: 1,
                maxItems: limit,
              },
            },
            required: ["clicks"],
            additionalProperties: false,
          },
        },
      },
    }),
  });
  assert(res.ok);
  const { choices } = await res.json();
  assert.equal(choices[0].finish_reason, "stop");
  return JSON.parse(choices[0].message.content).clicks;
}
async function run() {
  assert.equal(process.platform, "linux");
  const model = process.argv[2];
  assert(model && !model.startsWith("--"));
  const endpoint = localEndpoint().replace(/\/$/, "");
  app.setAccessibilitySupportEnabled(true);
  const win = new BrowserWindow({
    width: 540,
    height: 320,
    frame: false,
    show: false,
    webPreferences: { backgroundThrottling: false, sandbox: true },
  });
  const driver = new Cua(
    path.join(__dirname, "../vendor/linux-" + process.arch),
    null,
    () => ({ showCursor: false }),
  );
  try {
    const tools = definitions(await driver.connect());
    const target = {
      pid: process.pid,
      window_id: win.getNativeWindowHandle().readUInt32LE(),
    };
    for (const limit of [2, 1, 1, 2, 2, 1]) {
      await win.loadURL("data:text/html," + encodeURIComponent(fixture));
      win.showInactive();
      await wait(600);
      const binding = (
        await driver.call("list_windows", { pid: target.pid })
      ).windows.find(
        (w) => w.pid === target.pid && w.window_id === target.window_id,
      );
      assert(binding?.app_name);
      const calls = {};
      const counted = Object.create(driver);
      counted.call = (tool, ...args) => {
        calls[tool] = (calls[tool] || 0) + 1;
        return driver.call(tool, ...args);
      };
      const start = performance.now();
      let modelCalls = 0,
        verified = false,
        stage = "read";
      try {
        for (let i = 0; i < 2; i += limit) {
          stage = "read";
          const state = await counted.call("get_window_state", {
            ...target,
            include_screenshot: false,
            full_output: true,
          });
          assert(!state.degraded && state.elements_complete !== false);
          const labels = state.elements
            .map((e) => e.label)
            .filter((t) => ["Prepare", "Review", "Ready"].includes(t));
          assert.equal(labels.length, 2);
          stage = "model";
          modelCalls++;
          const selected = await plan(
            endpoint,
            model,
            labels,
            limit,
            names.slice(0, i),
          );
          // Fail closed on any invalid or repeated decision. Only these
          // literal fixture operations may pass to the production adapter.
          const expected = names.slice(i, i + limit);
          stage = "selection";
          assert.deepEqual(selected, expected);
          stage = "dispatch";
          const steps = expected.map((name) => ({
            tool: "click",
            args: { role: "push button", name },
            expect: [
              {
                role: "push button",
                name: name === "Prepare" ? "Ready" : "Complete",
                timeout_ms: 2000,
              },
            ],
          }));
          const [input] = actions(tools, "run_steps", { ...target, steps });
          const signal = AbortSignal.timeout(15000);
          let checked = false;
          await modelTool(
            counted,
            restricted(input, binding),
            signal,
            () => confirmTarget(counted, binding, signal),
            (ok, report) => {
              checked = ok && report.checked;
            },
            false,
          );
          assert(checked);
        }
        stage = "result";
      } catch {
        process.exitCode = 1;
      }
      const effects = await win.webContents.executeJavaScript(
        "[window.first,window.second,document.querySelectorAll('button')[1].textContent]",
      );
      verified =
        stage === "result" &&
        effects[0] === 1 &&
        effects[1] === 1 &&
        effects[2] === "Complete";
      if (!verified) process.exitCode = 1;
      console.log(
        JSON.stringify({
          model,
          limit,
          modelCalls,
          calls,
          effects,
          verified,
          ...(!verified && { failure: stage }),
          elapsedMs: Math.round(performance.now() - start),
        }),
      );
    }
  } finally {
    await driver.close();
  }
}
app
  .whenReady()
  .then(run)
  .then(() => app.exit(process.exitCode || 0))
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
