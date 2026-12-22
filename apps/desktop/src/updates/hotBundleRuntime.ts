// oxlint-disable effecttsgo/node-builtin-import -- Runs synchronously in boot.cjs before Effect initializes.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { compareSemverVersions } from "@t3tools/shared/semver";

export const HOT_BUNDLE_SCHEMA_VERSION = 1 as const;
const HOT_BUNDLE_MAX_BOOT_ATTEMPTS = 2;

export const HOT_BUNDLE_ENV = {
  shellAbiHash: "T3CODE_SHELL_ABI_HASH",
  shellVersion: "T3CODE_SHELL_VERSION",
  bundleDir: "T3CODE_HOT_BUNDLE_DIR",
  bundleVersion: "T3CODE_HOT_BUNDLE_VERSION",
  shellServerRoot: "T3CODE_HOT_BUNDLE_SHELL_SERVER_ROOT",
  bootAttemptPath: "T3CODE_HOT_BUNDLE_BOOT_ATTEMPT_PATH",
  disable: "T3CODE_DISABLE_HOT_BUNDLE",
} as const;

export interface ActiveHotBundleRecord {
  readonly schemaVersion: 1;
  readonly version: string;
  readonly shellAbiHash: string;
  readonly bundleDir: string;
}

interface BootAttemptRecord {
  readonly version: string;
  readonly attempts: number;
}

export interface ResolvedHotBundleBoot {
  readonly version: string;
  readonly bundleDir: string;
  readonly mainEntryPath: string;
  readonly compileCachePath: string;
  readonly bootAttemptPath: string;
}

function resolveHotBundlesRoot(t3Home: string): string {
  return NodePath.join(t3Home, "hot-bundles");
}

export function resolveDefaultT3Home(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.T3CODE_HOME?.trim();
  return configured && configured.length > 0 ? configured : NodePath.join(NodeOS.homedir(), ".t3");
}

export function resolveActiveRecordPath(t3Home: string): string {
  return NodePath.join(resolveHotBundlesRoot(t3Home), "active.json");
}

function resolveBootAttemptPath(t3Home: string): string {
  return NodePath.join(resolveHotBundlesRoot(t3Home), "boot-attempt.json");
}

export function resolveHotBundleVersionDir(t3Home: string, version: string): string {
  return NodePath.join(resolveHotBundlesRoot(t3Home), "versions", version);
}

function readJsonFile(filePath: string): unknown {
  try {
    return JSON.parse(NodeFS.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function parseActiveRecord(value: unknown): ActiveHotBundleRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (
    record.schemaVersion !== HOT_BUNDLE_SCHEMA_VERSION ||
    typeof record.version !== "string" ||
    record.version.trim().length === 0 ||
    typeof record.shellAbiHash !== "string" ||
    record.shellAbiHash.trim().length === 0 ||
    typeof record.bundleDir !== "string" ||
    record.bundleDir.trim().length === 0
  ) {
    return null;
  }
  return {
    schemaVersion: HOT_BUNDLE_SCHEMA_VERSION,
    version: record.version,
    shellAbiHash: record.shellAbiHash,
    bundleDir: record.bundleDir,
  };
}

function parseBootAttempt(value: unknown): BootAttemptRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.version !== "string" ||
    typeof record.attempts !== "number" ||
    !Number.isInteger(record.attempts) ||
    record.attempts < 0
  ) {
    return null;
  }
  return { version: record.version, attempts: record.attempts };
}

function removeQuietly(filePath: string): void {
  try {
    NodeFS.rmSync(filePath, { force: true });
  } catch {}
}

export function writeActiveHotBundleRecord(t3Home: string, record: ActiveHotBundleRecord): void {
  const root = resolveHotBundlesRoot(t3Home);
  NodeFS.mkdirSync(root, { recursive: true });
  const target = resolveActiveRecordPath(t3Home);
  const temp = `${target}.${process.pid}.tmp`;
  NodeFS.writeFileSync(temp, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  NodeFS.renameSync(temp, target);
  removeQuietly(resolveBootAttemptPath(t3Home));
}

export function rollbackActiveHotBundle(t3Home: string): void {
  removeQuietly(resolveActiveRecordPath(t3Home));
  removeQuietly(resolveBootAttemptPath(t3Home));
}

export function markHotBundleBootSucceeded(env: NodeJS.ProcessEnv = process.env): void {
  const attemptPath = env[HOT_BUNDLE_ENV.bootAttemptPath]?.trim();
  if (attemptPath) {
    removeQuietly(attemptPath);
  }
}

/**
 * Выбирает активный hot-бандл при старте `boot.cjs`.
 * Откатывает запись при несовпадении ABI, обновлении самой оболочки или повторяющемся крэше на старте.
 */
export function resolveActiveHotBundleForBoot(input: {
  readonly t3Home: string;
  readonly shellVersion: string;
  readonly shellAbiHash: string;
}): ResolvedHotBundleBoot | null {
  const activePath = resolveActiveRecordPath(input.t3Home);
  if (!NodeFS.existsSync(activePath)) return null;

  const active = parseActiveRecord(readJsonFile(activePath));
  if (active === null) {
    rollbackActiveHotBundle(input.t3Home);
    return null;
  }
  if (
    active.shellAbiHash !== input.shellAbiHash ||
    compareSemverVersions(active.version, input.shellVersion) <= 0
  ) {
    rollbackActiveHotBundle(input.t3Home);
    return null;
  }

  const mainEntryPath = NodePath.join(
    active.bundleDir,
    "apps",
    "desktop",
    "dist-electron",
    "main.cjs",
  );
  const serverEntryPath = NodePath.join(active.bundleDir, "apps", "server", "dist", "bin.mjs");
  const compileCachePath = NodePath.join(
    active.bundleDir,
    "apps",
    "desktop",
    "dist-electron",
    "compileCache.cjs",
  );
  if (!NodeFS.existsSync(mainEntryPath) || !NodeFS.existsSync(serverEntryPath)) {
    rollbackActiveHotBundle(input.t3Home);
    return null;
  }

  const bootAttemptPath = resolveBootAttemptPath(input.t3Home);
  const previousAttempt = parseBootAttempt(readJsonFile(bootAttemptPath));
  const attempts =
    previousAttempt !== null && previousAttempt.version === active.version
      ? previousAttempt.attempts
      : 0;
  if (attempts >= HOT_BUNDLE_MAX_BOOT_ATTEMPTS) {
    rollbackActiveHotBundle(input.t3Home);
    return null;
  }

  try {
    NodeFS.mkdirSync(NodePath.dirname(bootAttemptPath), { recursive: true });
    NodeFS.writeFileSync(
      bootAttemptPath,
      JSON.stringify({ version: active.version, attempts: attempts + 1 }),
      "utf8",
    );
  } catch {}

  return {
    version: active.version,
    bundleDir: active.bundleDir,
    mainEntryPath,
    compileCachePath,
    bootAttemptPath,
  };
}

export function pruneOldHotBundles(t3Home: string, keepVersions: ReadonlySet<string>): void {
  const versionsDir = NodePath.join(resolveHotBundlesRoot(t3Home), "versions");
  let entries: string[];
  try {
    entries = NodeFS.readdirSync(versionsDir);
  } catch {
    return;
  }
  for (const name of entries) {
    if (keepVersions.has(name)) continue;
    try {
      NodeFS.rmSync(NodePath.join(versionsDir, name), { recursive: true, force: true });
    } catch {}
  }
}
