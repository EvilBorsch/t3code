import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

// oxlint-disable-next-line t3code/no-global-process-runtime -- The Swift compiler targets the actual host; this script has no Effect runtime.
const hostArch = process.arch;
// oxlint-disable-next-line t3code/no-global-process-runtime -- The Speech framework exists only in the macOS SDK.
const hostPlatform = process.platform;
const hostEnv = process.env;

function resolveXcrunEnv() {
  // На раннерах macos-15 Xcode 26 предустановлен в /Applications/Xcode_26*.app, но не выбран по умолчанию.
  if (hostEnv.DEVELOPER_DIR) return hostEnv;
  try {
    const sdkVersion = NodeChildProcess.execFileSync(
      "xcrun",
      ["--sdk", "macosx", "--show-sdk-version"],
      { encoding: "utf8", env: hostEnv },
    ).trim();
    if (Number.parseInt(sdkVersion, 10) >= 26) return hostEnv;
  } catch {}
  try {
    const candidates = NodeFS.readdirSync("/Applications")
      .filter((entry) => /^Xcode_26.*\.app$/.test(entry))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const candidate of candidates) {
      const developerDir = NodePath.join("/Applications", candidate, "Contents", "Developer");
      if (NodeFS.existsSync(developerDir)) {
        return { ...hostEnv, DEVELOPER_DIR: developerDir };
      }
    }
  } catch {}
  return hostEnv;
}

const { values } = NodeUtil.parseArgs({
  options: { output: { type: "string" }, arch: { type: "string", default: hostArch } },
});
// Packaging passes --output and must not ship without the helper; dev builds only lose the option.
const required = values.output !== undefined;

if (hostPlatform !== "darwin") {
  if (required) throw new Error("The Apple Speech helper can only be built on macOS.");
} else {
  const targets = { arm64: ["arm64"], x64: ["x86_64"], universal: ["arm64", "x86_64"] }[
    values.arch
  ];
  if (targets === undefined) throw new Error(`Unsupported macOS architecture: ${values.arch}`);
  const root = NodeURL.fileURLToPath(new URL("../../../native/apple-speech/", import.meta.url));
  const sources = ["AppleSpeech.swift", "AppleSpeechEngine.swift"].map((file) =>
    NodePath.resolve(root, file),
  );
  const output = values.output ?? NodePath.resolve(root, "build", values.arch, "t3-apple-speech");
  let current = false;
  try {
    current =
      NodeFS.statSync(output).mtimeMs >=
      Math.max(
        ...sources.map((source) => NodeFS.statSync(source).mtimeMs),
        NodeFS.statSync(NodeURL.fileURLToPath(import.meta.url)).mtimeMs,
      );
  } catch {}
  if (!current) {
    NodeFS.mkdirSync(NodePath.dirname(output), { recursive: true });
    const temporary = `${output}.${process.pid}.tmp`;
    const slices = targets.map((target) => `${temporary}.${target}`);
    const xcrunEnv = resolveXcrunEnv();
    try {
      targets.forEach((target, index) =>
        NodeChildProcess.execFileSync(
          "xcrun",
          [
            "swiftc",
            "-O",
            "-swift-version",
            "5",
            "-parse-as-library",
            "-target",
            `${target}-apple-macos26.0`,
            ...sources,
            "-o",
            slices[index],
          ],
          { stdio: "inherit", env: xcrunEnv },
        ),
      );
      NodeChildProcess.execFileSync("xcrun", ["lipo", "-create", ...slices, "-output", temporary], {
        stdio: "inherit",
        env: xcrunEnv,
      });
      NodeFS.renameSync(temporary, output);
    } catch (cause) {
      if (required)
        throw new Error("Building the Apple Speech helper requires Xcode 26 or later.", { cause });
      console.warn(
        "Skipping the Apple Speech helper (needs Xcode 26 or later); on-device Mac dictation is unavailable in this build.",
      );
    } finally {
      for (const file of [temporary, ...slices]) NodeFS.rmSync(file, { force: true });
    }
  }
}
