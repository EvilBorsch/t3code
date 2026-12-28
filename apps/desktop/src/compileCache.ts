// oxlint-disable effecttsgo/node-builtin-import -- enables Node's module compile cache at process start, before any Effect runtime exists
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { enableRuntimeCompileCache } from "../../../scripts/lib/compile-cache.ts";
import { enablePreparedServerCache } from "../../../scripts/lib/server-compile-cache.ts";

interface NodeModuleInternal {
  _nodeModulePaths: (from: string) => string[];
}

function isBarePackageSpecifier(specifier: string): boolean {
  return (
    specifier.length > 0 &&
    !specifier.startsWith(".") &&
    !specifier.startsWith("/") &&
    !specifier.startsWith("\\") &&
    !specifier.startsWith("node:") &&
    !specifier.startsWith("file:") &&
    !specifier.startsWith("data:") &&
    !/^[a-zA-Z]:[\\/]/.test(specifier)
  );
}

// Когда сервер запущен из hot-бандла в ~/.t3/hot-bundles, внешние нативные пакеты (node-pty,
// playwright-core, @cursor/sdk и др.) остаются в установленной оболочке (server.asar / app.asar).
try {
  const shellServerRoot = process.env.T3CODE_HOT_BUNDLE_SHELL_SERVER_ROOT?.trim();
  if (shellServerRoot && process.env.ELECTRON_RUN_AS_NODE === "1") {
    const extraDirs = [
      NodePath.join(shellServerRoot, "node_modules"),
      NodePath.join(shellServerRoot, "apps", "server", "node_modules"),
    ];
    // createRequire использует пути CommonJS. Смена parentURL в resolve-хуке их не меняет.
    const mod = NodeModule.Module as unknown as NodeModuleInternal;
    const original = mod._nodeModulePaths;
    mod._nodeModulePaths = function patchedServerNodeModulePaths(from: string): string[] {
      const resolved = original.call(this, from);
      for (const directory of extraDirs) {
        if (!resolved.includes(directory)) {
          resolved.push(directory);
        }
      }
      return resolved;
    };
    const shellEntryUrl = NodeURL.pathToFileURL(
      NodePath.join(shellServerRoot, "apps", "server", "dist", "bin.mjs"),
    ).href;
    if (typeof NodeModule.registerHooks === "function") {
      NodeModule.registerHooks({
        resolve(specifier, context, nextResolve) {
          try {
            return nextResolve(specifier, context);
          } catch (error) {
            if (!isBarePackageSpecifier(specifier) || context.parentURL === shellEntryUrl) {
              throw error;
            }
            return nextResolve(specifier, { ...context, parentURL: shellEntryUrl });
          }
        },
      });
    }
  }
} catch {}

// Linux /tmp is shared; macOS and Windows temp dirs are per user.
// AppImage mounts change paths each launch, so Node's path-keyed cache would miss and accumulate copies.
try {
  if (!process.env.APPIMAGE || process.env.ELECTRON_RUN_AS_NODE === "1") {
    const xdgCacheHome = process.env.XDG_CACHE_HOME;
    const cacheRoot =
      // oxlint-disable-next-line t3code/no-global-process-runtime -- Loads before any Effect runtime.
      process.platform === "linux"
        ? // The XDG spec ignores relative paths.
          xdgCacheHome && NodePath.isAbsolute(xdgCacheHome)
          ? xdgCacheHome
          : NodePath.join(NodeOS.homedir(), ".cache")
        : NodeOS.tmpdir();
    const directory = NodePath.join(cacheRoot, "t3code", "compile-cache");
    const prepared =
      process.env.ELECTRON_RUN_AS_NODE === "1" &&
      enablePreparedServerCache(process.argv[1] ?? "", directory);
    if (!prepared && !process.env.APPIMAGE) {
      enableRuntimeCompileCache(directory);
    }
  }
} catch {}
