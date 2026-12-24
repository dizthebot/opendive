// Cross-packaging needs the destination's optional Koffi dependency too.
const { copyFileSync, existsSync, mkdirSync } = require("node:fs");
const { join } = require("node:path");
const { verifySources } = require("./verify-sources");
module.exports = async ({
  appOutDir,
  electronPlatformName,
  arch,
  packager,
}) => {
  const cpu = require("builder-util").Arch[arch];
  const root =
    electronPlatformName === "darwin"
      ? join(
          appOutDir,
          packager.appInfo.productFilename + ".app",
          "Contents",
          "Resources",
        )
      : join(appOutDir, "resources");
  const required =
    electronPlatformName === "win32"
      ? ["cua-driver.exe", "cua-cursor-theme.exe", "cua-driver-uia.exe"]
      : ["cua-driver", "cua-cursor-theme"];
  if (electronPlatformName === "linux")
    required.push("wayland-helper/winrects@cua/extension.js");
  required.push(...required.map((file) => "browser/" + file));
  required.push(
    "notices/sunset.cua-theme",
    "notices/LICENSE.md",
    "notices/THIRD_PARTY_NOTICES.md",
  );
  for (const name of required)
    if (!existsSync(join(root, "cua", name)))
      throw Error("Missing Cua resource: " + name);
  // Only macOS loads the SDK, from the architecture-specific npm package.
  if (existsSync(join(root, "cua", "cua_driver_node_runtime.node")))
    throw Error("Redundant Cua SDK in the driver directory");
  const entries = verifySources(
    join(root, "app.asar"),
    packager.projectDir,
    electronPlatformName === "linux" ? ["packaging/omarchy/opendive.lua"] : [],
  );
  const extra = entries.find(
    (s) => !/^\/(app|assets|node_modules|package\.json)(\/|$)/.test(s),
  );
  if (extra || !entries.includes("/app/main.js"))
    throw Error(
      "Unexpected package contents: " + (extra || "missing app/main.js"),
    );
  const buildTool = entries.find((s) =>
    /\/node_modules\/(?:@electron\/asar|electron-builder|electron-winstaller|glob)\/package\.json$/.test(
      s,
    ),
  );
  if (buildTool)
    throw Error("Unexpected build dependency in app: " + buildTool);
  for (const file of [
    "/assets/icon.png",
    "/app/bar-bounds.js",
    "/app/reply.js",
    "/node_modules/marked/lib/marked.umd.js",
    "/app/gateway-url.js",
    "/app/chat-stream.js",
    "/app/controls/worker.js",
    "/app/controls/review-preload.js",
    "/app/controls/review.html",
    "/app/controls/review.css",
    "/app/controls/mac.js",
    "/app/controls/linux.js",
    "/app/controls/windows.js",
    "/app/label-worker.js",
    "/node_modules/tesseract-wasm/dist/tesseract-core.wasm",
    "/node_modules/tesseract-wasm/dist/tesseract-core-fallback.wasm",
    "/node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
  ]) {
    if (!entries.includes(file))
      throw Error("Missing application file: " + file);
  }
  if (electronPlatformName === "linux") {
    // Keep the standalone icon for desktop launchers. Listing it in
    // extraResources removes the copy used by the approval and tools windows.
    mkdirSync(join(root, "assets"), { recursive: true });
    copyFileSync(
      join(packager.projectDir, "assets/icon.png"),
      join(root, "assets/icon.png"),
    );
    if (!existsSync(join(root, "app.asar.unpacked", "app", "linux-startup.js")))
      throw Error(
        "The MCP launcher needs the Linux startup module outside ASAR.",
      );
    if (!existsSync(join(root, "app.asar.unpacked", "app", "gnome-portal.py")))
      throw Error(
        "The GNOME desktop portal helper must be available to Python.",
      );
    return;
  }
  if (electronPlatformName === "darwin") {
    if (!existsSync(join(root, "cua", "opendive-screen.dylib")))
      throw Error("Missing macOS screen capture library");
    const unpacked = join(root, "app.asar.unpacked", "node_modules");
    for (const file of [
      "@trycua/cua-driver/dist/embedded.js",
      `@trycua/cua-driver-darwin-${cpu}/libcua_driver_sdk.dylib`,
      `@trycua/cua-driver-darwin-${cpu}/cua_driver_node_runtime.node`,
      "@ubjs/core/package.json",
      "@ubjs/node/typescript/dist/resolve-lib.js",
    ]) {
      if (!existsSync(join(unpacked, file)))
        throw Error("Missing unpacked Cua SDK file: " + file);
    }
  }
  const name = "koffi-" + electronPlatformName + "-" + cpu;
  if (
    !existsSync(
      join(
        root,
        "app.asar.unpacked",
        "node_modules",
        "@koromix",
        name,
        electronPlatformName + "_" + cpu,
        "koffi.node",
      ),
    )
  )
    throw Error(
      "Missing " +
        name +
        ". Install dependencies on the target platform before packaging.",
    );
};
