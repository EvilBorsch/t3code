#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- Standalone Node CLI publisher script without Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import { FORK_RELEASE_REPOSITORY } from "@t3tools/shared/cliRelease";
import { releasePackageFiles } from "./lib/tagged-source-version.ts";
import { packHotBundle } from "./pack-hot-bundle.ts";

const REPO_ROOT = NodePath.resolve(NodeURL.fileURLToPath(new URL("..", import.meta.url)));
const FORK_REPO = `${FORK_RELEASE_REPOSITORY.owner}/${FORK_RELEASE_REPOSITORY.repo}`;

function runCapture(command: string, args: ReadonlyArray<string>, cwd = REPO_ROOT): string {
  return NodeChildProcess.execFileSync(command, [...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function runInherited(
  command: string,
  args: ReadonlyArray<string>,
  options: {
    readonly cwd?: string;
    readonly env?: NodeJS.ProcessEnv;
    readonly shell?: boolean;
  } = {},
): void {
  const result = NodeChildProcess.spawnSync(command, [...args], {
    cwd: options.cwd ?? REPO_ROOT,
    env: options.env ?? process.env,
    shell: options.shell ?? false,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Command failed (${result.status}): ${command} ${args.join(" ")}`);
  }
}

function resolveNextForkVersion(): string {
  let maxPatch = 10_000;
  try {
    const raw = runCapture("gh", [
      "release",
      "list",
      "--repo",
      FORK_REPO,
      "--limit",
      "20",
      "--json",
      "tagName",
    ]);
    const releases = JSON.parse(raw) as ReadonlyArray<{ readonly tagName?: string }>;
    for (const release of releases) {
      const match = /^v0\.1\.(\d+)$/.exec(release.tagName ?? "");
      if (match) {
        const patch = Number.parseInt(match[1]!, 10);
        if (Number.isFinite(patch) && patch > maxPatch) {
          maxPatch = patch;
        }
      }
    }
  } catch (error) {
    throw new Error(
      `Could not determine latest fork release version from ${FORK_REPO}. Pass --version explicitly.`,
      { cause: error },
    );
  }
  return `0.1.${maxPatch + 1}`;
}

function resolveVpCommand(): { readonly command: string; readonly shell: boolean } {
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone CLI publisher script without Effect runtime.
  const isWindows = NodeOS.platform() === "win32";
  const localBin = NodePath.join(REPO_ROOT, "node_modules", ".bin", isWindows ? "vp.cmd" : "vp");
  if (NodeFS.existsSync(localBin)) {
    return { command: localBin, shell: isWindows };
  }
  return { command: "vp", shell: isWindows };
}

async function main(): Promise<void> {
  const { values } = NodeUtil.parseArgs({
    options: {
      version: { type: "string" },
      notes: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      "skip-build": { type: "boolean", default: false },
      "skip-checks": { type: "boolean", default: false },
    },
  });

  if (!values["skip-checks"]) {
    runInherited(process.execPath, [NodePath.join(REPO_ROOT, "scripts", "fork-check.ts")]);
  }

  const headSha = runCapture("git", ["rev-parse", "HEAD"]);
  const shortSha = headSha.slice(0, 10);
  const version = values.version?.trim() || resolveNextForkVersion();
  const notes = values.notes?.trim() || `Hot-bundle OTA from main at ${shortSha}.`;
  const tag = `v${version}`;

  const backups = new Map<string, string>();
  for (const relativePath of releasePackageFiles) {
    const absolutePath = NodePath.join(REPO_ROOT, relativePath);
    backups.set(absolutePath, NodeFS.readFileSync(absolutePath, "utf8"));
  }

  const outputDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), `t3-hot-bundle-${version}-`));
  try {
    if (!values["skip-build"]) {
      runInherited(process.execPath, [
        NodePath.join(REPO_ROOT, "scripts", "update-release-package-versions.ts"),
        version,
      ]);
      const vp = resolveVpCommand();
      console.log(`Building versioned JS bundle (${version})...`);
      runInherited(vp.command, ["run", "build:desktop:bundle"], {
        shell: vp.shell,
        env: { ...process.env, APP_VERSION: version },
      });
    }

    const packed = packHotBundle({
      repoRoot: REPO_ROOT,
      version,
      outputDir,
      notes,
    });
    console.log(
      `Packed ${packed.assetName} (${(packed.size / (1024 * 1024)).toFixed(2)} MB, ABI ${packed.shellAbiHash}, sha256 ${packed.sha256.slice(0, 12)}...)`,
    );

    if (values["dry-run"]) {
      console.log(`Dry run complete. Assets left at: ${outputDir}`);
      return;
    }

    console.log(`Publishing GitHub release ${tag} to ${FORK_REPO} (no CI runners)...`);
    runInherited("gh", [
      "release",
      "create",
      tag,
      "--repo",
      FORK_REPO,
      "--target",
      headSha,
      "--title",
      `EvilBorsch T3 Code ${version}`,
      "--notes",
      notes,
      "--latest",
      packed.archivePath,
      packed.manifestPath,
    ]);
    console.log(`Published ${tag} -> https://github.com/${FORK_REPO}/releases/tag/${tag}`);
  } finally {
    for (const [absolutePath, originalContents] of backups) {
      NodeFS.writeFileSync(absolutePath, originalContents, "utf8");
    }
    if (!values["dry-run"]) {
      NodeFS.rmSync(outputDir, { recursive: true, force: true });
    }
  }
}

await main();
