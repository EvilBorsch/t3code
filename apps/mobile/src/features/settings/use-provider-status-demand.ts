import { useIsFocused } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useEffect } from "react";

import { retainMobileBackgroundScope } from "../../connection/background-activity";

/** Пока экран в фокусе и показывает эти провайдеры, сервер может их проверять. */
export function useProviderStatusDemand(
  environmentId: EnvironmentId,
  instanceIds: ReadonlyArray<ProviderInstanceId>,
) {
  const focused = useIsFocused();
  const key = focused ? instanceIds.join("\n") : "";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- сообщает серверу, каких провайдеров показывает экран
  useEffect(() => {
    const releases = key
      .split("\n")
      .filter((instanceId) => instanceId !== "")
      .map((instanceId) =>
        retainMobileBackgroundScope(environmentId, {
          type: "provider-status",
          instanceId: ProviderInstanceId.make(instanceId),
        }),
      );
    return () => {
      for (const release of releases) release();
    };
  }, [environmentId, key]);
}
