/**
 * Регрессионный набор инвариантов форка `EvilBorsch/t3code` (см. diff_with_master.md).
 * Запускается после каждого апстрим-мержа командой `pnpm run test:fork`, чтобы ключевые
 * поведения форка (кружки лимитов, usageAccess, on-demand провайдеры, дефолты настроек,
 * запрет телеметрии, OTA-репозиторий) не ломались тихим автомержем.
 */
import { assert, describe, it } from "@effect/vitest";
import { AuthSessionId, RpcClientId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS, DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import type { AnyProviderDriver, ProviderInstance } from "@t3tools/provider-core/server/driver";
import { UNTITLED_THREAD_TITLE } from "@t3tools/provider-core/server/threadTitleContext";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import { FORK_RELEASE_REPOSITORY } from "@t3tools/shared/cliRelease";
import { isRelayTracingEnabled } from "@t3tools/shared/otelEnvironment";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as BackgroundPolicy from "./background/BackgroundPolicy.ts";
import * as HostPowerMonitor from "./background/HostPowerMonitor.ts";
import { makeProviderInstanceRegistry } from "./provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "./serverSettings.ts";

const makeStubDriver = (
  driverKind: ProviderDriverKind,
  onUsageAccess: (access: Effect.Effect<boolean>) => void,
  onUsageRefresh: () => void,
): AnyProviderDriver<never> =>
  ({
    driverKind,
    configSchema: Schema.Struct({}),
    defaultConfig: () => ({}),
    metadata: {
      displayName: String(driverKind),
      hasDefaultInstance: true,
    },
    create: (input: {
      readonly instanceId: ProviderInstanceId;
      readonly usageAccess?: Effect.Effect<boolean>;
    }) => {
      if (input.usageAccess) onUsageAccess(input.usageAccess);
      const snapshot: ServerProvider = {
        instanceId: input.instanceId,
        driver: driverKind,
        enabled: true,
        installed: true,
        version: "1.0.0",
        status: "ready",
        auth: { status: "authenticated" },
        checkedAt: "2026-12-12T00:00:00.000Z",
        models: [],
        slashCommands: [],
        skills: [],
      };
      return Effect.succeed({
        instanceId: input.instanceId,
        driverKind,
        snapshot: {
          getSnapshot: Effect.succeed(snapshot),
          refresh: Effect.succeed(snapshot),
          refreshUsage: () =>
            Effect.sync(() => {
              onUsageRefresh();
              return snapshot;
            }),
          streamChanges: Stream.empty,
        },
        orchestrationAdapter: {
          instanceId: input.instanceId,
          driver: driverKind,
        },
      } as unknown as ProviderInstance);
    },
  }) as unknown as AnyProviderDriver<never>;

const layerEmptySecretResolver = Layer.succeed(
  SecretResolver.SecretResolver,
  SecretResolver.SecretResolver.of({
    read: () => Effect.succeed(new Map()),
    invalidate: () => Effect.void,
  } as unknown as SecretResolver.SecretResolver["Service"]),
);

describe("EvilBorsch fork invariants", () => {
  it("keeps fork settings defaults (§12)", () => {
    assert.isTrue(DEFAULT_SERVER_SETTINGS.autoResumeLimitedThreads);
    assert.isFalse(DEFAULT_UNIFIED_SETTINGS.boringSidebarEnabled);
    assert.isTrue(DEFAULT_SERVER_SETTINGS.enableAgentVisualReplies);
    assert.isTrue(DEFAULT_SERVER_SETTINGS.enableAgentThreadTools);
    assert.isTrue(DEFAULT_SERVER_SETTINGS.enableAgentBrowserAccess);
    assert.isFalse(DEFAULT_SERVER_SETTINGS.enableAgentPullRequestTools);
    assert.isFalse(DEFAULT_SERVER_SETTINGS.enableAgentDeviceAccess);
  });

  it("forbids telemetry by default until T3CODE_TELEMETRY_ENABLED=true (§19)", () => {
    assert.isFalse(isRelayTracingEnabled({}));
    assert.isFalse(isRelayTracingEnabled({ CI: "false" }));
    assert.isFalse(isRelayTracingEnabled({ T3CODE_TELEMETRY_ENABLED: "false" }));
    assert.isTrue(isRelayTracingEnabled({ T3CODE_TELEMETRY_ENABLED: "true" }));
  });

  it("pins fork OTA release repository and untitled thread fallback (§20)", () => {
    assert.equal(FORK_RELEASE_REPOSITORY.owner, "EvilBorsch");
    assert.equal(FORK_RELEASE_REPOSITORY.repo, "t3code");
    assert.equal(UNTITLED_THREAD_TITLE, "Untitled");
  });

  it.effect(
    "grants usageAccess by default for Antigravity, Claude and OpenCode unless explicitly denied (§1)",
    () =>
      Effect.gen(function* () {
        const accessChecks = new Map<string, Effect.Effect<boolean>>();
        const refreshed = yield* Deferred.make<void>();

        const antigravityKind = ProviderDriverKind.make("antigravity");
        const claudeKind = ProviderDriverKind.make("claudeAgent");
        const opencodeKind = ProviderDriverKind.make("opencode");

        const { mutator } = yield* makeProviderInstanceRegistry({
          drivers: [
            makeStubDriver(
              antigravityKind,
              (access) => accessChecks.set("antigravity", access),
              () => {
                Deferred.doneUnsafe(refreshed, Exit.void);
              },
            ),
            makeStubDriver(
              claudeKind,
              (access) => accessChecks.set("claudeAgent", access),
              () => {},
            ),
            makeStubDriver(
              opencodeKind,
              (access) => accessChecks.set("opencode", access),
              () => {},
            ),
          ],
          configMap: {
            [ProviderInstanceId.make("antigravity")]: { driver: antigravityKind, enabled: true },
            [ProviderInstanceId.make("claudeAgent")]: { driver: claudeKind, enabled: true },
            [ProviderInstanceId.make("opencode")]: { driver: opencodeKind, enabled: true },
          },
        });

        assert.isTrue(yield* accessChecks.get("antigravity")!);
        assert.isTrue(yield* accessChecks.get("claudeAgent")!);
        assert.isTrue(yield* accessChecks.get("opencode")!);

        // Explicit `denied` still turns usage access off and triggers a live refresh.
        yield* mutator.reconcile({
          [ProviderInstanceId.make("antigravity")]: {
            driver: antigravityKind,
            enabled: true,
            usageAccess: "denied",
          },
          [ProviderInstanceId.make("claudeAgent")]: { driver: claudeKind, enabled: true },
          [ProviderInstanceId.make("opencode")]: { driver: opencodeKind, enabled: true },
        });
        assert.isFalse(yield* accessChecks.get("antigravity")!);
        assert.isTrue(yield* accessChecks.get("claudeAgent")!);

        // Turning it back on restores usage access without recreating the instance.
        yield* mutator.reconcile({
          [ProviderInstanceId.make("antigravity")]: {
            driver: antigravityKind,
            enabled: true,
            usageAccess: "allowed",
          },
          [ProviderInstanceId.make("claudeAgent")]: { driver: claudeKind, enabled: true },
          [ProviderInstanceId.make("opencode")]: { driver: opencodeKind, enabled: true },
        });
        assert.isTrue(yield* accessChecks.get("antigravity")!);
        yield* Deferred.await(refreshed);
      }).pipe(Effect.scoped, Effect.provide(layerEmptySecretResolver)),
  );

  it.effect(
    "contacts providers only on demand (generic provider-status scope does not trigger probes, §14)",
    () =>
      Effect.gen(function* () {
        const policy = yield* BackgroundPolicy.BackgroundPolicy;
        const instanceId = ProviderInstanceId.make("antigravity");

        assert.isFalse(yield* policy.shouldContactProvider(instanceId));

        // Generic foreground `provider-status` scope from any client must NOT count as demand.
        yield* policy.reportClientActivity(AuthSessionId.make("session-1"), RpcClientId.make(1), {
          clientId: "client-1",
          clientKind: "desktop-renderer",
          visible: true,
          focused: true,
          recentlyInteracted: true,
          scopes: [{ type: "provider-status" }],
          ttlMs: 30_000,
          observedAt: yield* DateTime.now,
        });
        assert.isFalse(yield* policy.shouldContactProvider(instanceId));

        // A live provider session DOES count as demand, and releases it when closed.
        const sessionScope = yield* Scope.make();
        yield* policy.retainProviderSession(instanceId).pipe(Scope.provide(sessionScope));
        assert.isTrue(yield* policy.shouldContactProvider(instanceId));

        yield* Scope.close(sessionScope, Exit.void);
        assert.isFalse(yield* policy.shouldContactProvider(instanceId));
      }).pipe(
        Effect.provide(
          BackgroundPolicy.layer.pipe(
            Layer.provide(
              Layer.merge(
                Layer.effect(HostPowerMonitor.HostPowerMonitor, HostPowerMonitor.make()),
                ServerSettings.layerTest(),
              ),
            ),
          ),
        ),
      ),
  );
});
