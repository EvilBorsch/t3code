#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import effecttsgo/global-console effecttsgo/global-date -- Standalone Node CLI packager script without Effect runtime.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import {
  HOT_BUNDLE_COMPAT_SHELL_ABI_HASH,
  HOT_BUNDLE_MANIFEST_ASSET,
  HOT_BUNDLE_SCHEMA_VERSION,
  hotBundleAssetName,
} from "./lib/hot-bundle-abi.ts";
import { createTarGzBuffer, type TarFileEntry } from "./lib/hot-bundle-tar.ts";

const REPO_ROOT = NodePath.resolve(NodeURL.fileURLToPath(new URL("..", import.meta.url)));

function collectFiles(rootDir: string, archivePrefix: string, entries: TarFileEntry[]): void {
  const dirEntries = NodeFS.readdirSync(rootDir, { withFileTypes: true });
  for (const dirEntry of dirEntries) {
    const absolutePath = NodePath.join(rootDir, dirEntry.name);
    const relativeArchivePath = `${archivePrefix}/${dirEntry.name}`;
    if (dirEntry.isDirectory()) {
      collectFiles(absolutePath, relativeArchivePath, entries);
      continue;
    }
    if (!dirEntry.isFile()) continue;
    // Исходные sourcemaps сильно раздувают OTA-архив и не нужны в рантайме.
    if (dirEntry.name.endsWith(".map")) continue;
    entries.push({
      path: relativeArchivePath,
      contents: NodeFS.readFileSync(absolutePath),
    });
  }
}

export interface PackedHotBundle {
  readonly version: string;
  readonly shellAbiHash: string;
  readonly archivePath: string;
  readonly manifestPath: string;
  readonly assetName: string;
  readonly sha256: string;
  readonly size: number;
  readonly fileCount: number;
}

export function packHotBundle(input: {
  readonly repoRoot?: string;
  readonly version: string;
  readonly outputDir: string;
  readonly notes?: string;
  readonly publishedAt?: string;
  readonly shellAbiHash?: string;
}): PackedHotBundle {
  const repoRoot = input.repoRoot ?? REPO_ROOT;
  const serverDist = NodePath.join(repoRoot, "apps", "server", "dist");
  const desktopDist = NodePath.join(repoRoot, "apps", "desktop", "dist-electron");

  if (!NodeFS.existsSync(NodePath.join(serverDist, "bin.mjs"))) {
    throw new Error(`Missing built server entry at ${NodePath.join(serverDist, "bin.mjs")}`);
  }
  if (!NodeFS.existsSync(NodePath.join(desktopDist, "main.cjs"))) {
    throw new Error(`Missing built desktop entry at ${NodePath.join(desktopDist, "main.cjs")}`);
  }

  const shellAbiHash = input.shellAbiHash?.trim() || HOT_BUNDLE_COMPAT_SHELL_ABI_HASH;
  const publishedAt = input.publishedAt ?? new Date().toISOString();
  const entries: TarFileEntry[] = [];
  collectFiles(serverDist, "apps/server/dist", entries);
  collectFiles(desktopDist, "apps/desktop/dist-electron", entries);
  entries.push({
    path: "hot-bundle-meta.json",
    contents: Buffer.from(
      `${JSON.stringify(
        {
          schemaVersion: HOT_BUNDLE_SCHEMA_VERSION,
          version: input.version,
          shellAbiHash,
          publishedAt,
        },
        null,
        2,
      )}\n`,
      "utf8",
    ),
  });

  const archiveBuffer = createTarGzBuffer(entries);
  const sha256 = NodeCrypto.createHash("sha256").update(archiveBuffer).digest("hex");
  const assetName = hotBundleAssetName(input.version);

  NodeFS.mkdirSync(input.outputDir, { recursive: true });
  const archivePath = NodePath.join(input.outputDir, assetName);
  const manifestPath = NodePath.join(input.outputDir, HOT_BUNDLE_MANIFEST_ASSET);
  NodeFS.writeFileSync(archivePath, archiveBuffer);

  const manifest = {
    schemaVersion: HOT_BUNDLE_SCHEMA_VERSION,
    version: input.version,
    shellAbiHash,
    assetName,
    sha256,
    size: archiveBuffer.byteLength,
    publishedAt,
    ...(input.notes ? { notes: input.notes } : {}),
  };
  NodeFS.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  return {
    version: input.version,
    shellAbiHash,
    archivePath,
    manifestPath,
    assetName,
    sha256,
    size: archiveBuffer.byteLength,
    fileCount: entries.length,
  };
}

if (import.meta.main) {
  const { values } = NodeUtil.parseArgs({
    options: {
      version: { type: "string" },
      "output-dir": { type: "string", default: NodePath.join(REPO_ROOT, "release", "hot-bundle") },
      notes: { type: "string" },
    },
  });
  const version = values.version?.trim();
  if (!version) {
    throw new Error(
      "Usage: node scripts/pack-hot-bundle.ts --version <semver> [--output-dir <dir>] [--notes <text>]",
    );
  }
  const packed = packHotBundle({
    version,
    outputDir: NodePath.resolve(values["output-dir"]),
    ...(values.notes ? { notes: values.notes } : {}),
  });
  console.log(
    `Packed hot bundle ${packed.version} (ABI ${packed.shellAbiHash}, ${packed.fileCount} files, ${(packed.size / (1024 * 1024)).toFixed(2)} MB) -> ${packed.archivePath}`,
  );
}
