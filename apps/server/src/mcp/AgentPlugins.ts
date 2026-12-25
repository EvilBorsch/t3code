/**
 * Lists and toggles plugins installed in CLI harnesses (Antigravity, Claude Code, Codex, OpenCode)
 * without duplicating plugins across CLI homes and T3 Code profiles.
 */
import {
  type AgentPlugin,
  type AgentPlugins as AgentPluginsResult,
  AgentPluginSetEnabledError,
  type AgentPluginSetEnabledInput,
} from "@t3tools/contracts/agentTools";
import {
  ProviderDriverKind,
  type ProviderInstanceConfig,
  type ProviderInstanceConfigMap,
  ProviderInstanceId,
} from "@t3tools/contracts/providerInstance";
import { ClaudeSettings, CodexSettings } from "@t3tools/contracts/settings";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { parse as parseJsonc } from "jsonc-parser";
import { parse as parseToml } from "smol-toml";

import { ServerConfig } from "../config.ts";
import {
  ANTIGRAVITY_PLUGIN_MANIFEST_PATHS,
  resolveAntigravityUserHome,
} from "../provider/Drivers/AntigravitySkills.ts";
import { resolveClaudeHomePath } from "../provider/Drivers/ClaudeHome.ts";
import { resolveCodexHomeLayout } from "../provider/Drivers/CodexHomeLayout.ts";
import { deriveProviderInstanceConfigMap } from "../provider/ProviderInstanceRegistryHydration.ts";
import { resolveAntigravityInstanceDirectories } from "../provider/antigravityAuthSupport.ts";
import * as ServerSettingsService from "../serverSettings.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const stringOf = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;

const decodeClaudeSettings = Schema.decodeUnknownOption(ClaudeSettings);
const decodeCodexSettings = Schema.decodeUnknownOption(CodexSettings);

const isSetEnabledError = Schema.is(AgentPluginSetEnabledError);
const encodePrettyJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown, { space: 2 }));

const OpenCodeDisabledStore = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));
const decodeOpenCodeDisabledStore = Schema.decodeUnknownOption(OpenCodeDisabledStore);

const readOptionalFile = (fs: FileSystem.FileSystem, filePath: string) =>
  fs.readFileString(filePath).pipe(Effect.orElseSucceed((): string | undefined => undefined));

const parseJsonObject = (raw: string | undefined): Record<string, unknown> | undefined => {
  if (raw === undefined || raw.trim().length === 0) return undefined;
  try {
    const parsed: unknown = parseJsonc(raw.replace(/^\uFEFF/, ""));
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

const countSkillDirectories = Effect.fn("AgentPlugins.countSkillDirectories")(function* (
  skillsDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entries = yield* fs
    .readDirectory(skillsDir)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  let count = 0;
  for (const entry of entries) {
    const skillMd = path.join(skillsDir, entry, "SKILL.md");
    if (yield* fs.exists(skillMd).pipe(Effect.orElseSucceed(() => false))) {
      count += 1;
    }
  }
  return count;
});

function resolveOpenCodeConfigDir(path: Path.Path, env: NodeJS.ProcessEnv, home: string): string {
  const xdg = env.XDG_CONFIG_HOME?.trim();
  return xdg && xdg.length > 0
    ? path.join(xdg, "opencode")
    : path.join(home, ".config", "opencode");
}

function openCodePluginSpec(entry: unknown): string | undefined {
  if (typeof entry === "string" && entry.trim().length > 0) return entry.trim();
  if (isRecord(entry)) {
    return stringOf(entry.package);
  }
  return undefined;
}

function openCodePluginDisplayName(spec: string): string {
  const atIndex = spec.indexOf("@", spec.startsWith("@") ? 1 : 0);
  if (atIndex > 0) return spec.slice(0, atIndex);
  const slashIndex = spec.lastIndexOf("/");
  if (slashIndex >= 0 && slashIndex + 1 < spec.length) {
    return spec.slice(slashIndex + 1).replace(/\.git$/i, "");
  }
  return spec;
}

/** Updates or appends `[plugins."<pluginId>"]\nenabled = true|false` in Codex config.toml. */
export function setCodexPluginEnabledInToml(
  text: string,
  pluginId: string,
  enabled: boolean,
): string {
  const escapedId = pluginId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const sectionPattern = new RegExp(
    `(^\\[plugins\\."${escapedId}"\\]\\r?\\n)([\\s\\S]*?)(?=\\r?\\n\\[|(?![\\s\\S]))`,
    "m",
  );
  const match = sectionPattern.exec(text);
  const enabledLine = `enabled = ${enabled ? "true" : "false"}`;
  if (match) {
    const header = match[1] ?? "";
    const body = match[2] ?? "";
    const nextBody = /^enabled\s*=/m.test(body)
      ? body.replace(/^enabled\s*=.*$/m, enabledLine)
      : `${enabledLine}\n${body}`;
    return (
      text.slice(0, match.index) + header + nextBody + text.slice(match.index + match[0].length)
    );
  }
  const prefix = text.trim().length === 0 ? "" : text.endsWith("\n") ? `${text}\n` : `${text}\n\n`;
  return `${prefix}[plugins."${pluginId}"]\n${enabledLine}\n`;
}

// ── Antigravity ──────────────────────────────────────────────────────

const listAntigravityPlugins = Effect.fn("AgentPlugins.listAntigravity")(function* (input: {
  readonly userHome: string;
  readonly profileDirectories: ReadonlyArray<string>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const globalConfigDir = path.join(input.userHome, ".gemini", "config");

  const readEnabledMap = Effect.fn("AgentPlugins.readAntigravityEnabledMap")(function* (
    configJsonPath: string,
  ) {
    const raw = yield* readOptionalFile(fs, configJsonPath);
    const obj = parseJsonObject(raw);
    const plugins = obj && isRecord(obj.plugins) ? obj.plugins : undefined;
    const out = new Map<string, boolean>();
    if (!plugins) return out;
    for (const [name, entry] of Object.entries(plugins)) {
      if (isRecord(entry) && typeof entry.enabled === "boolean") {
        out.set(name, entry.enabled);
      }
    }
    return out;
  });

  const enabledMap = yield* readEnabledMap(path.join(globalConfigDir, "config.json"));
  for (const profileDir of input.profileDirectories) {
    const profileMap = yield* readEnabledMap(path.join(profileDir, "config", "config.json"));
    for (const [name, enabled] of profileMap) {
      if (!enabledMap.has(name)) enabledMap.set(name, enabled);
    }
  }

  // Collect plugin container directories from global plugins/, plugins.json, and profiles.
  const containerDirs: Array<string> = [path.join(globalConfigDir, "plugins")];
  const visitedConfigFiles = new Set<string>();
  const collectFromPluginsJson = Effect.fn("AgentPlugins.collectAntigravityPluginsJson")(function* (
    configPath: string,
    depth: number,
  ): Effect.fn.Return<void, never, FileSystem.FileSystem | Path.Path> {
    if (depth > 5) return;
    const resolved = path.resolve(configPath);
    if (visitedConfigFiles.has(resolved)) return;
    visitedConfigFiles.add(resolved);
    const obj = parseJsonObject(yield* readOptionalFile(fs, resolved));
    if (!obj) return;
    const baseDir = path.dirname(resolved);
    const resolveRef = (rawPath: string) =>
      rawPath === "~" || rawPath.startsWith("~/") || rawPath.startsWith("~\\")
        ? path.join(input.userHome, rawPath.slice(1))
        : path.isAbsolute(rawPath)
          ? path.resolve(rawPath)
          : path.resolve(baseDir, rawPath);
    if (Array.isArray(obj.inherits)) {
      for (const item of obj.inherits) {
        const refPath = isRecord(item) ? stringOf(item.path) : undefined;
        if (refPath) yield* collectFromPluginsJson(resolveRef(refPath), depth + 1);
      }
    }
    if (Array.isArray(obj.entries)) {
      for (const item of obj.entries) {
        const refPath = isRecord(item) ? stringOf(item.path) : undefined;
        if (refPath) containerDirs.push(resolveRef(refPath));
      }
    }
  });

  yield* collectFromPluginsJson(path.join(globalConfigDir, "plugins.json"), 0);
  for (const profileDir of input.profileDirectories) {
    containerDirs.push(path.join(profileDir, "config", "plugins"));
    yield* collectFromPluginsJson(path.join(profileDir, "config", "plugins.json"), 0);
  }

  const seenCanonicalDirs = new Set<string>();
  const seenPluginIds = new Set<string>();
  const plugins: Array<AgentPlugin> = [];

  for (const container of containerDirs) {
    const entries = yield* fs
      .readDirectory(container)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    for (const dirName of [...entries].toSorted()) {
      const pluginDir = path.join(container, dirName);
      const canonical = yield* fs
        .realPath(pluginDir)
        .pipe(Effect.orElseSucceed(() => path.resolve(pluginDir)));
      if (seenCanonicalDirs.has(canonical) || seenPluginIds.has(dirName)) continue;

      let manifest: Record<string, unknown> | undefined;
      for (const segments of ANTIGRAVITY_PLUGIN_MANIFEST_PATHS) {
        const candidate = path.join(pluginDir, ...segments);
        const parsed = parseJsonObject(yield* readOptionalFile(fs, candidate));
        if (parsed !== undefined) {
          manifest = parsed;
          break;
        }
      }
      if (manifest === undefined) continue;

      seenCanonicalDirs.add(canonical);
      seenPluginIds.add(dirName);

      const explicitEnabled = enabledMap.get(dirName);
      const manifestDisabled = manifest.disabled === true;
      const enabled = explicitEnabled ?? !manifestDisabled;
      const skillDirs = new Set<string>([path.join(pluginDir, "skills")]);
      if (typeof manifest.skills === "string" && manifest.skills.trim().length > 0) {
        skillDirs.add(path.resolve(pluginDir, manifest.skills));
      } else if (Array.isArray(manifest.skills)) {
        for (const entry of manifest.skills) {
          if (typeof entry === "string" && entry.trim().length > 0) {
            skillDirs.add(path.resolve(pluginDir, entry));
          }
        }
      }
      let skillCount = 0;
      for (const skillDir of skillDirs) {
        skillCount += yield* countSkillDirectories(skillDir);
      }
      const displayName = stringOf(manifest.displayName) ?? stringOf(manifest.name) ?? dirName;
      const version = stringOf(manifest.version);
      const description = stringOf(manifest.description);

      plugins.push({
        id: dirName,
        name: displayName,
        driver: ProviderDriverKind.make("antigravity"),
        agent: "Antigravity",
        enabled,
        ...(version ? { version } : {}),
        ...(description ? { description } : {}),
        ...(skillCount > 0 ? { skillCount } : {}),
        location: canonical,
        canToggle: true,
      });
    }
  }

  return plugins;
});

const setAntigravityPluginEnabled = Effect.fn("AgentPlugins.setAntigravityEnabled")(
  function* (input: {
    readonly userHome: string;
    readonly profileDirectories: ReadonlyArray<string>;
    readonly pluginId: string;
    readonly enabled: boolean;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const configPaths = [
      path.join(input.userHome, ".gemini", "config", "config.json"),
      ...input.profileDirectories.map((profileDir) =>
        path.join(profileDir, "config", "config.json"),
      ),
    ];

    const writeConfig = Effect.fn("AgentPlugins.writeAntigravityConfig")(function* (
      configPath: string,
      mustWrite: boolean,
    ) {
      const dir = path.dirname(configPath);
      if (!mustWrite && !(yield* fs.exists(dir).pipe(Effect.orElseSucceed(() => false)))) {
        return;
      }
      const existing = parseJsonObject(yield* readOptionalFile(fs, configPath)) ?? {};
      const existingPlugins = isRecord(existing.plugins) ? { ...existing.plugins } : {};
      const currentEntry = isRecord(existingPlugins[input.pluginId])
        ? { ...(existingPlugins[input.pluginId] as Record<string, unknown>) }
        : {};
      existingPlugins[input.pluginId] = { ...currentEntry, enabled: input.enabled };
      const next = `${encodePrettyJson({ ...existing, plugins: existingPlugins })}\n`;
      yield* fs.makeDirectory(dir, { recursive: true });
      yield* writeFileStringAtomically({ filePath: configPath, contents: next });
    });

    // Always update the global CLI config first, then mirror into existing isolated profiles.
    const [globalPath, ...profilePaths] = configPaths;
    if (globalPath) yield* writeConfig(globalPath, true);
    for (const profilePath of profilePaths) {
      yield* writeConfig(profilePath, false);
    }
  },
);

// ── Claude Code ──────────────────────────────────────────────────────

const listClaudePlugins = Effect.fn("AgentPlugins.listClaude")(function* (input: {
  readonly claudeHome: string;
  readonly instanceId?: ProviderInstanceId;
  readonly agentLabel: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const settings = parseJsonObject(
    yield* readOptionalFile(fs, path.join(input.claudeHome, "settings.json")),
  );
  const enabledPlugins =
    settings && isRecord(settings.enabledPlugins) ? settings.enabledPlugins : {};
  const installed = parseJsonObject(
    yield* readOptionalFile(fs, path.join(input.claudeHome, "plugins", "installed_plugins.json")),
  );
  const installedPlugins = installed && isRecord(installed.plugins) ? installed.plugins : {};

  const pluginIds = new Set<string>([
    ...Object.keys(installedPlugins),
    ...Object.keys(enabledPlugins),
  ]);
  const plugins: Array<AgentPlugin> = [];

  for (const id of [...pluginIds].toSorted()) {
    const rawEnabled = enabledPlugins[id];
    const enabled = rawEnabled === true;
    const records = Array.isArray(installedPlugins[id]) ? installedPlugins[id] : [];
    const firstRecord = records.find(isRecord);
    const installPath = firstRecord ? stringOf(firstRecord.installPath) : undefined;

    let version: string | undefined;
    let description: string | undefined;
    let displayName: string | undefined;
    let skillCount = 0;

    if (installPath) {
      const manifest = parseJsonObject(
        yield* readOptionalFile(fs, path.join(installPath, ".claude-plugin", "plugin.json")),
      );
      if (manifest) {
        displayName = stringOf(manifest.name);
        version = stringOf(manifest.version);
        description = stringOf(manifest.description);
      }
      skillCount = yield* countSkillDirectories(path.join(installPath, "skills"));
    }

    const separator = id.lastIndexOf("@");
    const shortName = separator > 0 ? id.slice(0, separator) : id;
    const marketplace = separator > 0 ? id.slice(separator + 1) : undefined;

    plugins.push({
      id,
      name: displayName ?? shortName,
      driver: ProviderDriverKind.make("claudeAgent"),
      agent: input.agentLabel,
      ...(input.instanceId ? { instanceId: input.instanceId } : {}),
      enabled,
      ...(version ? { version } : {}),
      ...(description ? { description } : {}),
      ...(marketplace ? { source: marketplace } : {}),
      ...(skillCount > 0 ? { skillCount } : {}),
      ...(installPath ? { location: installPath } : {}),
      canToggle: true,
    });
  }

  return plugins;
});

const setClaudePluginEnabled = Effect.fn("AgentPlugins.setClaudeEnabled")(function* (input: {
  readonly claudeHome: string;
  readonly pluginId: string;
  readonly enabled: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const settingsPath = path.join(input.claudeHome, "settings.json");
  const existing = parseJsonObject(yield* readOptionalFile(fs, settingsPath)) ?? {};
  const enabledPlugins = isRecord(existing.enabledPlugins) ? { ...existing.enabledPlugins } : {};
  enabledPlugins[input.pluginId] = input.enabled;
  const next = `${encodePrettyJson({ ...existing, enabledPlugins })}\n`;
  yield* fs.makeDirectory(input.claudeHome, { recursive: true });
  yield* writeFileStringAtomically({ filePath: settingsPath, contents: next });
});

// ── Codex ────────────────────────────────────────────────────────────

const listCodexPlugins = Effect.fn("AgentPlugins.listCodex")(function* (input: {
  readonly codexHome: string;
  readonly instanceId?: ProviderInstanceId;
  readonly agentLabel: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const configPath = path.join(input.codexHome, "config.toml");
  const configText = yield* readOptionalFile(fs, configPath);
  const parsedToml: unknown = configText
    ? yield* Effect.try({
        try: () => parseToml(configText),
        catch: () => undefined,
      }).pipe(Effect.orElseSucceed(() => undefined))
    : undefined;
  const tomlPlugins =
    isRecord(parsedToml) && isRecord(parsedToml.plugins) ? parsedToml.plugins : {};
  const tomlMarketplaces =
    isRecord(parsedToml) && isRecord(parsedToml.marketplaces) ? parsedToml.marketplaces : {};

  // Only list plugins actually configured in config.toml; plugins/cache is used for metadata lookup
  // so orphaned/removed remote cache folders do not appear as phantom enabled plugins.
  const pluginEnabledById = new Map<string, boolean>();
  for (const [id, entry] of Object.entries(tomlPlugins)) {
    if (isRecord(entry)) {
      pluginEnabledById.set(id, entry.enabled !== false);
    }
  }

  const cacheRoot = path.join(input.codexHome, "plugins", "cache");
  const cacheMarketplaces = yield* fs
    .readDirectory(cacheRoot)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  const pluginDirById = new Map<string, string>();
  for (const marketplace of cacheMarketplaces) {
    const mpDir = path.join(cacheRoot, marketplace);
    const pluginNames = yield* fs
      .readDirectory(mpDir)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    for (const pluginName of pluginNames) {
      const id = `${pluginName}@${marketplace}`;
      const base = path.join(mpDir, pluginName);
      // Cache layout may be <plugin>/<version> or <plugin> directly (ignoring metadata files like .codex-remote-plugin-install.json).
      const directManifest = path.join(base, ".codex-plugin", "plugin.json");
      if (yield* fs.exists(directManifest).pipe(Effect.orElseSucceed(() => false))) {
        pluginDirById.set(id, base);
      } else {
        const entries = yield* fs
          .readDirectory(base)
          .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
        const validVersions: Array<string> = [];
        for (const entry of entries) {
          const manifestPath = path.join(base, entry, ".codex-plugin", "plugin.json");
          if (yield* fs.exists(manifestPath).pipe(Effect.orElseSucceed(() => false))) {
            validVersions.push(entry);
          }
        }
        validVersions.sort((left, right) => {
          const semverDiff = compareSemverVersions(left, right);
          return semverDiff !== 0 ? semverDiff : left.localeCompare(right);
        });
        const latest = validVersions.at(-1);
        if (latest) pluginDirById.set(id, path.join(base, latest));
      }
    }
  }

  const plugins: Array<AgentPlugin> = [];
  for (const id of [...pluginEnabledById.keys()].toSorted()) {
    const enabled = pluginEnabledById.get(id) ?? true;
    const separator = id.lastIndexOf("@");
    const shortName = separator > 0 ? id.slice(0, separator) : id;
    const marketplace = separator > 0 ? id.slice(separator + 1) : undefined;
    const marketplaceEntry =
      marketplace && isRecord(tomlMarketplaces[marketplace])
        ? tomlMarketplaces[marketplace]
        : undefined;
    const localMarketplaceRoot =
      marketplaceEntry &&
      marketplaceEntry.source_type === "local" &&
      typeof marketplaceEntry.source === "string"
        ? marketplaceEntry.source.replace(/^\\\\\?\\/, "")
        : undefined;

    const candidateDirs = [
      pluginDirById.get(id),
      ...(marketplace
        ? [
            path.join(input.codexHome, ".tmp", "marketplaces", marketplace),
            path.join(input.codexHome, ".tmp", "marketplaces", marketplace, "plugins", shortName),
            path.join(
              input.codexHome,
              ".tmp",
              "bundled-marketplaces",
              marketplace,
              "plugins",
              shortName,
            ),
          ]
        : []),
      ...(localMarketplaceRoot
        ? [localMarketplaceRoot, path.join(localMarketplaceRoot, "plugins", shortName)]
        : []),
      path.join(input.codexHome, ".tmp", "plugins", "plugins", shortName),
    ].filter((dir): dir is string => dir !== undefined);

    let manifest: Record<string, unknown> | undefined;
    let resolvedDir: string | undefined;
    for (const dir of candidateDirs) {
      const parsed = parseJsonObject(
        yield* readOptionalFile(fs, path.join(dir, ".codex-plugin", "plugin.json")),
      );
      if (parsed !== undefined) {
        manifest = parsed;
        resolvedDir = dir;
        break;
      }
    }

    const iface = manifest && isRecord(manifest.interface) ? manifest.interface : undefined;
    const displayName =
      (iface ? stringOf(iface.displayName) : undefined) ??
      (manifest ? stringOf(manifest.name) : undefined) ??
      shortName;
    const version = manifest ? stringOf(manifest.version) : undefined;
    const description =
      (iface ? stringOf(iface.shortDescription) : undefined) ??
      (manifest ? stringOf(manifest.description) : undefined);
    const skillCount = resolvedDir
      ? yield* countSkillDirectories(path.join(resolvedDir, "skills"))
      : 0;

    plugins.push({
      id,
      name: displayName,
      driver: ProviderDriverKind.make("codex"),
      agent: input.agentLabel,
      ...(input.instanceId ? { instanceId: input.instanceId } : {}),
      enabled,
      ...(version ? { version } : {}),
      ...(description ? { description } : {}),
      ...(marketplace ? { source: marketplace } : {}),
      ...(skillCount > 0 ? { skillCount } : {}),
      ...(resolvedDir ? { location: resolvedDir } : {}),
      canToggle: true,
    });
  }

  return plugins;
});

const setCodexPluginEnabled = Effect.fn("AgentPlugins.setCodexEnabled")(function* (input: {
  readonly codexHome: string;
  readonly pluginId: string;
  readonly enabled: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const configPath = path.join(input.codexHome, "config.toml");
  const current = (yield* readOptionalFile(fs, configPath)) ?? "";
  const next = setCodexPluginEnabledInToml(current, input.pluginId, input.enabled);
  yield* fs.makeDirectory(input.codexHome, { recursive: true });
  yield* writeFileStringAtomically({ filePath: configPath, contents: next });
});

// ── OpenCode ─────────────────────────────────────────────────────────

const listOpenCodePlugins = Effect.fn("AgentPlugins.listOpenCode")(function* (input: {
  readonly configDir: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = parseJsonObject(
    yield* readOptionalFile(fs, path.join(input.configDir, "opencode.json")),
  );
  const disabledRaw = yield* readOptionalFile(
    fs,
    path.join(input.configDir, ".t3-disabled-plugins.json"),
  );
  const disabledStore =
    disabledRaw !== undefined
      ? Option.getOrElse(decodeOpenCodeDisabledStore(disabledRaw), () => ({}))
      : {};

  const seenIds = new Set<string>();
  const plugins: Array<AgentPlugin> = [];

  const activeEntries = [
    ...(config && Array.isArray(config.plugins) ? config.plugins : []),
    ...(config && Array.isArray(config.plugin) ? config.plugin : []),
  ];

  for (const entry of activeEntries) {
    const spec = openCodePluginSpec(entry);
    if (!spec || seenIds.has(spec)) continue;
    seenIds.add(spec);
    plugins.push({
      id: spec,
      name: openCodePluginDisplayName(spec),
      driver: ProviderDriverKind.make("opencode"),
      agent: "OpenCode",
      enabled: true,
      source: spec,
      canToggle: true,
    });
  }

  for (const spec of Object.keys(disabledStore).toSorted()) {
    if (!spec || seenIds.has(spec)) continue;
    seenIds.add(spec);
    plugins.push({
      id: spec,
      name: openCodePluginDisplayName(spec),
      driver: ProviderDriverKind.make("opencode"),
      agent: "OpenCode",
      enabled: false,
      source: spec,
      canToggle: true,
    });
  }

  return plugins;
});

const setOpenCodePluginEnabled = Effect.fn("AgentPlugins.setOpenCodeEnabled")(function* (input: {
  readonly configDir: string;
  readonly pluginId: string;
  readonly enabled: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const configPath = path.join(input.configDir, "opencode.json");
  const disabledPath = path.join(input.configDir, ".t3-disabled-plugins.json");
  const config = parseJsonObject(yield* readOptionalFile(fs, configPath)) ?? {};
  const disabledRaw = yield* readOptionalFile(fs, disabledPath);
  const disabledStore: Record<string, unknown> = {
    ...(disabledRaw !== undefined
      ? Option.getOrElse(decodeOpenCodeDisabledStore(disabledRaw), () => ({}))
      : {}),
  };

  // Normalize legacy v1 `plugin` into v2 `plugins` when mutating.
  const combined: Array<unknown> = [];
  const seenSpecs = new Set<string>();
  for (const list of [config.plugins, config.plugin]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const spec = openCodePluginSpec(item);
      if (spec && seenSpecs.has(spec)) continue;
      if (spec) seenSpecs.add(spec);
      combined.push(item);
    }
  }

  let nextPlugins: Array<unknown>;
  if (input.enabled) {
    const restored = disabledStore[input.pluginId] ?? input.pluginId;
    delete disabledStore[input.pluginId];
    nextPlugins = seenSpecs.has(input.pluginId) ? combined : [...combined, restored];
  } else {
    const existing = combined.find((item) => openCodePluginSpec(item) === input.pluginId);
    if (existing !== undefined) {
      disabledStore[input.pluginId] = existing;
    } else if (!(input.pluginId in disabledStore)) {
      disabledStore[input.pluginId] = input.pluginId;
    }
    nextPlugins = combined.filter((item) => openCodePluginSpec(item) !== input.pluginId);
  }

  const nextConfig: Record<string, unknown> = { ...config, plugins: nextPlugins };
  delete nextConfig.plugin;
  yield* fs.makeDirectory(input.configDir, { recursive: true });
  yield* writeFileStringAtomically({
    filePath: configPath,
    contents: `${encodePrettyJson(nextConfig)}\n`,
  });

  if (Object.keys(disabledStore).length === 0) {
    yield* fs.remove(disabledPath).pipe(Effect.ignore);
  } else {
    yield* writeFileStringAtomically({
      filePath: disabledPath,
      contents: `${encodePrettyJson(disabledStore)}\n`,
    });
  }
});

// ── Service ──────────────────────────────────────────────────────────

export class AgentPlugins extends Context.Service<
  AgentPlugins,
  {
    readonly list: Effect.Effect<AgentPluginsResult>;
    readonly setEnabled: (
      input: AgentPluginSetEnabledInput,
    ) => Effect.Effect<AgentPluginsResult, AgentPluginSetEnabledError>;
  }
>()("t3/mcp/AgentPlugins") {}

interface ResolvedHomes {
  readonly userHome: string;
  readonly antigravityProfiles: ReadonlyArray<string>;
  readonly claudeHomes: ReadonlyArray<{
    readonly home: string;
    readonly instanceId?: ProviderInstanceId;
    readonly label: string;
  }>;
  readonly codexHomes: ReadonlyArray<{
    readonly home: string;
    readonly instanceId?: ProviderInstanceId;
    readonly label: string;
  }>;
  readonly openCodeConfigDir: string;
}

const resolveHomes = Effect.fn("AgentPlugins.resolveHomes")(function* (
  instances: ProviderInstanceConfigMap,
  stateDir: string,
) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const platform = yield* HostProcess.Platform;
  const env = yield* HostProcess.Environment;
  const home = yield* HostProcess.HomeDirectory;
  const userHome = resolveAntigravityUserHome(platform, env, home);

  const antigravityProfiles: Array<string> = [];
  const claudeHomes: Array<{
    readonly home: string;
    readonly instanceId?: ProviderInstanceId;
    readonly label: string;
  }> = [];
  const codexHomes: Array<{
    readonly home: string;
    readonly instanceId?: ProviderInstanceId;
    readonly label: string;
  }> = [];

  const seenClaude = new Set<string>();
  const seenCodex = new Set<string>();
  const seenAntigravity = new Set<string>();

  const instanceEntries: ReadonlyArray<readonly [string, ProviderInstanceConfig]> =
    Object.entries(instances);
  for (const [rawId, instance] of instanceEntries) {
    const instanceId = ProviderInstanceId.make(rawId);
    if (instance.driver === "antigravity") {
      const dirs = yield* resolveAntigravityInstanceDirectories(stateDir, instanceId);
      if (!seenAntigravity.has(dirs.profile)) {
        seenAntigravity.add(dirs.profile);
        antigravityProfiles.push(dirs.profile);
      }
    } else if (instance.driver === "claudeAgent") {
      const decoded = Option.getOrUndefined(decodeClaudeSettings(instance.config));
      const claudeHome = yield* resolveClaudeHomePath({ homePath: decoded?.homePath ?? "" }, env);
      if (!seenClaude.has(claudeHome)) {
        seenClaude.add(claudeHome);
        claudeHomes.push({
          home: claudeHome,
          ...(seenClaude.size > 1 ? { instanceId } : {}),
          label: instance.displayName || "Claude Code",
        });
      }
    } else if (instance.driver === "codex") {
      const decoded = Option.getOrUndefined(decodeCodexSettings(instance.config));
      if (decoded) {
        const layout = yield* resolveCodexHomeLayout(decoded);
        if (!seenCodex.has(layout.sharedHomePath)) {
          seenCodex.add(layout.sharedHomePath);
          codexHomes.push({
            home: layout.sharedHomePath,
            ...(seenCodex.size > 1 ? { instanceId } : {}),
            label: instance.displayName || "Codex",
          });
        }
      }
    }
  }

  // Also include any isolated Antigravity profiles already materialized on disk under stateDir.
  const agyProfilesRoot = path.join(stateDir, "providers", "antigravity");
  const onDiskProfiles = yield* fs
    .readDirectory(agyProfilesRoot)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  for (const entry of onDiskProfiles) {
    const profileDir = path.join(agyProfilesRoot, entry);
    if (!seenAntigravity.has(profileDir)) {
      seenAntigravity.add(profileDir);
      antigravityProfiles.push(profileDir);
    }
  }

  // Always include default CLI homes even when an instance hasn't been configured yet.
  const defaultClaudeHome = yield* resolveClaudeHomePath({ homePath: "" }, env);
  if (!seenClaude.has(defaultClaudeHome)) {
    claudeHomes.push({ home: defaultClaudeHome, label: "Claude Code" });
  }
  const defaultCodexHome = path.resolve(path.join(home, ".codex"));
  if (!seenCodex.has(defaultCodexHome)) {
    codexHomes.push({ home: defaultCodexHome, label: "Codex" });
  }

  return {
    userHome,
    antigravityProfiles,
    claudeHomes,
    codexHomes,
    openCodeConfigDir: resolveOpenCodeConfigDir(path, env, home),
  } satisfies ResolvedHomes;
});

const make = Effect.gen(function* () {
  const settingsService = yield* ServerSettingsService.ServerSettingsService;
  const serverConfig = yield* ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const platform = yield* HostProcess.Platform;
  const env = yield* HostProcess.Environment;
  const home = yield* HostProcess.HomeDirectory;

  const provideEnv = <A, E>(
    effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Digest.Digest>,
  ) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(Digest.Digest, digest),
      Effect.provideService(HostProcess.Platform, platform),
      Effect.provideService(HostProcess.Environment, env),
      Effect.provideService(HostProcess.HomeDirectory, home),
    );

  const listAll = Effect.fn("AgentPlugins.list")(function* () {
    const settings = yield* settingsService.getSettings.pipe(Effect.orElseSucceed(() => undefined));
    const instances: ProviderInstanceConfigMap =
      settings === undefined ? {} : deriveProviderInstanceConfigMap(settings);
    const homes = yield* provideEnv(resolveHomes(instances, serverConfig.stateDir));

    const [antigravity, claudeLists, codexLists, openCode] = yield* Effect.all(
      [
        provideEnv(
          listAntigravityPlugins({
            userHome: homes.userHome,
            profileDirectories: homes.antigravityProfiles,
          }),
        ),
        Effect.forEach(homes.claudeHomes, (entry) =>
          provideEnv(
            listClaudePlugins({
              claudeHome: entry.home,
              ...(entry.instanceId ? { instanceId: entry.instanceId } : {}),
              agentLabel: entry.label,
            }),
          ),
        ),
        Effect.forEach(homes.codexHomes, (entry) =>
          provideEnv(
            listCodexPlugins({
              codexHome: entry.home,
              ...(entry.instanceId ? { instanceId: entry.instanceId } : {}),
              agentLabel: entry.label,
            }),
          ),
        ),
        provideEnv(listOpenCodePlugins({ configDir: homes.openCodeConfigDir })),
      ],
      { concurrency: "unbounded" },
    );

    const plugins = [
      ...antigravity,
      ...claudeLists.flat(),
      ...codexLists.flat(),
      ...openCode,
    ].toSorted((a, b) => a.agent.localeCompare(b.agent) || a.name.localeCompare(b.name));

    return { plugins } satisfies AgentPluginsResult;
  });

  const setEnabled = Effect.fn("AgentPlugins.setEnabled")(function* (
    input: AgentPluginSetEnabledInput,
  ): Effect.fn.Return<AgentPluginsResult, AgentPluginSetEnabledError> {
    const settings = yield* settingsService.getSettings.pipe(
      Effect.mapError(
        (cause) =>
          new AgentPluginSetEnabledError({
            message: `Could not read server settings before updating "${input.id}".`,
            cause,
          }),
      ),
    );
    const instances = deriveProviderInstanceConfigMap(settings);
    const homes = yield* provideEnv(resolveHomes(instances, serverConfig.stateDir));

    const runToggle = Effect.gen(function* () {
      switch (input.driver) {
        case "antigravity":
          return yield* provideEnv(
            setAntigravityPluginEnabled({
              userHome: homes.userHome,
              profileDirectories: homes.antigravityProfiles,
              pluginId: input.id,
              enabled: input.enabled,
            }),
          );
        case "claudeAgent": {
          const target =
            (input.instanceId
              ? homes.claudeHomes.find((entry) => entry.instanceId === input.instanceId)
              : undefined) ?? homes.claudeHomes[0];
          if (!target) {
            return yield* new AgentPluginSetEnabledError({
              message: "Claude Code home directory could not be resolved.",
            });
          }
          return yield* provideEnv(
            setClaudePluginEnabled({
              claudeHome: target.home,
              pluginId: input.id,
              enabled: input.enabled,
            }),
          );
        }
        case "codex": {
          const target =
            (input.instanceId
              ? homes.codexHomes.find((entry) => entry.instanceId === input.instanceId)
              : undefined) ?? homes.codexHomes[0];
          if (!target) {
            return yield* new AgentPluginSetEnabledError({
              message: "Codex home directory could not be resolved.",
            });
          }
          return yield* provideEnv(
            setCodexPluginEnabled({
              codexHome: target.home,
              pluginId: input.id,
              enabled: input.enabled,
            }),
          );
        }
        case "opencode":
        case "opencode2":
          return yield* provideEnv(
            setOpenCodePluginEnabled({
              configDir: homes.openCodeConfigDir,
              pluginId: input.id,
              enabled: input.enabled,
            }),
          );
        default:
          return yield* new AgentPluginSetEnabledError({
            message: `Plugin toggling is not supported for driver "${input.driver}".`,
          });
      }
    });

    yield* runToggle.pipe(
      Effect.mapError((cause) =>
        isSetEnabledError(cause)
          ? cause
          : new AgentPluginSetEnabledError({
              message: `Could not update plugin "${input.id}".`,
              cause,
            }),
      ),
    );

    return yield* listAll();
  });

  return AgentPlugins.of({ list: listAll(), setEnabled });
});

export const layer = Layer.effect(AgentPlugins, make);
