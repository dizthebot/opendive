const test = require("node:test");
const assert = require("node:assert/strict");
const {
  median,
  rows,
  pointing,
  vision,
  scroll,
} = require("../scripts/results");
const { controls, score, fixture } = require("../scripts/pointing");
const fs = require("node:fs");
test("published scroll timings include both directions and exclude only the warm-up", () => {
  for (const [name, ms, min, max] of [
    ["chatgpt", 266, 265, 269],
    ["local", 267, 262.3, 270.9],
  ]) {
    const data = rows("scroll-" + name);
    const summary = scroll(data);
    assert.equal(summary.runs, 10);
    assert.equal(summary.under300, 10);
    assert.equal(Math.round(summary.paintMs), ms);
    assert.deepEqual([summary.minMs, summary.maxMs], [min, max]);
    assert.throws(() => scroll(data.slice(0, -1)), /Incomplete/);
    data.at(-1).afterY = 560;
    assert.throws(() => scroll(data), /Invalid/);
  }
});
test("the checkbox is scored at the image coordinates measured in Electron", () => {
  const png = fs.readFileSync(fixture("preferences"));
  const box = controls.find((c) => c[0] === "preferences")[2];
  assert.deepEqual(box, [844, 664, 877, 697]);
  assert.deepEqual(score(png, box, [894, 634]), { x: 858, y: 678, hit: true });
  assert.equal(score(png, box, [894, 668]).hit, false);
  assert.equal(score(png, box, null).hit, false);
});
test("published pointing scores preserve all coordinates and correct only the checkbox", () => {
  for (const [name] of [...vision, ["studio-qwen4-saver"]]) {
    const data = pointing(name);
    const gemma = name === "gemma3-4b";
    assert.equal(data.hits, gemma ? 1 : 7);
    assert.deepEqual(
      data.results.filter((r) => r.original !== r.hit).map((r) => r.screen),
      gemma ? [] : ["preferences"],
    );
  }
});
test("timings use the two middle values for an even number of runs", () => {
  assert.equal(
    median(
      rows("minicpm-warm")
        .filter((r) => r.hit)
        .map((r) => r.ms),
    ),
    1312,
  );
  assert.equal(
    median(
      rows("whisper")
        .slice(2)
        .map((r) => r.ms),
    ),
    369,
  );
  assert.equal(
    median(
      rows("gemini")
        .filter((r) => r.provider === "openrouter")
        .map((r) => r.actionMs),
    ),
    1159.5,
  );
});

test("the public explorer uses OpenDive artwork on the recorded pixel grid", () => {
  const path = require("node:path");
  const preview = require("../scripts/pointing-preview");
  const article = (...parts) =>
    fs.readFileSync(
      path.join(__dirname, "../docs/inside-opendive", ...parts),
      "utf8",
    );
  const html = article("index.html");
  const data = JSON.parse(
    html.match(
      /<script id="observations" type="application\/json">(.*?)<\/script>/,
    )[1],
  );
  const explorer = article("explorer.js");
  assert.match(explorer, /img\.src = illustrations\.get\(screen\)/);
  const illustrations = new Map(
    [...explorer.matchAll(/\["([a-z]+)", "(samples\/[a-z]+\.svg)"\]/g)].map(
      ([, key, src]) => [key, src],
    ),
  );
  assert.equal(illustrations.size, new Set(data.map((row) => row.screen)).size);
  assert.equal(data.length, controls.length);
  for (const [i, [screen, target, box]] of controls.entries()) {
    assert.equal(illustrations.get(screen), "samples/" + screen + ".svg");
    const png = fs.readFileSync(fixture(screen));
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    const svg = article("samples", screen + ".svg");
    assert.equal(svg, preview(screen, width, height));
    assert.match(svg, /OpenDive/);
    const trials = vision.map(([name, label]) => ({
      label,
      ...pointing(name).results[i],
    }));
    assert.deepEqual(data[i], { screen, target, box, width, height, trials });
  }
});

test("performance charts compare matching IDs and include failed attempts in medians", () => {
  const {
    compare,
    graphic,
    section,
    seconds,
  } = require("../scripts/performance");
  const runs = structuredClone(
    require("../docs/benchmarks/desktop-1.6.0-win-x64.json"),
  );
  for (const r of runs) r.rows.reverse();
  const [gemini, astra] = compare(runs);
  assert.deepEqual(
    gemini.shared.map((r) => r.id),
    astra.shared.map((r) => r.id),
  );
  assert.deepEqual(
    [gemini.score, gemini.first, gemini.elapsed, gemini.passed, gemini.total],
    [10, 1905, 6097, 48, 50],
  );
  assert.deepEqual(
    [astra.score, astra.first, astra.elapsed],
    [6, 7165, 15911.5],
  );
  assert.equal(seconds(astra.first, true), "7,17 s");
  assert.match(graphic(), /15\.91 s/);
  for (const fr of [true, false]) {
    const page = section(fr);
    assert.equal(page.match(/class="hit"/g).length, 16);
    assert.equal(page.match(/class="miss"/g).length, 4);
    assert(page.includes(seconds(gemini.first, fr)));
    assert(page.includes(seconds(astra.elapsed, fr)));
    assert(
      fs
        .readFileSync(fr ? "docs/fr/index.html" : "docs/index.html", "utf8")
        .replaceAll("\r\n", "\n")
        .includes(page),
    );
  }
  const short = runs.find((r) => r.rows.length === 10);
  short.rows[0].id = 12;
  assert.throws(() => compare(runs), /Missing or invalid timing/);
  short.rows[0].id = 1;
  assert.throws(() => compare(runs), /Duplicate task/);
});

test("fixture scoring rejects false success and records missing and duplicate effects", () => {
  const { score, summarize } = require("../scripts/bench-results");
  const expected = ["Edit", "Save"];
  const rows = [["Edit"], ["Edit", "Save", "Save"], expected].map(
    (actions, i) => ({
      id: i + 1,
      ...score(expected, actions, i !== 0, "passed"),
      firstCorrectMs: i ? i * 50 : null,
      changes: [],
      elapsedMs: i * 100,
    }),
  );
  const report = summarize(rows);
  assert.equal(report.passed, 1);
  assert.equal(report.falseSuccesses, 2);
  assert.equal(report.duplicateEffects, 1);
  assert.deepEqual(report.firstCorrectMs, {
    n: 2,
    missing: 1,
    p50: 50,
    p95: 100,
  });
  assert.equal(report.failures.length, 2);
  assert.equal(
    score(expected, expected, false, "passed").outcome,
    "incomplete",
  );
  assert.equal(score(expected, expected, true, "timeout").outcome, "timeout");
});
test("local vision fixtures never target an external host or accept a credential", () => {
  const { localEndpoint } = require("../scripts/bench-results");
  const url = "http://127.0.0.1:18654/v1";
  assert.equal(localEndpoint(url), url);
  for (const other of [
    "https://example.com/v1",
    "http://127.0.0.1.example.com",
    "http://user@127.0.0.1",
    url + "?key=private",
    url + "#private",
    "file:///v1",
  ])
    assert.throws(() => localEndpoint(other));
});
