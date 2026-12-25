import type { ClientActivityReportInput } from "@t3tools/contracts/background";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import { makeBackgroundActivity } from "./backgroundActivity.ts";

it.effect("reports no provider-status scope until a screen retains one", () =>
  Effect.gen(function* () {
    const reports: Array<ClientActivityReportInput> = [];
    const environmentId = EnvironmentId.make("environment-provider-demand");
    const instanceId = ProviderInstanceId.make("claude");
    const supervisor = {
      target: { environmentId, label: "Provider demand" },
      session: yield* SubscriptionRef.make(
        Option.some({
          client: {
            [WS_METHODS.serverReportClientActivity]: (input: ClientActivityReportInput) =>
              Effect.sync(() => void reports.push(input)),
          },
        }),
      ),
    } as unknown as EnvironmentSupervisor.EnvironmentSupervisor["Service"];
    const registry = {
      entries: yield* SubscriptionRef.make(new Map([[environmentId, { enabled: true }]])),
      run: <A, E, R>(_environmentId: EnvironmentId, effect: Effect.Effect<A, E, R>) =>
        effect.pipe(Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor)),
    } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"];
    const activity = makeBackgroundActivity({
      clientKind: "mobile",
      clientId: Effect.succeed("mobile-device"),
      appState: { current: () => "active", onChange: () => () => {} },
    });

    yield* Layer.build(
      activity.layerReporter.pipe(
        Layer.provide(Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, registry)),
      ),
    );
    yield* TestClock.adjust("1 second");
    expect(reports.at(-1)?.scopes).toEqual([]);

    const release = activity.retainScope(environmentId, { type: "provider-status", instanceId });
    yield* TestClock.adjust("1 second");
    expect(reports.at(-1)?.scopes).toEqual([{ type: "provider-status", instanceId }]);

    release();
    yield* TestClock.adjust("1 second");
    expect(reports.at(-1)?.scopes).toEqual([]);
  }),
);
