// Summarize isolated fixtures without treating an answer or dispatched click
// as evidence. Never include the request, reply or window content.
function score(expected, observed, confirmed, outcome) {
  const exact =
    expected.length === observed.length &&
    expected.every((name, i) => name === observed[i]);
  const falseSuccess = outcome === "passed" && !(confirmed && exact);
  const duplicates = observed.filter(
    (value, i) =>
      expected.includes(value) &&
      observed.slice(0, i + 1).filter((x) => x === value).length >
        expected.filter((x) => x === value).length,
  ).length;
  return {
    outcome:
      falseSuccess ||
      (outcome === "wrong-result" && observed.length < expected.length)
        ? "incomplete"
        : outcome,
    falseSuccess,
    duplicates,
  };
}
function distribution(values) {
  const xs = values.filter(Number.isFinite).sort((a, b) => a - b);
  const percentile = (p) => xs[Math.ceil(xs.length * p) - 1] ?? null;
  return {
    n: xs.length,
    missing: values.length - xs.length,
    p50: percentile(0.5),
    p95: percentile(0.95),
  };
}
function summarize(rows) {
  return {
    os: process.platform,
    arch: process.arch,
    osRelease: require("node:os").release(),
    version: require("../package.json").version,
    driverPin: require("./cua-runtime.json").version,
    warmups: 0,
    skipped: 0,
    passed: rows.filter((r) => r.outcome === "passed").length,
    total: rows.length,
    failures: rows
      .filter((r) => r.outcome !== "passed")
      .map((r) => ({ id: r.id, outcome: r.outcome })),
    falseSuccesses: rows.filter((r) => r.falseSuccess).length,
    duplicateEffects: rows.reduce((n, r) => n + r.duplicates, 0),
    firstInputMs: distribution(rows.map((r) => r.firstMs)),
    firstCorrectMs: distribution(rows.map((r) => r.firstCorrectMs)),
    changeToEffectMs: distribution(rows.flatMap((r) => r.changes)),
    elapsedMs: distribution(rows.map((r) => r.elapsedMs)),
  };
}
// An opt-in local OpenAI-compatible vision server can run the exact same
// fixtures without cloud credentials. Never forward a stored gateway key.
function localEndpoint(address = process.env.OPENDIVE_BENCH_LOCAL_URL) {
  const url = new URL(address);
  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error("Use a local http://127.0.0.1:PORT/v1 benchmark endpoint.");
  return url.href;
}
module.exports = { score, summarize, localEndpoint };
