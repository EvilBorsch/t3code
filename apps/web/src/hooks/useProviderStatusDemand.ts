import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useEffect } from "react";

import { retainBackgroundScope } from "../lib/backgroundActivityReporter";

/** Пока страница показывает эти провайдеры, сервер может их проверять. */
export function useProviderStatusDemand(
  environmentId: EnvironmentId,
  instanceIds: ReadonlyArray<ProviderInstanceId>,
) {
  const key = instanceIds.join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- сообщает серверу, каких провайдеров показывает страница
  useEffect(() => {
    const releases = key
      .split("\n")
      .filter((instanceId) => instanceId !== "")
      .map((instanceId) =>
        retainBackgroundScope(environmentId, {
          type: "provider-status",
          instanceId: ProviderInstanceId.make(instanceId),
        }),
      );
    return () => {
      for (const release of releases) release();
    };
  }, [environmentId, key]);
}
