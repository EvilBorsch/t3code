import type { ServerProvider } from "@t3tools/contracts/server";
import { limitsNotice, resetCreditChoices } from "@t3tools/shared/usageLimitsCopy";
import { useGT, useMessages } from "gt-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { UsageRing } from "../chat/ProviderUsageMeter";
import { formatUsageReset, presentUsageWindows } from "../chat/ProviderUsageMeter.logic";
import { LimitWindows } from "../usage/UsageLimits";
import { SettingsSection } from "./settingsLayout";

// Строка лимитов аккаунта в списке провайдеров: кольцо и процент по каждому окну.
// Колонка списка узкая, поэтому время сброса целиком видно только в открытом провайдере.
export function ProviderUsageSummary({
  provider,
}: {
  readonly provider: ServerProvider | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  const windows = presentUsageWindows(provider?.usageLimits, nowMs);
  if (windows.length === 0) return null;
  return (
    <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
      {windows.map((window) => (
        <span key={window.id} className="inline-flex items-center gap-1">
          <UsageRing window={window} showBadge={false} className="size-3.5" />
          <span aria-hidden className="tabular-nums">
            {window.badge}{" "}
            <span className="font-medium text-foreground">{window.usedPercent}%</span>
          </span>
          <span className="sr-only">
            {window.title}, {gt`${{ used: window.usedPercent }}% used`},{" "}
            {formatUsageReset(window, nowMs, m, true)}
          </span>
        </span>
      ))}
    </span>
  );
}

// Секция лимитов в редакторе провайдера: полные полосы upstream-компонента
// или причина, по которой лимитов нет.
export function ProviderUsageLimitsSection({ provider }: { readonly provider: ServerProvider }) {
  const gt = useGT();
  const m = useMessages();
  const limits = provider.usageLimits;
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  if (!limits) return null;
  const notice = limitsNotice(limits, m);
  return (
    <SettingsSection title={gt`Usage limits`}>
      <div className="flex flex-col gap-2 px-3 py-3 sm:px-4">
        {notice ? (
          <span className="text-xs text-muted-foreground">{notice}</span>
        ) : (
          <LimitWindows driver={provider.driver} windows={limits.windows} now={nowMs} />
        )}
        {limits.resetCredits && limits.resetCredits.availableCount > 0
          ? resetCreditChoices(
              limits.resetCredits,
              { instanceId: provider.instanceId },
              nowMs,
              false,
              m,
            ).map((choice) => (
              <span key={choice.key} className="text-xs text-muted-foreground tabular-nums">
                {choice.summary}
              </span>
            ))
          : null}
      </div>
    </SettingsSection>
  );
}
