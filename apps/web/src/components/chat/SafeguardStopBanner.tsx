import { msg, T } from "gt-react";
import type { SafeguardStop } from "@t3tools/client-runtime/state/thread-safeguard-stop";
import { ShieldAlertIcon } from "lucide-react";

import type { MessageResolver } from "~/i18n/messages";
import { Button } from "../ui/button";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

/** Действие, недоступное треду, передаётся как null, и его кнопки нет. */
export function safeguardStopBannerItem(
  input: {
    readonly stop: SafeguardStop;
    readonly onEditMessage: (() => void) | null;
    readonly onEditInFork: (() => void) | null;
    readonly onSwitchModel: (() => void) | null;
  },
  resolve: MessageResolver,
): ComposerBannerStackItem {
  const { stop, onEditMessage, onEditInFork, onSwitchModel } = input;
  return {
    id: `safeguard-stop:${stop.runId}`,
    variant: "warning",
    group: "attention",
    icon: <ShieldAlertIcon />,
    title: resolve(msg("Stopped by Claude's safeguards")),
    ...(onEditMessage === null && onEditInFork === null
      ? { description: resolve(msg("Send a new message or switch to another model.")) }
      : {}),
    actions: (
      <>
        {onEditMessage === null ? null : (
          <Button size="xs" variant="ghost" onClick={onEditMessage}>
            <T>Edit message</T>
          </Button>
        )}
        {onEditInFork === null ? null : (
          <Button size="xs" variant="ghost" onClick={onEditInFork}>
            <T>Edit in a fork</T>
          </Button>
        )}
        {onSwitchModel === null ? null : (
          <Button size="xs" variant="ghost" onClick={onSwitchModel}>
            <T>Switch model</T>
          </Button>
        )}
      </>
    ),
  };
}
