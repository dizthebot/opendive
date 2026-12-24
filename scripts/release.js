// Called only on a tested push to main. The tag always points to that exact commit.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { appendFileSync, existsSync, readFileSync } = require("node:fs");
const prepare = require("./prepare-downloads");
const { version } = require("../package.json");

const repo = "elreco/opendive";
const { GITHUB_SHA: sha, GITHUB_RUN_ID: run } = process.env;
const exec = (cmd, ...args) =>
  execFileSync(cmd, args, {
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  }).trim();
const api = (path, ...args) =>
  JSON.parse(exec("gh", "api", "repos/" + repo + "/" + path, ...args));

function stable(value) {
  assert.match(value, /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/);
  return value.split(".").map(Number);
}

function nextVersion(previous, requested, paths) {
  const prior = stable(previous);
  const desired = stable(requested);
  const first = desired.findIndex((part, i) => part !== prior[i]);
  if (first >= 0 && desired[first] > prior[first]) return requested;
  // Compare the entire delta since the last published build, including any
  // changes from a failed run or a push superseded while CI was queued.
  if (
    !paths.some((file) =>
      /^(app\/|assets\/|bin\/|packaging\/(?!store\/)|scripts\/(?:cua-package\.js|cua-(?:browser-)?runtime\.json)$|package(?:-lock)?\.json$|\.npmrc$|LICENSE$)/.test(
        file,
      ),
    )
  )
    return null;
  prior[2]++;
  const patch = prior.join(".");
  stable(patch);
  return patch;
}

function plan() {
  const previous = api("releases/latest").tag_name;
  assert.ok(previous.startsWith("v"));
  stable(previous.slice(1));
  if (api("branches/main").commit.sha !== sha) {
    console.log("A newer push will include these changes.");
    return;
  }
  const paths = exec(
    "git",
    "diff",
    "--no-renames",
    "--name-only",
    "-z",
    "refs/tags/" + previous,
    sha,
    "--",
  ).split("\0");
  const next = nextVersion(previous.slice(1), version, paths);
  if (!next)
    return console.log("No changes to the distributed app since " + previous);
  assert.equal(
    exec("git", "tag", "--list", "v" + next),
    "",
    "Tag already exists",
  );
  console.log("Selected v" + next + " after " + previous);
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    "previous=" + previous + "\nversion=" + next + "\n",
  );
}

function verifyAssets(files, assets) {
  const pending = new Map(files);
  for (const asset of assets) {
    const file = pending.get(asset.name);
    assert.ok(file, "Unexpected or duplicate asset " + asset.name);
    assert.equal(asset.state, "uploaded", asset.name);
    assert.equal(asset.size, file.size, asset.name);
    assert.equal(asset.digest, file.digest, asset.name);
    pending.delete(asset.name);
  }
  return Array.from(pending.values(), (file) => file.path);
}

async function publish() {
  const {
    PREVIOUS: previous,
    VERSION: selected,
    DOWNLOADS: folder,
  } = process.env;
  assert.equal(version, selected);
  stable(version);
  const tag = "v" + version;
  const files = await prepare(folder);
  exec(process.execPath, "--test", "test/downloads.test.js");
  const marker = "<!-- desktop-build " + run + " -->";
  const latest = api("releases/latest");
  if (latest.tag_name === tag && latest.target_commitish === sha) {
    assert.deepEqual(verifyAssets(files, latest.assets), []);
    return console.log("Already published " + tag);
  }
  assert.equal(
    latest.tag_name,
    previous,
    "Latest release changed during build",
  );
  const draft = api("releases?per_page=100").find((r) => r.tag_name === tag);
  let release = draft;
  if (!release) {
    const notes = ".github/releases/" + tag + ".md";
    const changes = api(
      "releases/generate-notes",
      "-f",
      "tag_name=" + tag,
      "-f",
      "target_commitish=" + sha,
      "-f",
      "previous_tag_name=" + previous,
    ).body;
    const body = [
      existsSync(notes) && readFileSync(notes, "utf8").trim(),
      "[Download OpenDive](https://elreco.github.io/opendive/download/) for Windows, macOS or Linux (x64 and ARM64). Use SHA256SUMS to verify the files. Windows builds are unsigned. The macOS apps are ad hoc signed and have not been notarized by Apple.",
      changes,
      marker,
    ]
      .filter(Boolean)
      .join("\n\n");
    release = api(
      "releases",
      "-f",
      "tag_name=" + tag,
      "-f",
      "target_commitish=" + sha,
      "-f",
      "name=OpenDive " + version,
      "-f",
      "body=" + body,
      "-F",
      "draft=true",
    );
  }
  // Resume only our own draft. Never replace a public file or somebody else's work.
  function check(r) {
    assert.ok(r.draft && !r.prerelease && r.body.endsWith(marker));
    assert.equal(r.target_commitish, sha);
    assert.equal(r.tag_name, tag);
    return verifyAssets(files, r.assets);
  }
  const pending = check(release);
  if (pending.length) exec("gh", "release", "upload", tag, ...pending);
  const endpoint = "releases/" + release.id;
  assert.deepEqual(check(api(endpoint)), []);
  assert.equal(api("releases/latest").tag_name, previous);
  const result = api(
    endpoint,
    "--method",
    "PATCH",
    "-F",
    "draft=false",
    "-f",
    "make_latest=true",
  );
  assert.equal(result.draft, false);
  assert.equal(result.tag_name, tag);
  assert.deepEqual(verifyAssets(files, result.assets), []);
  console.log("Published " + result.html_url);
}

if (require.main === module) {
  assert.equal(process.env.GITHUB_REPOSITORY, repo);
  assert.equal(process.env.GITHUB_REF, "refs/heads/main");
  assert.equal(process.env.GITHUB_EVENT_NAME, "push");
  assert.equal(exec("git", "rev-parse", "HEAD"), sha);
  if (process.argv[2] === "plan") plan();
  else if (process.argv[2] === "publish") publish();
  else throw Error("Expected plan or publish");
}
module.exports = { nextVersion, verifyAssets };
