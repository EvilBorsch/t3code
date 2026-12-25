import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { ServerConfig } from "../config.ts";
import { resolveAntigravityInstanceDirectories } from "../provider/antigravityAuthSupport.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import * as AgentPlugins from "./AgentPlugins.ts";
import { setCodexPluginEnabledInToml } from "./AgentPlugins.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeJsonObject = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

const makeTestLayer = (homeDir: string) => {
  const hostLayer = Layer.mergeAll(
    Layer.succeed(HostProcess.HomeDirectory, homeDir),
    Layer.succeed(HostProcess.Platform, "linux" as const),
    Layer.succeed(HostProcess.Environment, {
      HOME: homeDir,
      USERPROFILE: homeDir,
    }),
  );
  const configLayer = ServerConfig.layerTest(homeDir, {
    prefix: "t3-agent-plugins-test-",
  });
  const settingsLayer = ServerSettingsService.layerTest({});
  return AgentPlugins.layer.pipe(
    Layer.provide(settingsLayer),
    Layer.provide(configLayer),
    Layer.provide(hostLayer),
    Layer.provide(NodeServices.layer),
    Layer.provide(NodeCrypto.layer),
    Layer.provideMerge(configLayer),
    Layer.provideMerge(NodeServices.layer),
    Layer.provideMerge(NodeCrypto.layer),
  );
};

it("updates or appends Codex plugin enablement in TOML without touching other sections", () => {
  const initial = `model = "gpt-6.1-sol"\n\n[mcp_servers.rea]\ncommand = "node"\n\n[plugins."superpowers@openai-curated"]\nenabled = false\n`;
  const enabled = setCodexPluginEnabledInToml(initial, "superpowers@openai-curated", true);
  assert.include(enabled, '[plugins."superpowers@openai-curated"]\nenabled = true');
  assert.include(enabled, '[mcp_servers.rea]\ncommand = "node"');

  const added = setCodexPluginEnabledInToml(enabled, "hyperframes@hyperframes", false);
  assert.include(added, '[plugins."hyperframes@hyperframes"]\nenabled = false');
});

it.effect(
  "lists and toggles plugins across Antigravity, Claude Code, Codex, and OpenCode without duplication",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const rootDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-plugins-test-" });
      const homeDir = path.join(rootDir, "home");
      const testLayer = makeTestLayer(homeDir);

      yield* Effect.gen(function* () {
        const config = yield* ServerConfig;
        const agyDirs = yield* resolveAntigravityInstanceDirectories(
          config.stateDir,
          ProviderInstanceId.make("antigravity"),
        );

        // 1. Antigravity plugin in ~/.gemini/config/plugins AND referenced by profile plugins.json
        const spDir = path.join(homeDir, ".gemini", "config", "plugins", "superpowers");
        yield* fs.makeDirectory(path.join(spDir, ".antigravity-plugin"), { recursive: true });
        yield* fs.makeDirectory(path.join(spDir, "skills", "brainstorming"), { recursive: true });
        yield* fs.writeFileString(
          path.join(spDir, ".antigravity-plugin", "plugin.json"),
          encodeJson({ name: "superpowers", displayName: "Superpowers", version: "7.1.0" }),
        );
        yield* fs.writeFileString(
          path.join(spDir, "skills", "brainstorming", "SKILL.md"),
          "---\nname: brainstorming\ndescription: Brainstorm\n---\n",
        );
        yield* fs.makeDirectory(path.join(agyDirs.profile, "config"), { recursive: true });
        yield* fs.writeFileString(
          path.join(agyDirs.profile, "config", "plugins.json"),
          encodeJson({
            entries: [{ path: path.join(homeDir, ".gemini", "config", "plugins") }],
          }),
        );
        yield* fs.writeFileString(
          path.join(agyDirs.profile, "config", "config.json"),
          encodeJson({ plugins: { swarm: { enabled: true } } }),
        );

        // 1b. Antigravity plugin with manifest.skills array (like `agy plugin install pbakaus/impeccable`)
        const impDir = path.join(homeDir, ".gemini", "config", "plugins", "impeccable");
        yield* fs.makeDirectory(path.join(impDir, ".claude", "skills", "impeccable"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          path.join(impDir, "plugin.json"),
          encodeJson({
            name: "impeccable",
            version: "4.13.16",
            skills: ["./.claude/skills"],
          }),
        );
        yield* fs.writeFileString(
          path.join(impDir, ".claude", "skills", "impeccable", "SKILL.md"),
          "---\nname: impeccable\ndescription: Design fluency\n---\n",
        );

        // 2. Claude Code plugin
        const claudePluginDir = path.join(homeDir, ".claude", "plugins", "cache", "hyperframes");
        yield* fs.makeDirectory(path.join(claudePluginDir, ".claude-plugin"), { recursive: true });
        yield* fs.writeFileString(
          path.join(claudePluginDir, ".claude-plugin", "plugin.json"),
          encodeJson({ name: "hyperframes", version: "0.10.58" }),
        );
        yield* fs.writeFileString(
          path.join(homeDir, ".claude", "plugins", "installed_plugins.json"),
          encodeJson({
            plugins: {
              "hyperframes@hyperframes": [{ scope: "user", installPath: claudePluginDir }],
            },
          }),
        );
        yield* fs.writeFileString(
          path.join(homeDir, ".claude", "settings.json"),
          encodeJson({ enabledPlugins: { "hyperframes@hyperframes": true } }),
        );

        // 3. Codex plugin (with semver cache resolution + orphaned cache entry ignored)
        yield* fs.makeDirectory(path.join(homeDir, ".codex"), { recursive: true });
        yield* fs.writeFileString(
          path.join(homeDir, ".codex", "config.toml"),
          '[plugins."superpowers@superpowers-dev"]\nenabled = false\n',
        );
        const codexSpOld = path.join(
          homeDir,
          ".codex",
          "plugins",
          "cache",
          "superpowers-dev",
          "superpowers",
          "0.9.0",
        );
        const codexSpNew = path.join(
          homeDir,
          ".codex",
          "plugins",
          "cache",
          "superpowers-dev",
          "superpowers",
          "0.10.0",
        );
        const codexOrphan = path.join(
          homeDir,
          ".codex",
          "plugins",
          "cache",
          "openai-curated-remote",
          "work-pets",
          "0.1.6",
        );
        yield* fs.makeDirectory(path.join(codexSpOld, ".codex-plugin"), { recursive: true });
        yield* fs.writeFileString(
          path.join(codexSpOld, ".codex-plugin", "plugin.json"),
          encodeJson({ name: "superpowers", version: "0.9.0" }),
        );
        yield* fs.makeDirectory(path.join(codexSpNew, ".codex-plugin"), { recursive: true });
        yield* fs.writeFileString(
          path.join(codexSpNew, ".codex-plugin", "plugin.json"),
          encodeJson({ name: "superpowers", version: "0.10.0" }),
        );
        yield* fs.writeFileString(
          path.join(
            homeDir,
            ".codex",
            "plugins",
            "cache",
            "superpowers-dev",
            "superpowers",
            ".codex-remote-plugin-install.json",
          ),
          "{}",
        );
        yield* fs.makeDirectory(path.join(codexOrphan, ".codex-plugin"), { recursive: true });
        yield* fs.writeFileString(
          path.join(codexOrphan, ".codex-plugin", "plugin.json"),
          encodeJson({ name: "work-pets", version: "0.1.6" }),
        );

        // 4. OpenCode plugin (v2 `plugins` array)
        const ocDir = path.join(homeDir, ".config", "opencode");
        yield* fs.makeDirectory(ocDir, { recursive: true });
        yield* fs.writeFileString(
          path.join(ocDir, "opencode.json"),
          encodeJson({
            plugins: ["superpowers@git+https://github.com/obra/superpowers.git"],
          }),
        );

        const service = yield* AgentPlugins.AgentPlugins;
        const initial = yield* service.list;

        // Antigravity plugins appear once even though both global and profile plugins.json point at them,
        // and skillCount includes manifest.skills paths (e.g. ./.claude/skills for converted Claude plugins).
        const agyPlugins = initial.plugins.filter((p) => p.driver === "antigravity");
        assert.equal(agyPlugins.length, 2);
        const agySuperpowers = agyPlugins.find((p) => p.id === "superpowers");
        const agyImpeccable = agyPlugins.find((p) => p.id === "impeccable");
        assert.equal(agySuperpowers?.enabled, true);
        assert.equal(agySuperpowers?.skillCount, 1);
        assert.equal(agyImpeccable?.enabled, true);
        assert.equal(agyImpeccable?.skillCount, 1);

        // Toggle Antigravity plugin off -> reflected in both global and profile config.json while preserving swarm
        const afterAgyOff = yield* service.setEnabled({
          driver: ProviderDriverKind.make("antigravity"),
          id: "superpowers",
          enabled: false,
        });
        assert.equal(
          afterAgyOff.plugins.find((p) => p.driver === "antigravity" && p.id === "superpowers")
            ?.enabled,
          false,
        );
        const globalAgyCfg = decodeJsonObject(
          yield* fs.readFileString(path.join(homeDir, ".gemini", "config", "config.json")),
        );
        const profileAgyCfg = decodeJsonObject(
          yield* fs.readFileString(path.join(agyDirs.profile, "config", "config.json")),
        );
        assert.deepEqual((globalAgyCfg.plugins as Record<string, unknown>).superpowers, {
          enabled: false,
        });
        assert.deepEqual((profileAgyCfg.plugins as Record<string, unknown>).superpowers, {
          enabled: false,
        });
        assert.deepEqual((profileAgyCfg.plugins as Record<string, unknown>).swarm, {
          enabled: true,
        });

        // Toggle Claude plugin off
        const afterClaudeOff = yield* service.setEnabled({
          driver: ProviderDriverKind.make("claudeAgent"),
          id: "hyperframes@hyperframes",
          enabled: false,
        });
        assert.equal(
          afterClaudeOff.plugins.find(
            (p) => p.driver === "claudeAgent" && p.id === "hyperframes@hyperframes",
          )?.enabled,
          false,
        );

        // Codex lists only config.toml plugins (ignoring orphaned cache) and resolves highest semver.
        const codexPlugins = initial.plugins.filter((p) => p.driver === "codex");
        assert.equal(codexPlugins.length, 1);
        assert.equal(codexPlugins[0]?.id, "superpowers@superpowers-dev");
        assert.equal(codexPlugins[0]?.version, "0.10.0");

        // Toggle Codex plugin on
        const afterCodexOn = yield* service.setEnabled({
          driver: ProviderDriverKind.make("codex"),
          id: "superpowers@superpowers-dev",
          enabled: true,
        });
        assert.equal(
          afterCodexOn.plugins.find(
            (p) => p.driver === "codex" && p.id === "superpowers@superpowers-dev",
          )?.enabled,
          true,
        );

        // Toggle OpenCode plugin off and back on (round-trip preserves exact spec)
        const ocSpec = "superpowers@git+https://github.com/obra/superpowers.git";
        const afterOcOff = yield* service.setEnabled({
          driver: ProviderDriverKind.make("opencode"),
          id: ocSpec,
          enabled: false,
        });
        assert.equal(
          afterOcOff.plugins.find((p) => p.driver === "opencode" && p.id === ocSpec)?.enabled,
          false,
        );
        const ocJsonOff = decodeJsonObject(
          yield* fs.readFileString(path.join(ocDir, "opencode.json")),
        );
        assert.deepEqual(ocJsonOff.plugins, []);

        const afterOcOn = yield* service.setEnabled({
          driver: ProviderDriverKind.make("opencode"),
          id: ocSpec,
          enabled: true,
        });
        assert.equal(
          afterOcOn.plugins.find((p) => p.driver === "opencode" && p.id === ocSpec)?.enabled,
          true,
        );
        const ocJsonOn = decodeJsonObject(
          yield* fs.readFileString(path.join(ocDir, "opencode.json")),
        );
        assert.deepEqual(ocJsonOn.plugins, [ocSpec]);
      }).pipe(Effect.provide(testLayer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
