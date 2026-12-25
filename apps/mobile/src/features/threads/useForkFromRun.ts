import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import type { MessageDraft } from "@t3tools/client-runtime/state/thread-safeguard-stop";
import { type EnvironmentId, type RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { mergeComposerDraftContent } from "../../state/use-composer-drafts";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { waitForThreadShell, watchShownPage } from "./threadForkNavigation";

export function useForkFromRun(environmentId: EnvironmentId, sourceTitle: string) {
  const gt = useGT();
  const forkFromRun = useAtomCommand(threadEnvironment.forkFromRun, "fork from response");
  const selectDetail = useSelectWorkspaceDetail();
  const [busy, setBusy] = useState(false);
  const fork = ({
    sourceThreadId,
    runId,
    draft,
  }: {
    sourceThreadId: ThreadId;
    runId: RunId;
    /** Останется неотправленным в поле ввода форка. */
    draft?: MessageDraft;
  }) => {
    if (busy) return;
    const targetThreadId = ThreadId.make(uuidv4());
    const stillOnSourcePage = watchShownPage();
    setBusy(true);
    void Haptics.selectionAsync();
    void forkFromRun({
      environmentId,
      input: {
        sourceThreadId,
        targetThreadId,
        runId,
        title: gt`${{ title: sourceTitle }} fork`,
        creationSource: "mobile",
      },
    })
      .then(async (result) => {
        if (isAtomCommandInterrupted(result)) return;
        if (result._tag !== "Success") {
          Dialog.alert(
            gt`Could not confirm fork`,
            gt`Reconnect and check the thread list before trying again.`,
          );
          return;
        }
        if (draft !== undefined) {
          await mergeComposerDraftContent(scopedThreadKey(environmentId, targetThreadId), {
            text: draft.text,
            attachments: [],
            context: { version: 1, records: draft.records },
          });
        }
        const targetThreadReady = await waitForThreadShell(
          scopeThreadRef(environmentId, targetThreadId),
        );
        if (!targetThreadReady) {
          Dialog.alert(
            gt`Fork created`,
            gt`Its thread data did not reach this client. Reconnect and try opening it from the thread list.`,
          );
          return;
        }
        if (!stillOnSourcePage()) return;
        selectDetail({
          name: "Thread",
          params: { environmentId, threadId: targetThreadId },
        });
      })
      .finally(() => setBusy(false));
  };
  return { fork, busy };
}
