// oxlint-disable effecttsgo/node-builtin-import -- Tests verify synchronous Node boot/tar/staging filesystem paths directly.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as ElectronApp from "../electron/ElectronApp.ts";
import * as DesktopUpdates from "./DesktopUpdates.ts";
import {
  HOT_BUNDLE_ENV,
  markHotBundleBootSucceeded,
  resolveActiveHotBundleForBoot,
  resolveActiveRecordPath,
  resolveHotBundleVersionDir,
  writeActiveHotBundleRecord,
} from "./hotBundleRuntime.ts";
import { HOT_BUNDLE_COMPAT_SHELL_ABI_HASH } from "../../../../scripts/lib/hot-bundle-abi.ts";
import { createTarGzBuffer, extractTarGzBuffer } from "../../../../scripts/lib/hot-bundle-tar.ts";
import { packHotBundle } from "../../../../scripts/pack-hot-bundle.ts";
import { HotBundleError, HotBundleFeed, type HotBundleManifest } from "./hotBundleUpdater.ts";
import { makeHarness } from "./updatesTestHarness.ts";

function makeTempDir(prefix: string): string {
  return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
}

function makeSampleBundleArchive(version: string): {
  readonly bytes: Buffer;
  readonly sha256: string;
} {
  const bytes = createTarGzBuffer([
    {
      path: "apps/desktop/dist-electron/main.cjs",
      contents: Buffer.from(`// main ${version}\n`, "utf8"),
    },
    {
      path: "apps/desktop/dist-electron/compileCache.cjs",
      contents: Buffer.from("// compile cache\n", "utf8"),
    },
    {
      path: "apps/server/dist/bin.mjs",
      contents: Buffer.from(`// server ${version}\n`, "utf8"),
    },
    {
      path: "apps/server/dist/client/index.html",
      contents: Buffer.from("<!doctype html>\n", "utf8"),
    },
  ]);
  const sha256 = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
  return { bytes, sha256 };
}

describe("hotBundleTar", () => {
  it("packs and extracts regular, nested, and long (>255 chars) paths", () => {
    const dir = makeTempDir("t3-hot-tar-");
    try {
      const longSegment = "a".repeat(90);
      const longPath = `apps/server/dist/${longSegment}/${longSegment}/${longSegment}/chunk.js`;
      const archive = createTarGzBuffer([
        { path: "apps/server/dist/bin.mjs", contents: Buffer.from("export const ok = true;\n") },
        { path: longPath, contents: Buffer.from("console.log('long');\n") },
      ]);
      const count = extractTarGzBuffer(archive, dir);
      assert.equal(count, 2);
      assert.equal(
        NodeFS.readFileSync(NodePath.join(dir, "apps/server/dist/bin.mjs"), "utf8"),
        "export const ok = true;\n",
      );
      assert.equal(
        NodeFS.readFileSync(NodePath.join(dir, longPath), "utf8"),
        "console.log('long');\n",
      );
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects path traversal entries", () => {
    assert.throws(() =>
      createTarGzBuffer([{ path: "../escape.txt", contents: Buffer.from("bad") }]),
    );
  });
});

describe("hotBundleRuntime boot resolution", () => {
  it("resolves a matching newer bundle, guards crash loops, and clears attempt on success", () => {
    const t3Home = makeTempDir("t3-hot-boot-");
    try {
      const versionDir = resolveHotBundleVersionDir(t3Home, "0.1.10009");
      const { bytes } = makeSampleBundleArchive("0.1.10009");
      extractTarGzBuffer(bytes, versionDir);

      writeActiveHotBundleRecord(t3Home, {
        schemaVersion: 1,
        version: "0.1.10009",
        shellAbiHash: "abcd1234abcd1234",
        bundleDir: versionDir,
      });

      const first = resolveActiveHotBundleForBoot({
        t3Home,
        shellVersion: "0.1.10008",
        shellAbiHash: "abcd1234abcd1234",
      });
      assert.isNotNull(first);
      assert.equal(first!.version, "0.1.10009");

      // Успешный старт сбрасывает счётчик попыток.
      markHotBundleBootSucceeded({ [HOT_BUNDLE_ENV.bootAttemptPath]: first!.bootAttemptPath });

      // Два подряд незавершённых запуска приводят к автоматическому откату на встроенную оболочку.
      const crash1 = resolveActiveHotBundleForBoot({
        t3Home,
        shellVersion: "0.1.10008",
        shellAbiHash: "abcd1234abcd1234",
      });
      const crash2 = resolveActiveHotBundleForBoot({
        t3Home,
        shellVersion: "0.1.10008",
        shellAbiHash: "abcd1234abcd1234",
      });
      const rolledBack = resolveActiveHotBundleForBoot({
        t3Home,
        shellVersion: "0.1.10008",
        shellAbiHash: "abcd1234abcd1234",
      });
      assert.isNotNull(crash1);
      assert.isNotNull(crash2);
      assert.isNull(rolledBack);
      assert.isFalse(NodeFS.existsSync(resolveActiveRecordPath(t3Home)));
    } finally {
      NodeFS.rmSync(t3Home, { recursive: true, force: true });
    }
  });

  it("ignores and clears hot bundle when shell version is newer or ABI differs", () => {
    const t3Home = makeTempDir("t3-hot-abi-");
    try {
      const versionDir = resolveHotBundleVersionDir(t3Home, "0.1.10009");
      const { bytes } = makeSampleBundleArchive("0.1.10009");
      extractTarGzBuffer(bytes, versionDir);

      writeActiveHotBundleRecord(t3Home, {
        schemaVersion: 1,
        version: "0.1.10009",
        shellAbiHash: "old-abi",
        bundleDir: versionDir,
      });
      assert.isNull(
        resolveActiveHotBundleForBoot({
          t3Home,
          shellVersion: "0.1.10008",
          shellAbiHash: "new-abi",
        }),
      );
      assert.isFalse(NodeFS.existsSync(resolveActiveRecordPath(t3Home)));

      writeActiveHotBundleRecord(t3Home, {
        schemaVersion: 1,
        version: "0.1.10009",
        shellAbiHash: "same-abi",
        bundleDir: versionDir,
      });
      assert.isNull(
        resolveActiveHotBundleForBoot({
          t3Home,
          shellVersion: "0.1.10009",
          shellAbiHash: "same-abi",
        }),
      );
      assert.isFalse(NodeFS.existsSync(resolveActiveRecordPath(t3Home)));
    } finally {
      NodeFS.rmSync(t3Home, { recursive: true, force: true });
    }
  });
});

describe("DesktopUpdates hot-bundle OTA", () => {
  it.effect(
    "checks, downloads, stages, activates, and relaunches without invoking electron-updater",
    () => {
      const t3Home = makeTempDir("t3-hot-ota-e2e-");
      const { bytes, sha256 } = makeSampleBundleArchive("0.1.10009");
      const manifest: HotBundleManifest = {
        schemaVersion: 1,
        version: "0.1.10009",
        shellAbiHash: "abi-match-1",
        assetName: "t3-hot-bundle-0.1.10009.tar.gz",
        sha256,
        size: bytes.byteLength,
        notes: "- Hot bundle update",
      };
      const relaunches: number[] = [];
      const exits: number[] = [];
      const harness = makeHarness({
        appVersion: "0.1.10008",
        appUpdateYml: "provider: github\nowner: EvilBorsch\nrepo: t3code\n",
        env: { T3CODE_HOME: t3Home },
      });
      const hotBundleLayer = Layer.succeed(HotBundleFeed, {
        currentShellAbiHash: "abi-match-1",
        fetchLatestManifest: Effect.succeedSome(manifest),
        downloadArchive: (_manifest, onProgress) =>
          Effect.sync(() => {
            onProgress(50);
            onProgress(100);
            return bytes;
          }),
      });
      const mockElectronApp = Layer.succeed(
        ElectronApp.ElectronApp,
        ElectronApp.ElectronApp.of({
          relaunch: () =>
            Effect.sync(() => {
              relaunches.push(1);
            }),
          exit: (code: number) =>
            Effect.sync(() => {
              exits.push(code);
            }),
        } as unknown as ElectronApp.ElectronApp["Service"]),
      );

      return Effect.scoped(
        Effect.gen(function* () {
          const updates = yield* DesktopUpdates.DesktopUpdates;
          yield* updates.configure;

          const checked = yield* updates.check("manual");
          assert.isTrue(checked.checked);
          assert.equal(checked.state.status, "available");
          assert.equal(checked.state.availableVersion, "0.1.10009");
          assert.equal(harness.checkCount(), 0);

          const downloaded = yield* updates.download;
          assert.isTrue(downloaded.completed);
          assert.equal(downloaded.state.status, "downloaded");
          assert.equal(downloaded.state.downloadedVersion, "0.1.10009");
          assert.equal(harness.downloadCount(), 0);

          const installed = yield* updates.install;
          assert.isTrue(installed.completed);
          assert.equal(harness.quitAndInstalls(), 0);
          assert.deepEqual(relaunches, [1]);
          assert.deepEqual(exits, [0]);

          const resolved = resolveActiveHotBundleForBoot({
            t3Home,
            shellVersion: "0.1.10008",
            shellAbiHash: "abi-match-1",
          });
          assert.isNotNull(resolved);
          assert.equal(resolved!.version, "0.1.10009");
          assert.isTrue(NodeFS.existsSync(resolved!.mainEntryPath));
        }),
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            NodeFS.rmSync(t3Home, { recursive: true, force: true });
          }),
        ),
        Effect.provide(
          Layer.mergeAll(
            TestClock.layer(),
            harness.layer.pipe(Layer.provide(hotBundleLayer), Layer.provide(mockElectronApp)),
          ),
        ),
      );
    },
  );

  it.effect(
    "still delivers fork hot-bundle OTA when manifest ABI hash differs and activates it for the running shell",
    () => {
      const t3Home = makeTempDir("t3-hot-ota-abi-drift-");
      const { bytes, sha256 } = makeSampleBundleArchive("0.1.10010");
      const relaunches: number[] = [];
      const exits: number[] = [];
      const manifest: HotBundleManifest = {
        schemaVersion: 1,
        version: "0.1.10010",
        shellAbiHash: "new-electron-abi",
        assetName: "t3-hot-bundle-0.1.10010.tar.gz",
        sha256,
        size: bytes.byteLength,
      };
      const harness = makeHarness({
        appVersion: "0.1.10008",
        appUpdateYml: "provider: github\nowner: EvilBorsch\nrepo: t3code\n",
        env: { T3CODE_HOME: t3Home },
      });
      const hotBundleLayer = Layer.succeed(HotBundleFeed, {
        currentShellAbiHash: "old-electron-abi",
        fetchLatestManifest: Effect.succeedSome(manifest),
        downloadArchive: () => Effect.succeed(bytes),
      });
      const stubElectronApp = Layer.succeed(
        ElectronApp.ElectronApp,
        ElectronApp.ElectronApp.of({
          relaunch: () =>
            Effect.sync(() => {
              relaunches.push(1);
            }),
          exit: (code: number) =>
            Effect.sync(() => {
              exits.push(code);
            }),
        } as unknown as ElectronApp.ElectronApp["Service"]),
      );

      return Effect.scoped(
        Effect.gen(function* () {
          const updates = yield* DesktopUpdates.DesktopUpdates;
          yield* updates.configure;

          const checked = yield* updates.check("manual");
          assert.isTrue(checked.checked);
          assert.equal(checked.state.status, "available");
          assert.equal(checked.state.availableVersion, "0.1.10010");
          assert.equal(harness.checkCount(), 0);

          const downloaded = yield* updates.download;
          assert.isTrue(downloaded.completed);
          const installed = yield* updates.install;
          assert.isTrue(installed.completed);
          assert.deepEqual(relaunches, [1]);
          assert.deepEqual(exits, [0]);

          const resolved = resolveActiveHotBundleForBoot({
            t3Home,
            shellVersion: "0.1.10008",
            shellAbiHash: "old-electron-abi",
          });
          assert.isNotNull(resolved);
          assert.equal(resolved!.version, "0.1.10010");
        }),
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            NodeFS.rmSync(t3Home, { recursive: true, force: true });
          }),
        ),
        Effect.provide(
          Layer.mergeAll(
            TestClock.layer(),
            harness.layer.pipe(Layer.provide(hotBundleLayer), Layer.provide(stubElectronApp)),
          ),
        ),
      );
    },
  );

  it.effect("rejects a corrupted hot bundle archive on checksum mismatch", () => {
    const t3Home = makeTempDir("t3-hot-ota-badsha-");
    const { bytes } = makeSampleBundleArchive("0.1.10009");
    const manifest: HotBundleManifest = {
      schemaVersion: 1,
      version: "0.1.10009",
      shellAbiHash: "abi-match-1",
      assetName: "t3-hot-bundle-0.1.10009.tar.gz",
      sha256: "f".repeat(64),
      size: bytes.byteLength,
    };
    const harness = makeHarness({
      appVersion: "0.1.10008",
      appUpdateYml: "provider: github\nowner: EvilBorsch\nrepo: t3code\n",
      env: { T3CODE_HOME: t3Home },
    });
    const hotBundleLayer = Layer.succeed(HotBundleFeed, {
      currentShellAbiHash: "abi-match-1",
      fetchLatestManifest: Effect.succeedSome(manifest),
      downloadArchive: () => Effect.succeed(bytes),
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        yield* updates.check("manual");
        const downloaded = yield* updates.download;
        assert.isFalse(downloaded.completed);
        assert.equal(downloaded.state.errorContext, "download");
        assert.isTrue(downloaded.state.canRetry);
        assert.include(downloaded.state.message ?? "", "checksum mismatch");
      }),
    ).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          NodeFS.rmSync(t3Home, { recursive: true, force: true });
        }),
      ),
      Effect.provide(
        Layer.mergeAll(TestClock.layer(), harness.layer.pipe(Layer.provide(hotBundleLayer))),
      ),
    );
  });

  it("packs hot bundles with HOT_BUNDLE_COMPAT_SHELL_ABI_HASH so pre-0.1.10018 shells accept OTA", () => {
    const repoRoot = makeTempDir("t3-hot-pack-repo-");
    const outputDir = makeTempDir("t3-hot-pack-out-");
    try {
      NodeFS.mkdirSync(NodePath.join(repoRoot, "apps", "server", "dist"), { recursive: true });
      NodeFS.mkdirSync(NodePath.join(repoRoot, "apps", "desktop", "dist-electron"), {
        recursive: true,
      });
      NodeFS.writeFileSync(
        NodePath.join(repoRoot, "apps", "server", "dist", "bin.mjs"),
        "// srv\n",
      );
      NodeFS.writeFileSync(
        NodePath.join(repoRoot, "apps", "desktop", "dist-electron", "main.cjs"),
        "// main\n",
      );

      const packed = packHotBundle({
        repoRoot,
        version: "0.1.10020",
        outputDir,
        notes: "compat test",
      });
      assert.equal(packed.shellAbiHash, HOT_BUNDLE_COMPAT_SHELL_ABI_HASH);
      assert.equal(packed.shellAbiHash, "417655e4d9c16b2f");
      const manifest = JSON.parse(NodeFS.readFileSync(packed.manifestPath, "utf8")) as {
        shellAbiHash: string;
        version: string;
      };
      assert.equal(manifest.shellAbiHash, "417655e4d9c16b2f");
      assert.equal(manifest.version, "0.1.10020");
    } finally {
      NodeFS.rmSync(repoRoot, { recursive: true, force: true });
      NodeFS.rmSync(outputDir, { recursive: true, force: true });
    }
  });

  it.effect(
    "enables fork hot-bundle OTA on unpacked Linux builds without APPIMAGE, .deb, or app-update.yml",
    () => {
      const t3Home = makeTempDir("t3-hot-ota-linux-");
      const { bytes, sha256 } = makeSampleBundleArchive("0.1.10020");
      const manifest: HotBundleManifest = {
        schemaVersion: 1,
        version: "0.1.10020",
        shellAbiHash: HOT_BUNDLE_COMPAT_SHELL_ABI_HASH,
        assetName: "t3-hot-bundle-0.1.10020.tar.gz",
        sha256,
        size: bytes.byteLength,
      };
      const harness = makeHarness({
        platform: "linux",
        appVersion: "0.1.10016",
        env: {
          T3CODE_HOME: t3Home,
          T3CODE_DESKTOP_MOCK_UPDATES: "false",
        },
      });
      const hotBundleLayer = Layer.succeed(HotBundleFeed, {
        currentShellAbiHash: HOT_BUNDLE_COMPAT_SHELL_ABI_HASH,
        fetchLatestManifest: Effect.succeedSome(manifest),
        downloadArchive: () => Effect.succeed(bytes),
      });

      return Effect.scoped(
        Effect.gen(function* () {
          const updates = yield* DesktopUpdates.DesktopUpdates;
          yield* updates.configure;

          const initial = yield* updates.getState;
          assert.isTrue(initial.enabled);
          assert.equal(initial.source, "fork");
          assert.equal(initial.status, "idle");

          const checked = yield* updates.check("manual");
          assert.isTrue(checked.checked);
          assert.equal(checked.state.status, "available");
          assert.equal(checked.state.availableVersion, "0.1.10020");
          assert.equal(harness.checkCount(), 0);

          const downloaded = yield* updates.download;
          assert.isTrue(downloaded.completed);
          assert.equal(downloaded.state.status, "downloaded");
          assert.equal(harness.downloadCount(), 0);
        }),
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            NodeFS.rmSync(t3Home, { recursive: true, force: true });
          }),
        ),
        Effect.provide(
          Layer.mergeAll(TestClock.layer(), harness.layer.pipe(Layer.provide(hotBundleLayer))),
        ),
      );
    },
  );

  it.effect(
    "preserves the hot-bundle offer on transient re-check errors and never falls through to electron-updater",
    () => {
      const t3Home = makeTempDir("t3-hot-ota-transient-");
      const { bytes, sha256 } = makeSampleBundleArchive("0.1.10020");
      const manifest: HotBundleManifest = {
        schemaVersion: 1,
        version: "0.1.10020",
        shellAbiHash: HOT_BUNDLE_COMPAT_SHELL_ABI_HASH,
        assetName: "t3-hot-bundle-0.1.10020.tar.gz",
        sha256,
        size: bytes.byteLength,
      };
      let fetchCalls = 0;
      const harness = makeHarness({
        appVersion: "0.1.10017",
        appUpdateYml: "provider: github\nowner: EvilBorsch\nrepo: t3code\n",
        env: { T3CODE_HOME: t3Home },
      });
      const hotBundleLayer = Layer.succeed(HotBundleFeed, {
        currentShellAbiHash: HOT_BUNDLE_COMPAT_SHELL_ABI_HASH,
        fetchLatestManifest: Effect.suspend(() => {
          fetchCalls += 1;
          return fetchCalls === 1
            ? Effect.succeedSome(manifest)
            : Effect.fail(
                new HotBundleError({
                  operation: "fetch-manifest",
                  detail: "HTTP 502 fetching t3-hot-bundle.json",
                }),
              );
        }),
        downloadArchive: () => Effect.succeed(bytes),
      });

      return Effect.scoped(
        Effect.gen(function* () {
          const updates = yield* DesktopUpdates.DesktopUpdates;
          yield* updates.configure;

          const checked = yield* updates.check("manual");
          assert.isTrue(checked.checked);
          assert.equal(checked.state.status, "available");
          assert.equal(harness.checkCount(), 0);

          // Explicit download triggers a re-check; transient manifest failure must NOT wipe the offer
          // or fall through to electronUpdater.downloadUpdate ("Please check update first").
          const downloaded = yield* updates.download;
          assert.isTrue(downloaded.completed);
          assert.equal(downloaded.state.status, "downloaded");
          assert.equal(downloaded.state.downloadedVersion, "0.1.10020");
          assert.equal(harness.checkCount(), 0);
          assert.equal(harness.downloadCount(), 0);
        }),
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            NodeFS.rmSync(t3Home, { recursive: true, force: true });
          }),
        ),
        Effect.provide(
          Layer.mergeAll(TestClock.layer(), harness.layer.pipe(Layer.provide(hotBundleLayer))),
        ),
      );
    },
  );
});
