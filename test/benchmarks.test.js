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

test("archived screenshots retain their original timing and pass counts", () => {
  const historical = require("../docs/benchmarks/desktop-1.6.0-win-x64.json");
  for (const { summary, rows } of historical) {
    const ten = rows.filter((r) => r.id <= 10);
    assert.deepEqual(
      [
        ten.filter((r) => r.outcome === "passed").length,
        median(ten.map((r) => r.firstMs)),
        median(ten.map((r) => r.elapsedMs)),
      ],
      summary.provider === "gemini" ? [10, 1905, 6097] : [6, 7165, 15911.5],
    );
  }
});

const { compare, tasks } = require("../scripts/window-results");
const {
  file,
  graphic,
  markdown,
  section,
  seconds,
} = require("../scripts/performance");
const measured = require("../docs/" + file);

test("native comparisons need the same unique tasks and observed clicks, regardless of order", () => {
  const data = structuredClone(measured);
  for (const run of data.runs) run.rows.reverse();
  assert.deepEqual(compare(data), compare(measured));
  const run = data.runs[0];
  run.rows[0].id = run.rows[1].id;
  assert.throws(() => compare(data), /duplicate task/);
  run.rows.pop();
  assert.throws(() => compare(data), /Incomplete/);
  assert.throws(
    () => compare({ ...measured, runs: [measured.runs[0], measured.runs[0]] }),
    /Duplicate model/,
  );
});

test("a reply and a code cannot turn missing, wrong or unverified window actions into passes", () => {
  const data = structuredClone(measured);
  const row = data.runs.flatMap((r) => r.rows).find((r) => r.passed);
  const valid = { ...row };
  const task = tasks[row.id - 1];
  for (const changes of [
    { inspected: false },
    { codeRead: false },
    { reordered: false },
    { status: "Check result" },
    { matched: false },
    { clicks: task.expected.slice(0, 1) },
    { clicks: [...task.expected, task.expected[1]] },
    {
      clicks: [
        task.names.find((n) => n !== task.expected[0]),
        task.expected[1],
      ],
    },
    {
      clicks: [
        task.expected[0],
        task.controls.find((n) => n !== task.expected[1]),
      ],
    },
    { firstMs: null },
    { firstMs: valid.elapsedMs + 1 },
  ]) {
    Object.assign(row, valid, changes);
    assert.throws(() => compare(data));
  }
  Object.assign(row, valid, { status: "Check result", passed: false });
  const review = compare(data)
    .flatMap((r) => r.shared)
    .find(
      (r) =>
        r.id === row.id &&
        r.status === "Check result" &&
        r.matched &&
        r.codeRead,
    );
  assert.equal(review.reason, "review");
});

test("no-click runs affect total timing but never count as instant clicks", () => {
  const data = structuredClone(measured);
  const run = data.runs[0];
  const blank = (r) =>
    Object.assign(r, {
      firstMs: null,
      elapsedMs: 59000,
      clicks: [],
      matched: false,
      codeRead: false,
      passed: false,
    });
  const series = () => compare(data).find((s) => s.model === run.model);
  blank(run.rows[0]);
  assert.equal(series().elapsed, median(run.rows.map((r) => r.elapsedMs)));
  assert.equal(
    series().clickCount,
    run.rows.filter((r) => r.clicks.length).length,
  );
  run.rows.forEach(blank);
  assert.equal(series().first, null);
  assert.equal(series().successTime, null);
  assert.equal(series().elapsed, 59000);
  assert.equal(series().score, 0);
  assert.equal(seconds(null), "—");
  assert.equal(seconds(1725, true), "1,73 s");
  run.rows[0].firstMs = 0;
  assert.throws(() => compare(data), /null time/);
});

test("both sites, the README graphic and the table use only this native report", () => {
  const result = compare(measured),
    hits = result.reduce((a, r) => a + r.score, 0);
  const read = (f) => fs.readFileSync(f, "utf8").replaceAll("\r\n", "\n");
  const svg = graphic(),
    table = markdown();
  assert.equal(read("docs/benchmarks/performance.svg"), svg);
  assert(read("README.md").includes("docs/benchmarks/performance.svg"));
  assert(read("docs/latency.md").includes(table));
  assert(table.includes(measured.revision));
  assert(file.startsWith("benchmarks/native-"));
  for (const fr of [true, false]) {
    const page = section(fr);
    assert(read(fr ? "docs/fr/index.html" : "docs/index.html").includes(page));
    assert(page.includes('href="' + (fr ? "../" : "") + file + '"'));
    assert(page.includes(measured.measuredOn));
    assert.equal((page.match(/class="hit"/g) || []).length, hits);
    assert.equal(
      (page.match(/class="miss"/g) || []).length,
      result.length * tasks.length - hits,
    );
    for (const output of [page, svg, table]) {
      assert(output.includes("Cua Driver " + measured.driver));
      assert(output.includes(measured.version));
      for (const s of result) assert(output.includes(s.name));
    }
    for (const s of result) {
      assert(
        table.includes(
          "| " + s.name + " | " + s.score + "/" + tasks.length + " |",
        ),
      );
      for (const value of [s.first, s.elapsed]) {
        assert(page.includes(seconds(value, fr)));
        assert(svg.includes(seconds(value)));
        assert(table.includes(seconds(value)));
      }
      for (const r of s.shared) {
        assert(
          page.includes(
            '<span class="perf-first">' +
              seconds(r.firstMs, fr) +
              '</span><span class="perf-elapsed">' +
              seconds(r.elapsedMs, fr) +
              "</span>",
          ),
        );
      }
    }
  }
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
test("summary counts verified effects under two seconds with missing steps included", () => {
  const { summarize } = require("../scripts/bench-results");
  const row = (changes) => ({
    id: 1,
    outcome: "passed",
    falseSuccess: false,
    duplicates: 0,
    firstMs: 100,
    firstCorrectMs: 100,
    changes,
    elapsedMs: 200,
  });
  const report = summarize([row([420, null, 1999, 2000])]);
  assert.deepEqual(report.changeToEffectUnder2s, { count: 2, total: 4 });
  assert.deepEqual(report.changeToEffectMs, {
    n: 3,
    missing: 1,
    p50: 1999,
    p95: 2000,
  });
  assert.deepEqual(summarize([]).changeToEffectUnder2s, {
    count: 0,
    total: 0,
  });
  assert.deepEqual(summarize([row([0, -1, NaN, 1999])]).changeToEffectUnder2s, {
    count: 2,
    total: 4,
  });
});
test("summary counts failed attempts by outcome", () => {
  const { summarize } = require("../scripts/bench-results");
  const row = (id, outcome) => ({
    id,
    outcome,
    falseSuccess: false,
    duplicates: 0,
    changes: [],
  });
  const report = summarize([
    row(1, "wrong-target"),
    row(1, "wrong-target"),
    row(2, "incomplete"),
    row(3, "passed"),
  ]);
  assert.deepEqual(report.failureCounts, { "wrong-target": 2, incomplete: 1 });
  assert.equal(report.failures.length, 3);
  assert.deepEqual(summarize([]).failureCounts, {});
  assert.deepEqual(summarize([row(1, "passed")]).failureCounts, {});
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
