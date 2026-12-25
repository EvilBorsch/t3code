import { StackActions, useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  deriveSafeguardStop,
  messageDraftWithoutAttachments,
  type SafeguardStop,
} from "@t3tools/client-runtime/state/thread-safeguard-stop";
import { isSafeguardStopped } from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";

import { AppText as Text } from "../../components/ui/AppText";
import { useQuietThreadStructure } from "../../state/use-thread-detail";
import type { ExistingThreadSettingsRouteParams } from "./ThreadSettingsSheet";
import { useForkFromRun } from "./useForkFromRun";

type SafeguardStopCardProps = {
  readonly thread: EnvironmentThreadShell;
  readonly environmentId: EnvironmentId;
  readonly draftKey: string;
  readonly canOperateThread: boolean;
  readonly onContinue: ((stop: SafeguardStop) => Promise<void>) | null;
};

export function SafeguardStopCard(props: SafeguardStopCardProps) {
  // На структуру треда подписывается только остановленный тред.
  return isSafeguardStopped(props.thread.runtime) ? <SafeguardStopCardContent {...props} /> : null;
}

function SafeguardStopCardContent(props: SafeguardStopCardProps) {
  const { thread, environmentId, draftKey, canOperateThread, onContinue } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const { fork, busy } = useForkFromRun(environmentId, thread.title);
  const [continuing, setContinuing] = useState(false);
  const structure = useQuietThreadStructure(scopeThreadRef(environmentId, thread.id));
  const stop = structure === null ? null : deriveSafeguardStop(structure.projection);
  if (stop === null) return null;
  const { message, forkFrom } = stop;
  const canEditInFork = canOperateThread && message !== null && forkFrom !== null;

  return (
    <View
      accessibilityRole="alert"
      className="mx-3 mb-2 gap-1 rounded-xl border border-warning-foreground/25 bg-screen p-3"
    >
      <Text className="text-sm font-t3-medium text-warning-foreground">
        <T>Stopped by Claude's safeguards</T>
      </Text>
      <Text className="text-sm text-foreground-muted">
        {message === null
          ? gt`Send a new message or switch to another model.`
          : canEditInFork && message.attachments.length > 0
            ? gt`Reword the message or switch to another model. The fork does not copy attachments.`
            : gt`Reword the message or switch to another model.`}
      </Text>
      {canOperateThread ? (
        // Отступы гасят высоту касания 44pt: ссылки стоят в 8pt под текстом.
        <View className="-mb-3 -mt-2 flex-row flex-wrap gap-x-4">
          {canEditInFork ? (
            <CardAction
              label={gt`Edit in a fork`}
              disabled={busy}
              onPress={() => fork({ ...forkFrom, draft: messageDraftWithoutAttachments(message) })}
            />
          ) : null}
          {onContinue === null ? null : (
            <CardAction
              label={gt`Continue on fallback model`}
              disabled={continuing}
              onPress={() => {
                setContinuing(true);
                void onContinue(stop).finally(() => setContinuing(false));
              }}
            />
          )}
          <CardAction
            label={gt`Switch model`}
            disabled={false}
            onPress={() => {
              void KeyboardController.dismiss();
              navigation.dispatch(
                StackActions.push("ThreadSettingsSheet", {
                  environmentId,
                  threadId: thread.id,
                  draftKey,
                } satisfies ExistingThreadSettingsRouteParams),
              );
            }}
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
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      hitSlop={{ left: 8, right: 8 }}
      onPress={props.onPress}
      className="min-h-11 justify-center active:opacity-70"
    >
      <Text
        className={
          props.disabled
            ? "text-sm font-t3-medium text-foreground-muted"
            : "text-sm font-t3-medium text-primary"
        }
      >
        {props.label}
      </Text>
    </Pressable>
  );
}
