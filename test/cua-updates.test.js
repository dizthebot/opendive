const test = require("node:test");
const assert = require("node:assert/strict");
const { archiveName, manifest, newer } = require("../scripts/cua-updates");
const runtime = require("../scripts/cua-runtime.json");
test("Cua SDK, lock and six platform archives agree", () => {
  const { version, hashes } = runtime;
  assert.equal(
    require("../package.json").dependencies["@trycua/cua-driver"],
    version,
  );
  const lock = require("../package-lock.json").packages;
  const sdk = lock["node_modules/@trycua/cua-driver"];
  assert.equal(sdk.version, version);
  for (const platform of ["darwin", "linux", "win32"]) {
    for (const cpu of ["arm64", "x64"]) {
      const suffix = { darwin: "", linux: "-gnu", win32: "-msvc" }[platform];
      const name = "@trycua/cua-driver-" + platform + "-" + cpu + suffix;
      assert.equal(sdk.optionalDependencies[name], version, name);
      assert.equal(lock["node_modules/" + name]?.version, version, name);
    }
  }
  const assets = Object.entries(hashes).map(([target, hash]) => ({
    name: archiveName(version, target),
    state: "uploaded",
    digest: "sha256:" + hash,
  }));
  assert.equal(assets.length, 6);
  const release = { tag_name: "cua-driver-rs-v" + version, assets };
  assert.deepEqual(manifest(version, release), runtime);
  assert.throws(() => manifest(version, { ...release, draft: true }));
  assert.throws(() =>
    manifest(version, { ...release, assets: [...assets, assets[0]] }),
  );
  assets[0].state = "new";
  assert.throws(() => manifest(version, release));
  assets[0].state = "uploaded";
  assets[0].digest = "sha256:abc";
  assert.throws(() => manifest(version, release));
  assets.shift();
  assert.throws(() => manifest(version, release));
});
test("Cua update detection compares numeric releases", () => {
  assert.ok(newer("0.76.10", "0.76.8"));
  assert.ok(!newer("0.76.10", "0.77.0"));
  assert.ok(!newer("0.76.8", "0.76.8"));
  assert.throws(() => newer("0.77.0-alpha", "0.76.8"));
});

test("select standalone Mac executables and the slim Windows and Linux packages by architecture", () => {
  for (const cpu of ["arm64", "x86_64"]) {
    for (const [platform, suffix] of [
      ["darwin", "binary.tar.gz"],
      ["linux", "cli.tar.gz"],
      ["windows", "cli.zip"],
    ]) {
      const target = platform + "-" + cpu;
      assert.equal(
        archiveName("0.82.1", target),
        "cua-driver-rs-0.82.1-" + target + "-" + suffix,
      );
      assert.match(runtime.hashes[target], /^[a-f0-9]{64}$/);
    }
  }
  assert.throws(() => archiveName("0.82.1", "darwin-universal"));
  assert.throws(() => archiveName("0.82.1", "linux-ia32"));
});

test("driver help and the integration guide point to the bundled release", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  for (const file of ["app/studio-main.js", "docs/cua-driver.md"]) {
    const source = fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
    const pins = [...source.matchAll(/cua-driver-rs-v(\d+\.\d+\.\d+)/g)];
    assert(pins.length > 0, file);
    for (const [, value] of pins) assert.equal(value, runtime.version, file);
  }
});

test("the typed browser driver covers every packaged desktop architecture", () => {
  const browser = require("../scripts/cua-browser-runtime.json");
  assert.deepEqual(
    Object.keys(browser.hashes).sort(),
    Object.keys(runtime.hashes).sort(),
  );
  const { version, hashes } = browser;
  const assets = Object.entries(hashes).map(([target, hash]) => ({
    name: archiveName(version, target),
    state: "uploaded",
    digest: "sha256:" + hash,
  }));
  assert.deepEqual(
    manifest(version, { tag_name: "cua-driver-rs-v" + version, assets }),
    browser,
  );
});
