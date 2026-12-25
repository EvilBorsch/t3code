import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  deriveSafeguardStop,
  messageDraftWithoutAttachments,
  type SafeguardStop,
} from "@t3tools/client-runtime/state/thread-safeguard-stop";
import { isSafeguardStopped } from "@t3tools/client-runtime/state/thread-status";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { environmentThreadDetails } from "../../state/threads.ts";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { openModelPicker } from "../modelPicker/ModelPicker.tsx";
import { useForkFromRun } from "./ForkButton.tsx";

/** SafeguardStopCard из apps/mobile: что делать, когда тред остановила защита Claude. */
export function SafeguardStopCard(props: {
  readonly thread: Pick<EnvironmentThreadShell, "runtime">;
  readonly threadRef: ScopedThreadRef;
  readonly canOperate: boolean;
  readonly onContinue: ((stop: SafeguardStop) => Promise<void>) | null;
}) {
  // На структуру треда подписывается только остановленный тред.
  return isSafeguardStopped(props.thread.runtime) ? (
    <SafeguardStopCardContent
      threadRef={props.threadRef}
      canOperate={props.canOperate}
      onContinue={props.onContinue}
    />
  ) : null;
}

function SafeguardStopCardContent(props: {
  readonly threadRef: ScopedThreadRef;
  readonly canOperate: boolean;
  readonly onContinue: ((stop: SafeguardStop) => Promise<void>) | null;
}) {
  const { threadRef, canOperate, onContinue } = props;
  const theme = useTheme();
  const m = useMessages();
  const { fork, busy } = useForkFromRun(threadRef);
  const [continuing, setContinuing] = useState(false);
  const structure = useAtomValue(environmentThreadDetails.quietThreadAtom(threadRef));
  const stop = structure === null ? null : deriveSafeguardStop(structure.projection);
  if (stop === null) return null;
  const { message, forkFrom } = stop;
  const canEditInFork = canOperate && message !== null && forkFrom !== null;

  return (
    <View
      layout={{ gap: 4, padding: 12, borderWidth: 1 }}
      style={{
        background: theme.screen,
        borderColor: `${theme.warningForeground}40`,
        cornerRadius: 12,
      }}
    >
      <Text fontSize={14} fontWeight="medium" color={theme.warningForeground}>
        {m(msg("Stopped by Claude's safeguards"))}
      </Text>
      <Text fontSize={14} color={theme.muted}>
        {message === null
          ? m(msg("Send a new message or switch to another model."))
          : canEditInFork && message.attachments.length > 0
            ? m(
                msg(
                  "Reword the message or switch to another model. The fork does not copy attachments.",
                ),
              )
            : m(msg("Reword the message or switch to another model."))}
      </Text>
      {canOperate ? (
        // Отступы гасят высоту касания 44pt: ссылки стоят в 8pt под текстом.
        <View
          layout={{
            flexDirection: "row",
            flexWrap: "wrap",
            columnGap: 16,
            marginTop: -8,
            marginBottom: -12,
          }}
        >
          {canEditInFork ? (
            <CardAction
              label={m(msg("Edit in a fork"))}
              disabled={busy}
              onPress={() =>
                void fork({ ...forkFrom, draft: messageDraftWithoutAttachments(message) })
              }
            />
          ) : null}
          {onContinue === null ? null : (
            <CardAction
              label={m(msg("Continue on fallback model"))}
              disabled={continuing}
              onPress={() => {
                setContinuing(true);
                void onContinue(stop).finally(() => setContinuing(false));
              }}
            />
          )}
          <CardAction
            label={m(msg("Switch model"))}
            disabled={false}
            onPress={() => openModelPicker(threadRef)}
          />
        </View>
      ) : null}
    </View>
  );
}

function CardAction(props: {
  readonly label: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.disabled}
      layout={{ minHeight: 44, justifyContent: "center" }}
    >
      <Text fontSize={14} fontWeight="medium" color={props.disabled ? theme.muted : theme.primary}>
        {props.label}
      </Text>
    </Pressable>
  );
}
