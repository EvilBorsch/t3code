// oxlint-disable effecttsgo/node-builtin-import -- detached Electron launch needs Node child_process/fs/path.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  serializeDesktopOpenArgs,
  writePendingDesktopOpenWorkspace,
} from "@t3tools/shared/desktopOpenArgs";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { CLI_RELEASES_PAGE_URL } from "@t3tools/shared/cliRelease";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export class DesktopAppNotFoundError extends Schema.TaggedError<DesktopAppNotFoundError>()(
  "DesktopAppNotFoundError",
  {
    searchedPaths: Schema.Array(Schema.String),
  },
) {
  override get message(): string {
    return [
      "T3 Code desktop app was not found.",
      `Install it from ${CLI_RELEASES_PAGE_URL} or set T3CODE_DESKTOP_BINARY to the app executable.`,
      ...(this.searchedPaths.length > 0
        ? [`Looked in: ${this.searchedPaths.slice(0, 8).join(", ")}`]
        : []),
    ].join(" ");
  }
}

export class DesktopAppLaunchError extends Schema.TaggedError<DesktopAppLaunchError>()(
  "DesktopAppLaunchError",
  {
    binaryPath: Schema.String,
    workspaceRoot: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to launch T3 Code desktop app at '${this.binaryPath}'.`;
  }
}

export type DesktopLaunchCandidate = {
  readonly binaryPath: string;
  readonly label: string;
  readonly appBundlePath?: string;
};

const DESKTOP_APP_NAMES = [
  "T3 Code (Nightly)",
  "T3 Code (Beta)",
  "T3 Code (Alpha)",
  "T3 Code",
] as const;

const isExecutableFile = (filePath: string): boolean => {
  try {
    const stats = NodeFS.statSync(filePath);
    if (!stats.isFile()) return false;
    NodeFS.accessSync(filePath, NodeFS.constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

const macBinaryForAppBundle = (appBundlePath: string, appName: string): string =>
  NodePath.join(appBundlePath, "Contents", "MacOS", appName);

const resolveDesktopStateDir = (env: NodeJS.ProcessEnv, homeDirectory: string): string => {
  const t3Home = env.T3CODE_HOME?.trim() || NodePath.join(homeDirectory, ".t3");
  return NodePath.join(t3Home, "userdata");
};

export function listDesktopBinaryCandidates(input: {
  readonly platform: NodeJS.Platform;
  readonly homeDirectory: string;
  readonly env: NodeJS.ProcessEnv;
}): DesktopLaunchCandidate[] {
  const { homeDirectory, env } = input;
  const candidates: DesktopLaunchCandidate[] = [];
  const seen = new Set<string>();

  const pushCandidate = (binaryPath: string, label: string, appBundlePath?: string) => {
    const normalized = NodePath.resolve(binaryPath);
    if (seen.has(normalized)) return;
    seen.add(normalized);
    candidates.push({
      binaryPath: normalized,
      label,
      ...(appBundlePath !== undefined ? { appBundlePath: NodePath.resolve(appBundlePath) } : {}),
    });
  };

  const envBinary = env.T3CODE_DESKTOP_BINARY?.trim();
  if (envBinary) {
    pushCandidate(envBinary, "T3CODE_DESKTOP_BINARY");
  }

  const envApp = env.T3CODE_DESKTOP_APP?.trim();
  if (envApp && input.platform === "darwin") {
    const appName = NodePath.basename(envApp, ".app");
    pushCandidate(macBinaryForAppBundle(envApp, appName), envApp, envApp);
  }

  if (input.platform === "darwin") {
    const searchRoots = ["/Applications", NodePath.join(homeDirectory, "Applications")];
    for (const root of searchRoots) {
      for (const appName of DESKTOP_APP_NAMES) {
        const appBundlePath = NodePath.join(root, `${appName}.app`);
        pushCandidate(macBinaryForAppBundle(appBundlePath, appName), appName, appBundlePath);
      }
    }
  } else if (input.platform === "win32") {
    const localAppData = env.LOCALAPPDATA?.trim();
    const programFiles = env.ProgramFiles?.trim();
    const winRoots = [
      ...(localAppData ? [NodePath.join(localAppData, "Programs")] : []),
      ...(programFiles ? [programFiles] : []),
    ];
    for (const root of winRoots) {
      pushCandidate(
        NodePath.join(root, "T3Code-EvilBorsch", "T3 Code (EvilBorsch).exe"),
        "T3 Code (EvilBorsch)",
      );
      for (const appName of DESKTOP_APP_NAMES) {
        pushCandidate(NodePath.join(root, appName, "t3code.exe"), appName);
      }
    }
  } else {
    pushCandidate("/usr/bin/t3code", "t3code");
    pushCandidate("/usr/local/bin/t3code", "t3code");
    pushCandidate(NodePath.join(homeDirectory, ".local", "bin", "t3code"), "t3code");
  }

  return candidates;
}

export function resolveDesktopBinaryPath(input: {
  readonly platform: NodeJS.Platform;
  readonly homeDirectory: string;
  readonly env: NodeJS.ProcessEnv;
  readonly isExecutable?: (filePath: string) => boolean;
}): Option.Option<DesktopLaunchCandidate> {
  const isExecutable = input.isExecutable ?? isExecutableFile;
  for (const candidate of listDesktopBinaryCandidates(input)) {
    if (isExecutable(candidate.binaryPath)) {
      return Option.some(candidate);
    }
  }
  return Option.none();
}

/** Looks up the installed desktop app; tests replace it to pin a machine without one. */
export class DesktopAppResolver extends Context.Reference<typeof resolveDesktopBinaryPath>(
  "@t3tools/server/cli/DesktopAppResolver",
  { defaultValue: () => resolveDesktopBinaryPath },
) {}

export const findInstalledDesktopApp = Effect.gen(function* () {
  const resolve = yield* DesktopAppResolver;
  return resolve({
    platform: yield* HostProcess.Platform,
    homeDirectory: yield* HostProcess.HomeDirectory,
    env: yield* HostProcess.Environment,
  });
});

export const launchDesktopApp = Effect.fn("launchDesktopApp")(function* (input: {
  readonly workspaceRoot: string;
  readonly newThread?: boolean;
}) {
  const platform = yield* HostProcess.Platform;
  const homeDirectory = yield* HostProcess.HomeDirectory;
  const env = yield* HostProcess.Environment;
  const resolved = yield* findInstalledDesktopApp;
  if (Option.isNone(resolved)) {
    return yield* new DesktopAppNotFoundError({
      searchedPaths: listDesktopBinaryCandidates({ platform, homeDirectory, env }).map(
        (candidate) => candidate.binaryPath,
      ),
    });
  }

  const args = serializeDesktopOpenArgs({
    workspaceRoot: input.workspaceRoot,
    ...(input.newThread !== undefined ? { newThread: input.newThread } : {}),
  });

  // macOS Launch Services does not deliver CLI argv to an already-running app.
  // Direct Contents/MacOS spawns also crash with "Unable to find helper app" while
  // Nightly is open. Write a pending intent file and `open -a` to activate the
  // installed app so desktop can consume it on activate/startup.
  writePendingDesktopOpenWorkspace({
    stateDir: resolveDesktopStateDir(env, homeDirectory),
    workspaceRoot: input.workspaceRoot,
    ...(input.newThread !== undefined ? { newThread: input.newThread } : {}),
  });

  const { appBundlePath, binaryPath } = resolved.value;
  yield* Effect.try({
    try: () => {
      const child =
        platform === "darwin" && appBundlePath
          ? NodeChildProcess.spawn("open", ["-a", appBundlePath, "--args", ...args], {
              detached: true,
              stdio: "ignore",
            })
          : NodeChildProcess.spawn(binaryPath, args, { detached: true, stdio: "ignore" });
      child.unref();
    },
    catch: (cause) =>
      new DesktopAppLaunchError({
        binaryPath,
        workspaceRoot: input.workspaceRoot,
        cause,
      }),
  });

  return {
    binaryPath,
    label: resolved.value.label,
    workspaceRoot: input.workspaceRoot,
  } as const;
});
