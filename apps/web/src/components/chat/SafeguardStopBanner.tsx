import { msg, T } from "gt-react";
import type { SafeguardStop } from "@t3tools/client-runtime/state/thread-safeguard-stop";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { ShieldAlertIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import type { MessageResolver } from "~/i18n/messages";
import {
  deriveRevertTurnCountByUserMessageId,
  deriveTimelineEntriesFromVisibleTurnItems,
} from "../../session-logic";
import { useTimelineVisibleTurnItems } from "../../state/entities";
import { Button } from "../ui/button";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

interface EditMessageAction {
  readonly threadRef: ScopedThreadRef | null;
  readonly messageId: MessageId;
  readonly checkpoints: Omit<
    Parameters<typeof deriveRevertTurnCountByUserMessageId>[0],
    "timelineEntries" | "unsettledRunId"
  >;
  readonly onEdit: (turnCount: number, messageId: MessageId) => void;
}

/** Действие, недоступное треду, передаётся как null, и его кнопки нет. */
export function safeguardStopBannerItem(
  input: {
    readonly stop: SafeguardStop;
    readonly editMessage: EditMessageAction | null;
    readonly onEditInFork: (() => Promise<void>) | null;
    readonly onContinue: (() => Promise<void>) | null;
    readonly onSwitchModel: (() => void) | null;
  },
  resolve: MessageResolver,
): ComposerBannerStackItem {
  const { stop, editMessage, onEditInFork, onContinue, onSwitchModel } = input;
  return {
    id: `safeguard-stop:${stop.runId}`,
    variant: "warning",
    group: "attention",
    icon: <ShieldAlertIcon />,
    title: resolve(msg("Stopped by Claude's safeguards")),
    ...(editMessage === null && onEditInFork === null
      ? { description: resolve(msg("Send a new message or switch to another model.")) }
      : {}),
    actions: (
      <>
        {editMessage === null ? null : <EditMessageButton {...editMessage} />}
        {onEditInFork === null ? null : (
          <PendingActionButton onAction={onEditInFork}>
            <T>Edit in a fork</T>
          </PendingActionButton>
        )}
        {onContinue === null ? null : (
          <PendingActionButton onAction={onContinue}>
            <T>Continue on fallback model</T>
          </PendingActionButton>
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

function EditMessageButton({ threadRef, messageId, checkpoints, onEdit }: EditMessageAction) {
  // Ход фоновой задачи виден только по полным строкам ленты; без них откат уйдёт на ход дальше.
  const visibleTurnItems = useTimelineVisibleTurnItems(threadRef);
  const turnCount = deriveRevertTurnCountByUserMessageId({
    ...checkpoints,
    timelineEntries: deriveTimelineEntriesFromVisibleTurnItems({
      visibleTurnItems,
      optimisticMessages: [],
    }),
  }).get(messageId);
  if (turnCount === undefined) return null;
  return (
    <Button size="xs" variant="ghost" onClick={() => onEdit(turnCount, messageId)}>
      <T>Edit message</T>
    </Button>
  );
}

/** Не даёт запустить действие второй раз, пока идёт первое. */
function PendingActionButton(props: {
  readonly onAction: () => Promise<void>;
  readonly children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="xs"
      variant="ghost"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void props.onAction().finally(() => setBusy(false));
      }}
    >
      {props.children}
    </Button>
  );
}
