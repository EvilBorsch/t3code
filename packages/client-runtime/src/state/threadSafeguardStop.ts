import type { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { SAFEGUARD_STOPPED_ERROR_CODE } from "@t3tools/contracts/orchestrationV2";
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
  /** Модель остановленного хода: в поле ввода к этому времени могли выбрать другую. */
  readonly modelSelection: ModelSelection;
  /** Последнее сообщение пользователя в остановленных подряд ходах; null, если его там нет. */
  readonly message: ThreadStructure["messages"][number] | null;
  /** Последний ход до остановки, от которого можно форкнуть. */
  readonly forkFrom: { readonly sourceThreadId: ThreadId; readonly runId: RunId } | null;
}

/** Что предложить в треде, остановленном защитой Claude; null, если остановила не она. */
export function deriveSafeguardStop(
  projection: Pick<ThreadStructure, "thread" | "runs" | "turnItems" | "messages">,
): SafeguardStop | null {
  const failureCode = (run: ThreadStructure["runs"][number]) =>
    latestRootProviderFailure(run, projection.turnItems)?.code;
  const stopped = latestExecutedRun(projection.runs);
  if (stopped === null || failureCode(stopped) !== SAFEGUARD_STOPPED_ERROR_CODE) return null;

  // После остановки тред могли разбудить фоновая задача или кнопка продолжения и получить тот же
  // отказ; у продолжения своё пустое сообщение, править нужно исходное.
  let message: SafeguardStop["message"] = null;
  let run: typeof stopped | null = stopped;
  let earlierRuns = projection.runs;
  while (run !== null && message === null && failureCode(run) === SAFEGUARD_STOPPED_ERROR_CODE) {
    const { id, userMessageId, manualContinuationOfRunId } = run;
    message =
      projection.messages.find(
        (candidate) =>
          candidate.id === userMessageId &&
          candidate.createdBy === "user" &&
          manualContinuationOfRunId === undefined,
      ) ?? null;
    earlierRuns = earlierRuns.filter((candidate) => candidate.id !== id);
    run = latestExecutedRun(earlierRuns);
  }

  const previous = latestExecutedRun(
    earlierRuns.filter((candidate) => {
      if (!canForkFromRun(candidate)) return false;
      if (candidate.status !== "failed") return true;
      // Ошибка вне загруженной истории могла быть такой же остановкой.
      const code = failureCode(candidate);
      return code !== undefined && code !== SAFEGUARD_STOPPED_ERROR_CODE;
    }),
  );
  const { forkedFrom } = projection.thread;
  return {
    runId: stopped.id,
    modelSelection: stopped.modelSelection,
    message,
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
