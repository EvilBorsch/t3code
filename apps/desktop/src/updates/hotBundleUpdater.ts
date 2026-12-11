// oxlint-disable effecttsgo/node-builtin-import -- Uses node:crypto/fs and streaming fetch for progress-tracked hot-bundle downloads.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Electron from "electron";

import { FORK_RELEASE_REPOSITORY } from "@t3tools/shared/cliRelease";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  HOT_BUNDLE_SCHEMA_VERSION,
  pruneOldHotBundles,
  resolveHotBundleVersionDir,
  writeActiveHotBundleRecord,
} from "./hotBundleRuntime.ts";
import { extractTarGzBuffer } from "../../../../scripts/lib/hot-bundle-tar.ts";

declare const __T3CODE_SHELL_ABI_HASH__: string | undefined;

const HOT_BUNDLE_MANIFEST_ASSET = "t3-hot-bundle.json";
const MANIFEST_FETCH_TIMEOUT_MS = 15_000;
const ARCHIVE_FETCH_TIMEOUT_MS = 300_000;

export const HotBundleManifestSchema = Schema.Struct({
  schemaVersion: Schema.Literal(HOT_BUNDLE_SCHEMA_VERSION),
  version: Schema.String,
  shellAbiHash: Schema.String,
  assetName: Schema.String,
  sha256: Schema.String,
  size: Schema.Number,
  publishedAt: Schema.optional(Schema.String),
  notes: Schema.optional(Schema.String),
});
export type HotBundleManifest = typeof HotBundleManifestSchema.Type;

const decodeHotBundleManifest = Schema.decodeUnknownEffect(
  Schema.fromJsonString(HotBundleManifestSchema),
);

export interface StagedHotBundle {
  readonly version: string;
  readonly shellAbiHash: string;
  readonly bundleDir: string;
  readonly mainEntryPath: string;
}

export class HotBundleError extends Schema.TaggedError<HotBundleError>()("HotBundleError", {
  operation: Schema.Literals(["fetch-manifest", "download", "verify", "stage", "activate"]),
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

export class HotBundleFeed extends Context.Service<
  HotBundleFeed,
  {
    readonly currentShellAbiHash: string;
    readonly fetchLatestManifest: Effect.Effect<Option.Option<HotBundleManifest>, HotBundleError>;
    readonly downloadArchive: (
      manifest: HotBundleManifest,
      onProgress: (percent: number) => void,
    ) => Effect.Effect<Uint8Array, HotBundleError>;
  }
>()("@t3tools/desktop/updates/hotBundleUpdater/HotBundleFeed") {}

function resolveCurrentShellAbiHash(env: NodeJS.ProcessEnv = process.env): string {
  const fromEnv = env.T3CODE_SHELL_ABI_HASH?.trim();
  if (fromEnv && fromEnv.length > 0) return fromEnv;
  return typeof __T3CODE_SHELL_ABI_HASH__ === "string" ? __T3CODE_SHELL_ABI_HASH__ : "";
}

function buildForkReleaseAssetUrl(
  assetName: string,
  versionTag?: string,
  repository: { readonly owner: string; readonly repo: string } = FORK_RELEASE_REPOSITORY,
): string {
  const encodedAsset = encodeURIComponent(assetName);
  if (versionTag) {
    return `https://github.com/${repository.owner}/${repository.repo}/releases/download/${encodeURIComponent(versionTag)}/${encodedAsset}`;
  }
  return `https://github.com/${repository.owner}/${repository.repo}/releases/latest/download/${encodedAsset}`;
}

function fetchHotBundle(url: string, init: RequestInit): Promise<Response> {
  if (typeof Electron.net?.fetch === "function" && Electron.app?.isReady?.()) {
    return Electron.net.fetch(url, init);
  }
  // oxlint-disable-next-line effecttsgo/global-fetch -- Fallback outside ready Electron runtime (tests/CLI).
  return globalThis.fetch(url, init);
}

function sha256Hex(bytes: Uint8Array): string {
  return NodeCrypto.createHash("sha256").update(bytes).digest("hex");
}

/** Проверяет SHA-256, распаковывает hot-бандл во временную папку и атомарно публикует в `versions/<version>`. */
export function stageHotBundleArchive(input: {
  readonly t3Home: string;
  readonly manifest: HotBundleManifest;
  readonly archiveBytes: Uint8Array;
}): Effect.Effect<StagedHotBundle, HotBundleError> {
  return Effect.try({
    try: () => {
      const actualHash = sha256Hex(input.archiveBytes);
      if (actualHash !== input.manifest.sha256.trim().toLowerCase()) {
        throw new Error(
          `Hot bundle checksum mismatch for ${input.manifest.version}: expected ${input.manifest.sha256}, got ${actualHash}.`,
        );
      }

      const targetDir = resolveHotBundleVersionDir(input.t3Home, input.manifest.version);
      const stagingDir = `${targetDir}.staging-${process.pid}-${NodeCrypto.randomUUID().slice(0, 8)}`;
      try {
        extractTarGzBuffer(input.archiveBytes, stagingDir);
        const mainEntryPath = NodePath.join(
          stagingDir,
          "apps",
          "desktop",
          "dist-electron",
          "main.cjs",
        );
        const serverEntryPath = NodePath.join(stagingDir, "apps", "server", "dist", "bin.mjs");
        if (!NodeFS.existsSync(mainEntryPath) || !NodeFS.existsSync(serverEntryPath)) {
          throw new Error(
            `Hot bundle ${input.manifest.version} is missing desktop main.cjs or server bin.mjs.`,
          );
        }
        NodeFS.rmSync(targetDir, { recursive: true, force: true });
        NodeFS.renameSync(stagingDir, targetDir);
      } catch (error) {
        try {
          NodeFS.rmSync(stagingDir, { recursive: true, force: true });
        } catch {}
        throw error;
      }

      return {
        version: input.manifest.version,
        shellAbiHash: input.manifest.shellAbiHash,
        bundleDir: targetDir,
        mainEntryPath: NodePath.join(targetDir, "apps", "desktop", "dist-electron", "main.cjs"),
      } satisfies StagedHotBundle;
    },
    catch: (cause) =>
      new HotBundleError({
        operation: "stage",
        detail:
          cause instanceof Error
            ? cause.message
            : `Failed to stage hot bundle ${input.manifest.version}.`,
        cause,
      }),
  });
}

export function activateHotBundle(input: {
  readonly t3Home: string;
  readonly staged: StagedHotBundle;
  readonly currentRunningVersion: string;
  /** Хэш ABI запущенной оболочки, чтобы её `boot.cjs` принял OTA-бандл без пересборки установщика. */
  readonly activeShellAbiHash?: string;
}): Effect.Effect<void, HotBundleError> {
  return Effect.try({
    try: () => {
      const activeShellAbiHash = input.activeShellAbiHash?.trim() || input.staged.shellAbiHash;
      writeActiveHotBundleRecord(input.t3Home, {
        schemaVersion: HOT_BUNDLE_SCHEMA_VERSION,
        version: input.staged.version,
        shellAbiHash: activeShellAbiHash,
        bundleDir: input.staged.bundleDir,
      });
      pruneOldHotBundles(
        input.t3Home,
        new Set([input.staged.version, input.currentRunningVersion]),
      );
    },
    catch: (cause) =>
      new HotBundleError({
        operation: "activate",
        detail:
          cause instanceof Error
            ? cause.message
            : `Failed to activate hot bundle ${input.staged.version}.`,
        cause,
      }),
  });
}

export const layerLive = Layer.sync(HotBundleFeed, () => {
  const currentShellAbiHash = resolveCurrentShellAbiHash();
  return HotBundleFeed.of({
    currentShellAbiHash,
    fetchLatestManifest: Effect.tryPromise({
      try: async () => {
        const response = await fetchHotBundle(buildForkReleaseAssetUrl(HOT_BUNDLE_MANIFEST_ASSET), {
          cache: "no-store",
          signal: AbortSignal.timeout(MANIFEST_FETCH_TIMEOUT_MS),
        });
        if (response.status === 404) {
          return null;
        }
        if (!response.ok) {
          throw new Error(`HTTP ${response.status} fetching ${HOT_BUNDLE_MANIFEST_ASSET}`);
        }
        return await response.text();
      },
      catch: (cause) =>
        new HotBundleError({
          operation: "fetch-manifest",
          detail:
            cause instanceof Error ? cause.message : "Failed to fetch fork hot-bundle manifest.",
          cause,
        }),
    }).pipe(
      Effect.flatMap((text) =>
        text === null
          ? Effect.succeed(Option.none<HotBundleManifest>())
          : decodeHotBundleManifest(text).pipe(
              Effect.asSome,
              Effect.mapError(
                (cause) =>
                  new HotBundleError({
                    operation: "fetch-manifest",
                    detail: "Invalid fork hot-bundle manifest.",
                    cause,
                  }),
              ),
            ),
      ),
    ),
    downloadArchive: Effect.fn("HotBundleFeed.downloadArchive")(function* (manifest, onProgress) {
      return yield* Effect.tryPromise({
        try: async () => {
          const url = buildForkReleaseAssetUrl(manifest.assetName, `v${manifest.version}`);
          const response = await fetchHotBundle(url, {
            cache: "no-store",
            signal: AbortSignal.timeout(ARCHIVE_FETCH_TIMEOUT_MS),
          });
          if (!response.ok) {
            throw new Error(`HTTP ${response.status} downloading ${manifest.assetName}`);
          }
          const contentLength = Number(response.headers.get("content-length") ?? 0);
          const totalBytes = contentLength > 0 ? contentLength : manifest.size;
          if (!response.body) {
            const bytes = new Uint8Array(await response.arrayBuffer());
            onProgress(100);
            return bytes;
          }
          const reader = response.body.getReader();
          const chunks: Uint8Array[] = [];
          let received = 0;
          let lastPercent = -1;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              received += value.byteLength;
              if (totalBytes > 0) {
                const percent = Math.min(99, Math.floor((received / totalBytes) * 100));
                if (percent !== lastPercent) {
                  lastPercent = percent;
                  onProgress(percent);
                }
              }
            }
          }
          onProgress(100);
          const merged = new Uint8Array(received);
          let offset = 0;
          for (const chunk of chunks) {
            merged.set(chunk, offset);
            offset += chunk.byteLength;
          }
          return merged;
        },
        catch: (cause) =>
          new HotBundleError({
            operation: "download",
            detail:
              cause instanceof Error
                ? cause.message
                : `Failed to download hot bundle ${manifest.assetName}.`,
            cause,
          }),
      });
    }),
  });
});
