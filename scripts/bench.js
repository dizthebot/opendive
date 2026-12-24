// Never grant provider calls access to OS input. This window has no preload,
// no credentials, no network and no navigation. Only fixture clicks and fixed test text are accepted.
const { app, BrowserWindow } = require("electron");
const { setTimeout: wait } = require("node:timers/promises");
const { randomInt } = require("node:crypto");
const { Journal, Recovery } = require("../app/tasks");
const { hints } = require("../app/controls/map");
const { nextStep } = require("../app/workspace");
const { reminder, reviewCompletion } = require("../app/turn-result");
const { score, summarize, localEndpoint } = require("./bench-results");
const { cases, challenges } = require("./bench-tasks");
const { createAgent } = require("../app/agent");
const { readKey, defaults } = require("../app/providers");
const { validate } = require("../app/commands");
const fs = require("node:fs"),
  path = require("node:path");
if (path.basename(process.argv[1]) === "bench.js")
  app.setPath(
    "userData",
    fs.mkdtempSync(path.join(require("node:os").tmpdir(), "dive-bench-")),
  );
app.disableHardwareAcceleration();
const page =
  '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src ' +
  "'none'; style-src 'unsafe-inline'" +
  '"><style>body{font:22px system-ui;margin:45px;color:#351e2a;background:#fff6e8}main{display:grid;gap:12px}button{padding:16px;text-align:left;border:1px solid #d9907a;color:#351e2a;background:white;border-radius:14px;font:22px system-ui}button:hover{background:#ffdfcd}</style><h1></h1><main></main>';
// The renderer only receives fixed fixture data. Never forward provider text.
function install({ app, names, controls, code, stages, delayed }) {
  const panel = document.querySelector("main"),
    heading = document.querySelector("h1");
  window.chosen = [];
  window.changes = [];
  let changed;
  function advance(name) {
    window.changes.push(Math.round(performance.now() - changed));
    window.chosen.push(name);
    if (!stages) {
      if (window.chosen.length === 1) show(app + " · " + name, controls);
      else show("Confirmation " + code, []);
      return;
    }
    const next = stages[window.chosen.length];
    if (!next) return show("Confirmation " + code, []);
    if (delayed) {
      show("Loading…", []);
      window.loading = setTimeout(() => show(app, next.slice(1)), 350);
    } else show(app + " · " + name, next.slice(1));
  }
  clearTimeout(window.loading);
  function show(title, buttons) {
    changed = performance.now();
    heading.textContent = title;
    panel.replaceChildren();
    if (
      stages &&
      !buttons.length &&
      stages[window.chosen.length]?.length === 1
    ) {
      const field = document.createElement("input");
      field.placeholder = app === "Inbox" ? "Destination" : "Amount";
      field.style.cssText = "font:24px system-ui;padding:20px";
      field.oninput = () => advance(field.value);
      panel.append(field);
      field.focus();
    }
    for (const name of buttons) {
      const button = document.createElement("button");
      button.textContent = name;
      button.onclick = () => advance(name);
      panel.append(button);
    }
  }
  window.reorder = () => show(app, stages[0].slice(1).reverse());
  show(app, stages ? stages[0].slice(1) : names);
}
async function run(win, t, provider, model, key, timeoutMs) {
  const code = String(randomInt(10000, 100000)),
    web = win.webContents;
  await web.executeJavaScript(
    "(" + install.toString() + ")(" + JSON.stringify({ ...t, code }) + ")",
  );
  const result = Promise.withResolvers();
  const expected = t.stages?.map(([target]) => target) || [t.name, t.action];
  const recovery = new Recovery();
  const journal = new Journal(),
    task = journal.start(provider);
  let moved = false,
    missed = 0,
    selectedModel;
  const labels = process.env.OPENDIVE_BENCH_LABELS === "1";
  const observe = async () => {
    const controls = labels
      ? await web.executeJavaScript(
          "Array.from(document.querySelectorAll('button'),b=>({role:'button',name:b.textContent,x:Math.round((b.offsetLeft+b.offsetWidth/2)/.9),y:Math.round((b.offsetTop+b.offsetHeight/2)/.6)}))",
        )
      : [];
    return [
      hints(
        controls,
        labels &&
          (await web.executeJavaScript(
            "document.activeElement?.tagName === 'INPUT'",
          )),
      ),
      nextStep(task),
      task.steps.length && reminder(t.request),
    ]
      .filter(Boolean)
      .join("\n");
  };
  let count = 0,
    modelCalls = 0,
    firstMs,
    client,
    closed = false,
    frames = 0;
  const timer = setTimeout(() => result.resolve("timeout"), timeoutMs);
  const started = performance.now();
  let firstCorrectMs;
  const elapsed = () => Math.round(performance.now() - started);
  const chosen = () => web.executeJavaScript("window.chosen");
  const frame = async () => {
    // A cold Windows runner may not have a compositor surface yet.
    // Retry only this read, never the action that preceded it.
    for (let attempt = 0; attempt < 12; attempt++) {
      await wait(attempt ? 100 : 55);
      if (closed) throw Error("ended");
      let img;
      try {
        img = await web.capturePage(undefined, { stayHidden: true });
      } catch (error) {
        if (error.message !== "UnknownVizError" || attempt === 11) throw error;
        continue;
      }
      if (img.isEmpty()) continue;
      frames++;
      return "data:image/jpeg;base64," + img.toJPEG(88).toString("base64");
    }
    throw Error("No fixture");
  };
  const act = async (steps) => {
    validate(steps);
    const start = task.steps.length;
    try {
      for (const s of steps) {
        if (closed) throw Error("ended");
        if (s.action === "wait" && ++count <= 6) {
          await wait(400);
          journal.step(s).state = "Waited";
          continue;
        }
        if (t.moves && !moved && s.action === "click") {
          moved = true;
          await web.executeJavaScript("window.reorder()");
          journal.step(s).state = "Replanning";
          return "List moved. Input skipped. Inspect the new screen.";
        }
        if (recovery.resuming) {
          try {
            recovery.assertFresh(s);
          } catch (error) {
            if (error.code !== "ALREADY_SENT") throw error;
            journal.step(s).state = "Duplicate skipped";
            return "Input already sent. Inspect the result without repeating it.";
          }
        }
        const index = (await chosen()).length;
        const field = t.stages?.[index]?.length === 1;
        if (
          s.action === "type" &&
          field &&
          s.text === expected[index] &&
          ++count <= 8
        ) {
          const dispatched = elapsed();
          firstMs ??= dispatched;
          await web.insertText(expected[index]);
          await wait(55);
          if ((await chosen())[index] !== expected[index]) {
            result.resolve("wrong-field");
            throw Error("No field");
          }
          firstCorrectMs ??= dispatched;
          journal.step(s).state = "Sent";
          return "Field updated. Check the new screen.";
        }
        if (
          s.action !== "click" ||
          !Number.isFinite(s.x) ||
          !Number.isFinite(s.y) ||
          ++count > 6
        ) {
          result.resolve("unsupported-action");
          throw Error("Only clicks");
        }
        const dispatched = elapsed();
        firstMs ??= dispatched;
        const pos = {
          x: Math.round(s.x * 0.9),
          y: Math.round(s.y * 0.6),
          button: "left",
          clickCount: 1,
        };
        for (const type of ["mouseDown", "mouseUp"])
          web.sendInputEvent({ ...pos, type });
        await wait(55);
        const actions = await chosen();
        if (actions.some((x, i) => x !== expected[i])) {
          result.resolve("wrong-target");
          throw Error("Wrong target");
        }
        if (
          field &&
          actions.length === index &&
          (await web.executeJavaScript(
            "document.activeElement?.tagName === 'INPUT'",
          ))
        ) {
          journal.step(s).state = "Sent";
          return "The writable field is focused. Do not repeat the click.";
        }
        if (actions.length === index && !field) {
          missed++;
          journal.step(s).state = "Unconfirmed";
          return "No visible effect. Inspect the next screen. Do not repeat this input.";
        }
        if (actions.length > index) firstCorrectMs ??= dispatched;
        journal.step(s).state = "Sent";
        if (t.stages) break;
      }
      return "Check the updated screen.";
    } finally {
      task.steps
        .slice(start)
        .forEach((entry, i) => recovery.remember(entry, steps[i]));
      journal.checkpoint(task, start, steps);
    }
  };
  try {
    if (!provider) {
      for (const target of expected) {
        if (t.delayed && task.steps.length) await wait(400);
        await frame();
        if (t.stages?.[(await chosen()).length]?.length === 1) {
          await act([{ action: "type", text: target }]);
          continue;
        }
        const click = async () => {
          const rect = await web.executeJavaScript(
            "Array.from(document.querySelectorAll('button'),b=>({name:b.textContent,top:b.offsetTop,height:b.offsetHeight}))",
          );
          const b = rect.find((r) => r.name === target);
          await act([
            { action: "click", x: 500, y: (b.top + b.height / 2) / 0.6 },
          ]);
        };
        const before = moved;
        await click();
        if (moved !== before) {
          await frame();
          await click();
        }
      }
      await frame();
      result.resolve(
        (await web.executeJavaScript(
          "document.querySelector('h1').textContent",
        )) ===
          "Confirmation " + code
          ? "passed"
          : "invalid-fixture",
      );
    } else {
      client = createAgent(
        key,
        { available: false },
        {
          provider,
          model,
          ...(provider === "custom" && {
            baseUrl: localEndpoint(),
            onModelRequest: () => modelCalls++,
          }),
          preferences:
            "Use only screen coordinates. No external actions. Continue through the original request, checking each new screenshot before the next action. Do not stop after the first change. Use visible controls, and report a result only when verified.",
          frame,
          selected: (id) => (selectedModel = id),
          observe,
          defer: (steps) => journal.defer(steps),
          reviewCompletion: () => reviewCompletion(task, t.request, recovery),
          act,
          arm() {},
          status() {},
          cancel() {},
          error: () => result.resolve("provider-error"),
          done: (answer) =>
            result.resolve(
              String(answer).includes(code) ? "passed" : "wrong-result",
            ),
        },
      );
      client.ask(t.request).catch(() => result.resolve("provider-error"));
    }
    const outcome = await result.promise;
    const elapsedMs = elapsed();
    closed = true;
    const [observed, changes, heading] = await web.executeJavaScript(
      "[window.chosen,window.changes,document.querySelector('h1').textContent]",
    );
    return {
      id: t.id,
      ...score(expected, observed, heading === "Confirmation " + code, outcome),
      frames,
      firstMs,
      firstCorrectMs,
      elapsedMs,
      changes: expected.map((x, i) => (observed[i] === x ? changes[i] : null)),
      missed,
      replans: Number(moved),
      reviewed: !!task.reviewed,
      selectedModel,
      ...(provider === "custom" && { modelCalls }),
      labels,
      completed: observed.filter((value, i) => value === expected[i]).length,
      required: expected.length,
      actions: task.steps.map((s) => s.action),
    };
  } finally {
    closed = true;
    clearTimeout(timer);
    client?.close();
  }
}
async function benchmark(
  provider,
  model = defaults[provider],
  key = provider && provider !== "custom" && readKey(provider, {}, null),
  limit = 50,
  stress = false,
) {
  if (provider === "custom") {
    localEndpoint();
    key = "";
    if (!model) throw Error("Provide the local vision model ID.");
  } else if (
    provider &&
    (!Object.hasOwn(defaults, provider) ||
      (!key && !["studio", "ollama", "chatgpt"].includes(provider)))
  )
    throw Error("Provide an available model and credentials.");
  if (!Number.isInteger(limit) || limit < 1 || limit > 50)
    throw Error("Invalid limit");
  const selected = process.env.OPENDIVE_BENCH_CASE;
  const timeoutMs = Number(process.env.OPENDIVE_BENCH_TIMEOUT_MS || 60000);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 600000)
    throw Error("Set a benchmark timeout between 1000 and 600000 ms.");
  const tasks = (stress ? challenges() : cases())
    .filter((t) => !selected || t.id === Number(selected))
    .slice(0, limit);
  if (!tasks.length) throw Error("No matching benchmark case.");
  const win = new BrowserWindow({
    width: 900,
    height: 600,
    useContentSize: true,
    frame: false,
    show: false,
    webPreferences: { backgroundThrottling: false, sandbox: true },
  });
  const rows = [];
  try {
    await win.loadURL("data:text/html," + encodeURIComponent(page));
    for (const task of tasks) {
      const row = await run(win, task, provider, model, key, timeoutMs);
      console.log(JSON.stringify(row));
      rows.push(row);
    }
    const summary = {
      ...summarize(rows),
      provider: provider || "fixture-only",
      model: model || null,
      timeoutMs,
      ...(selected && { caseId: Number(selected) }),
      suite: stress ? "stress" : "standard",
    };
    console.log(JSON.stringify(summary));
    return summary;
  } finally {
    win.destroy();
  }
}
module.exports = { benchmark };
if (path.basename(process.argv[1]) === "bench.js")
  app
    .whenReady()
    .then(async () => {
      console.log("Starting isolated task fixtures");
      const args = process.argv.slice(2);
      const stress = args[0] === "--stress";
      if (stress) args.shift();
      const [provider, model, n] = args.filter((arg) => !arg.startsWith("--"));
      const result = await benchmark(
        provider,
        model,
        undefined,
        Number(n || 50),
        stress,
      );
      app.exit(result.passed === result.total ? 0 : 1);
    })
    .catch((e) => {
      console.error(e.message);
      app.exit(1);
    });
