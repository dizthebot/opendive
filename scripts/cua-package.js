const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { archiveName } = require("./cua-updates");
const desktop = require("./cua-runtime.json");
const browser = require("./cua-browser-runtime.json");
const { version } = desktop;
if (version !== require("../package.json").dependencies["@trycua/cua-driver"])
  throw Error("Cua SDK and runtime versions must match");
function stage(os, arch) {
  unpack(os, arch, desktop);
  unpack(os, arch, browser);
}

function unpack(os, arch, runtime) {
  const { version, hashes } = runtime;
  const platform = os === "win32" ? "windows" : os;
  const target = platform + "-" + (arch === "x64" ? "x86_64" : arch);
  const file = archiveName(version, target);
  const hash = hashes[target];
  if (!hash) throw Error("Missing Cua archive digest");
  const root = path.join(__dirname, "../vendor");
  fs.mkdirSync(root, { recursive: true });
  const archive = path.join(root, file);
  const verified = () =>
    fs.existsSync(archive) &&
    crypto
      .createHash("sha256")
      .update(fs.readFileSync(archive))
      .digest("hex") === hash;
  if (!verified())
    execFileSync(
      "curl",
      [
        "-fsSL",
        "--retry",
        "3",
        "--max-time",
        "240",
        "-o",
        archive,
        "https://github.com/trycua/cua/releases/download/cua-driver-rs-v" +
          version +
          "/" +
          file,
      ],
      { windowsHide: true },
    );
  if (!verified()) throw Error("Cua archive integrity check failed");
  const folder = path.join(
    root,
    os + "-" + arch,
    runtime === browser ? "browser" : "",
  );
  fs.mkdirSync(folder, { recursive: true });
  const entries = execFileSync("tar", ["-tf", archive], {
    encoding: "utf8",
    windowsHide: true,
  }).split(/\r?\n/);
  const exe = entries.find((n) => /(^|\/)cua-driver(\.exe)?$/.test(n));
  if (!exe) throw Error("Missing driver executable");
  const depth = exe.split("/").length - 1;
  // A previous full SDK archive may still be cached in vendor. Check the
  // new archive itself for all helpers before using the staged directory.
  const prefix = exe.slice(0, exe.lastIndexOf("/") + 1);
  const required =
    os === "win32"
      ? ["cua-cursor-theme.exe", "cua-driver-uia.exe"]
      : ["cua-cursor-theme"];
  if (os === "linux") required.push("wayland-helper/winrects@cua/extension.js");
  for (const helper of required)
    if (!entries.includes(prefix + helper))
      throw Error("Missing Cua helper: " + helper);
  execFileSync(
    "tar",
    [
      "-xf",
      archive,
      "-C",
      folder,
      ...(depth ? ["--strip-components", String(depth)] : []),
    ],
    { windowsHide: true },
  );
  const dest = path.join(folder, path.basename(exe));
  if (!fs.statSync(dest).isFile()) throw Error("Driver missing");
  if (os !== "win32") fs.chmodSync(dest, 0o755);
  if (os === "darwin" && runtime === desktop) {
    // Build the in-process ScreenCaptureKit bridge alongside the pinned driver.
    execFileSync(
      "xcrun",
      [
        "--sdk",
        "macosx",
        "clang",
        "-arch",
        arch === "x64" ? "x86_64" : arch,
        "-mmacosx-version-min=12.3",
        "-fobjc-arc",
        "-dynamiclib",
        "-framework",
        "Foundation",
        "-framework",
        "ScreenCaptureKit",
        "-framework",
        "CoreGraphics",
        "-framework",
        "ImageIO",
        path.join(__dirname, "../packaging/macos/screen-capture.m"),
        "-o",
        path.join(folder, "opendive-screen.dylib"),
      ],
      { stdio: "inherit" },
    );
  }
  console.log("Verified Cua Driver", version, target);
}
module.exports = async ({ electronPlatformName, arch }) =>
  stage(electronPlatformName, require("builder-util").Arch[arch]);
if (require.main === module) stage(process.platform, process.arch);
