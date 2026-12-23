import { type RunId, SAFEGUARD_STOPPED_ERROR_CODE, type ThreadId } from "@t3tools/contracts";
import {
  replaceComposerContextReferences,
  stripAttachmentOnlyBootstrapPrompt,
} from "@t3tools/shared/composerContextReferences";
import {
  latestExecutedRun,
  latestRootProviderFailure,
} from "@t3tools/shared/orchestrationV2ThreadError";

import type { ThreadStructure } from "./models.ts";
import { canForkFromRun } from "./threadWorkflows.ts";

export interface SafeguardStop {
  readonly runId: RunId;
  /** Сообщение, с которого начался остановленный ход; null, если ход начал не пользователь. */
  readonly message: ThreadStructure["messages"][number] | null;
  /** Последний ход до остановки, от которого можно форкнуть. */
  readonly forkFrom: { readonly sourceThreadId: ThreadId; readonly runId: RunId } | null;
}

/** Что предложить в треде, остановленном защитой Claude; null, если остановила не она. */
export function deriveSafeguardStop(
  projection: Pick<ThreadStructure, "thread" | "runs" | "turnItems" | "messages">,
): SafeguardStop | null {
  const wasStopped = (run: ThreadStructure["runs"][number]) =>
    latestRootProviderFailure(run, projection.turnItems)?.code === SAFEGUARD_STOPPED_ERROR_CODE;
  const stopped = latestExecutedRun(projection.runs);
  if (stopped === null || !wasStopped(stopped)) return null;
  const message = projection.messages.find((candidate) => candidate.id === stopped.userMessageId);
  const previous = latestExecutedRun(
    projection.runs.filter(
      (run) => run.id !== stopped.id && canForkFromRun(run) && !wasStopped(run),
    ),
  );
  const { forkedFrom } = projection.thread;
  return {
    runId: stopped.id,
    message: message?.createdBy === "user" ? message : null,
    forkFrom:
      previous !== null
        ? { sourceThreadId: previous.threadId, runId: previous.id }
        : // Первое сообщение форка: его история лежит в исходном треде.
          forkedFrom?.type === "run"
          ? { sourceThreadId: forkedFrom.threadId, runId: forkedFrom.runId }
          : null,
  };
}

/** Текст и упоминания отправленного сообщения для нового черновика; вложения не переносятся. */
export function messageDraftWithoutAttachments(message: ThreadStructure["messages"][number]) {
  const records = message.context?.records ?? [];
  const attachmentChips = new Set(
    records.flatMap((record) => ("attachmentId" in record ? [record.contextId] : [])),
  );
  return {
    text: replaceComposerContextReferences(
      stripAttachmentOnlyBootstrapPrompt(message.text),
      (reference) => (attachmentChips.has(reference.contextId) ? "" : reference.source),
    ).trim(),
    records: records.filter((record) => !("attachmentId" in record)),
  };
}

export type MessageDraft = ReturnType<typeof messageDraftWithoutAttachments>;
