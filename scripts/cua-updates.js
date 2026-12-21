const fs = require("node:fs");
const runtime = require("./cua-runtime.json");
const sdk = require("../package.json").dependencies["@trycua/cua-driver"];
function newer(version, current) {
  const parts = (v) => {
    if (!/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v))
      throw Error("Invalid Cua version");
    return v.split(".").map(Number);
  };
  const a = parts(version),
    b = parts(current);
  return (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;
}
// macOS embeds the npm SDK and needs the standalone signed executables,
// not the nested CuaDriver.app shipped in the macOS CLI archive.
const targets = ["darwin", "linux", "windows"].flatMap((platform) =>
  ["arm64", "x86_64"].map((arch) => platform + "-" + arch),
);
function archiveName(version, target) {
  if (!targets.includes(target)) throw Error("Unsupported Cua architecture");
  const suffix = target.startsWith("darwin-")
    ? "-binary.tar.gz"
    : target.startsWith("windows-")
      ? "-cli.zip"
      : "-cli.tar.gz";
  return "cua-driver-rs-" + version + "-" + target + suffix;
}
function manifest(version, release) {
  if (release.draft || release.tag_name !== "cua-driver-rs-v" + version)
    throw Error("Wrong Cua release");
  const hashes = {};
  for (const target of targets) {
    const name = archiveName(version, target);
    const matches = release.assets.filter((asset) => asset.name === name);
    const digest =
      matches.length === 1 && matches[0].state === "uploaded"
        ? matches[0].digest
        : null;
    if (!/^sha256:[0-9a-f]{64}$/.test(digest))
      throw Error("Missing archive or digest for " + target);
    hashes[target] = digest.slice(7);
  }
  return { version, hashes };
}
async function json(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw Error(url + " returned " + response.status);
  return response.json();
}
async function run() {
  const sync = process.argv.includes("--sync");
  const version = sync
    ? sdk
    : (await json("https://registry.npmjs.org/@trycua%2fcua-driver/latest"))
        .version;
  const update = newer(version, runtime.version);
  if (!update && version !== runtime.version)
    throw Error("Refusing Cua downgrade");
  const next = manifest(
    version,
    await json(
      "https://api.github.com/repos/trycua/cua/releases/tags/cua-driver-rs-v" +
        version,
    ),
  );
  if (!update) require("node:assert/strict").deepEqual(next, runtime);
  else if (sync)
    fs.writeFileSync(
      require.resolve("./cua-runtime.json"),
      JSON.stringify(next, null, 2) + "\n",
    );
  else if (process.env.GITHUB_OUTPUT)
    fs.appendFileSync(process.env.GITHUB_OUTPUT, "version=" + version + "\n");
  console.log(
    "Pinned Cua " + runtime.version + " / upstream checked " + version,
  );
}
if (require.main === module)
  run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
module.exports = { archiveName, manifest, newer };
