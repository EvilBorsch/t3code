// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- Runs synchronously before Electron main and Effect initialize.
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

import * as Electron from "electron";

import {
  HOT_BUNDLE_ENV,
  resolveActiveHotBundleForBoot,
  resolveDefaultT3Home,
  rollbackActiveHotBundle,
} from "./updates/hotBundleRuntime.ts";

declare const __T3CODE_SHELL_ABI_HASH__: string | undefined;

interface NodeModuleInternal {
  _nodeModulePaths: (from: string) => string[];
}

function appendShellModulePaths(directories: ReadonlyArray<string>): void {
  // Нужен сам CommonJS Module: запись в объект пространства имён не меняет загрузчик.
  const mod = NodeModule.Module as unknown as NodeModuleInternal;
  const original = mod._nodeModulePaths;
  mod._nodeModulePaths = function patchedNodeModulePaths(from: string): string[] {
    const resolved = original.call(this, from);
    for (const directory of directories) {
      if (!resolved.includes(directory)) {
        resolved.push(directory);
      }
    }
    return resolved;
  };
  const existingNodePath = process.env.NODE_PATH?.trim();
  const nextParts = existingNodePath ? existingNodePath.split(NodePath.delimiter) : [];
  for (const directory of directories) {
    if (!nextParts.includes(directory)) {
      nextParts.push(directory);
    }
  }
  process.env.NODE_PATH = nextParts.join(NodePath.delimiter);
}

function bootBuiltin(): void {
  delete process.env[HOT_BUNDLE_ENV.bundleDir];
  delete process.env[HOT_BUNDLE_ENV.bundleVersion];
  delete process.env[HOT_BUNDLE_ENV.shellServerRoot];
  delete process.env[HOT_BUNDLE_ENV.bootAttemptPath];
  require("./compileCache.cjs");
  require("./main.cjs");
}

const shellAbiHash = typeof __T3CODE_SHELL_ABI_HASH__ === "string" ? __T3CODE_SHELL_ABI_HASH__ : "";
const shellVersion = Electron.app.getVersion();
process.env[HOT_BUNDLE_ENV.shellAbiHash] = shellAbiHash;
process.env[HOT_BUNDLE_ENV.shellVersion] = shellVersion;

const hotBundleAllowed =
  Electron.app.isPackaged && shellAbiHash.length > 0 && process.env[HOT_BUNDLE_ENV.disable] !== "1";

if (!hotBundleAllowed) {
  bootBuiltin();
} else {
  const t3Home = resolveDefaultT3Home(process.env);
  const active = resolveActiveHotBundleForBoot({
    t3Home,
    shellVersion,
    shellAbiHash,
  });
  if (active === null) {
    bootBuiltin();
  } else {
    const shellAppPath = NodePath.resolve(__dirname, "../../..");
    const shellServerRoot =
      // oxlint-disable-next-line t3code/no-global-process-runtime -- Pre-Effect boot entry before HostProcess exists.
      process.platform === "win32"
        ? NodePath.join(process.resourcesPath, "server.asar")
        : shellAppPath;
    appendShellModulePaths([
      NodePath.join(shellAppPath, "node_modules"),
      NodePath.join(shellAppPath, "apps", "desktop", "node_modules"),
    ]);
    process.env[HOT_BUNDLE_ENV.bundleDir] = active.bundleDir;
    process.env[HOT_BUNDLE_ENV.bundleVersion] = active.version;
    process.env[HOT_BUNDLE_ENV.shellServerRoot] = shellServerRoot;
    process.env[HOT_BUNDLE_ENV.bootAttemptPath] = active.bootAttemptPath;
    try {
      try {
        require(active.compileCachePath);
      } catch {
        require("./compileCache.cjs");
      }
      require(active.mainEntryPath);
    } catch (error) {
      console.error("[hot-bundle] Failed to boot hot bundle, rolling back to shell:", error);
      rollbackActiveHotBundle(t3Home);
      bootBuiltin();
    }
  }
}
