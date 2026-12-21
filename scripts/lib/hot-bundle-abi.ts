// oxlint-disable effecttsgo/node-builtin-import -- Build-time helper imported by vite.config.ts and CLI scripts.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { selectCliRuntimeExternalDependencies } from "./cli-external-packages.ts";
import { selectDesktopRuntimeExternalDependencies } from "./desktop-external-packages.ts";

export const HOT_BUNDLE_SCHEMA_VERSION = 1 as const;
export const HOT_BUNDLE_MANIFEST_ASSET = "t3-hot-bundle.json";
const HOT_BUNDLE_SHELL_LOADER_VERSION = 2;
/**
 * Совместимый ABI-хэш установленных оболочек форка (v0.1.10016–v0.1.10018 на Win/macOS/Linux).
 * Старые оболочки (до v0.1.10018) проверяют строгое равенство `manifest.shellAbiHash === currentShellAbiHash`,
 * а новые (v0.1.10018+) принимают любой `manifest.shellAbiHash` и записывают свой `currentShellAbiHash` в `active.json`.
 * Поэтому манифест `t3-hot-bundle.json` публикуется с этим хэшем, чтобы OTA всегда работал на всех платформах без GH Actions.
 */
export const HOT_BUNDLE_COMPAT_SHELL_ABI_HASH = "417655e4d9c16b2f";

export function hotBundleAssetName(version: string): string {
  return `t3-hot-bundle-${version}.tar.gz`;
}

interface PackageManifestLike {
  readonly dependencies?: Readonly<Record<string, string>>;
}

function readJson(filePath: string): PackageManifestLike {
  return JSON.parse(NodeFS.readFileSync(filePath, "utf8")) as PackageManifestLike;
}

function sortedEntries(
  record: Readonly<Record<string, string>>,
): ReadonlyArray<readonly [string, string]> {
  return Object.entries(record).sort(([left], [right]) => left.localeCompare(right));
}

/**
 * Хэш нативного контракта оболочки (версия Electron + внешние нативные зависимости desktop и server).
 * Пока хэш совпадает, установленная оболочка может безопасно грузить свежие JS-бандлы без переустановки.
 */
export function computeShellAbiHash(repoRoot: string): string {
  const desktopPkg = readJson(NodePath.join(repoRoot, "apps", "desktop", "package.json"));
  const serverPkg = readJson(NodePath.join(repoRoot, "apps", "server", "package.json"));
  const desktopDeps = desktopPkg.dependencies ?? {};
  const serverDeps = serverPkg.dependencies ?? {};
  const payload = {
    hotBundleSchemaVersion: HOT_BUNDLE_SCHEMA_VERSION,
    shellLoaderVersion: HOT_BUNDLE_SHELL_LOADER_VERSION,
    electron: desktopDeps.electron ?? "",
    desktopExternals: sortedEntries(selectDesktopRuntimeExternalDependencies(desktopDeps)),
    serverExternals: sortedEntries(selectCliRuntimeExternalDependencies(serverDeps)),
  };
  return NodeCrypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 16);
}
