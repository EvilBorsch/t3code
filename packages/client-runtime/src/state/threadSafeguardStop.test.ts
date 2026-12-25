import { SAFEGUARD_STOPPED_ERROR_CODE } from "@t3tools/contracts/orchestrationV2";
import { describe, expect, it } from "vite-plus/test";

import { v2Now } from "./orchestrationV2TestFixtures.ts";
import { deriveSafeguardStop } from "./threadSafeguardStop.ts";

type Projection = Parameters<typeof deriveSafeguardStop>[0];

/** Ходы по порядку: код ошибки, кто начал ход, продолжает ли он прошлый, загружена ли строка с ошибкой. */
function projection(
  outcomes: ReadonlyArray<{
    readonly failure?: string;
    readonly by?: "user" | "agent";
    readonly continuesPrevious?: boolean;
    readonly errorLoaded?: boolean;
  }>,
  forkedFrom: Projection["thread"]["forkedFrom"] = null,
): Projection {
  return {
    thread: { forkedFrom },
    runs: outcomes.map(({ failure, continuesPrevious }, index) => ({
      id: `run-${index}`,
      threadId: "thread",
      ordinal: index + 1,
      userMessageId: `message-${index}`,
      rootNodeId: `node-${index}`,
      status: failure === undefined ? "completed" : "failed",
      startedAt: v2Now,
      completedAt: v2Now,
      ...(continuesPrevious ? { manualContinuationOfRunId: `run-${index - 1}` } : {}),
    })),
    messages: outcomes.map(({ by = "user" }, index) => ({
      id: `message-${index}`,
      createdBy: by,
    })),
    turnItems: outcomes.flatMap(({ failure, errorLoaded = true }, index) =>
      failure === undefined || !errorLoaded
        ? []
        : [
            {
              type: "error",
              id: `error-${index}`,
              ordinal: index,
              runId: `run-${index}`,
              nodeId: `node-${index}`,
              status: "failed",
              updatedAt: v2Now,
              failure: { class: "provider_error", code: failure },
            },
          ],
    ),
  } as unknown as Projection;
}

const stopped = { failure: SAFEGUARD_STOPPED_ERROR_CODE };

describe("deriveSafeguardStop", () => {
  it.each([
    {
      name: "forks from the answer before the stopped message",
      input: projection([{}, stopped]),
      expected: { message: "message-1", forkFrom: { sourceThreadId: "thread", runId: "run-0" } },
    },
    {
      name: "skips earlier stops, whose messages would trip the safeguards again",
      input: projection([{}, stopped, stopped]),
      expected: { message: "message-2", forkFrom: { sourceThreadId: "thread", runId: "run-0" } },
    },
    {
      name: "forks a fork's first message from the source thread",
      input: projection([stopped], {
        type: "run",
        threadId: "source",
        runId: "source-run",
      } as Projection["thread"]["forkedFrom"]),
      expected: {
        message: "message-0",
        forkFrom: { sourceThreadId: "source", runId: "source-run" },
      },
    },
    {
      name: "keeps the user's message when a background wake was stopped after it",
      input: projection([{}, stopped, { ...stopped, by: "agent" }]),
      expected: { message: "message-1", forkFrom: { sourceThreadId: "thread", runId: "run-0" } },
    },
    {
      name: "keeps the user's message when the continued turn was stopped too",
      input: projection([{}, stopped, { ...stopped, continuesPrevious: true }]),
      expected: { message: "message-1", forkFrom: { sourceThreadId: "thread", runId: "run-0" } },
    },
    {
      name: "forks before a failed turn whose error is outside the loaded history",
      input: projection([{}, { ...stopped, errorLoaded: false }, stopped]),
      expected: { message: "message-2", forkFrom: { sourceThreadId: "thread", runId: "run-0" } },
    },
    {
      name: "has nothing to reword when background work started the turn",
      input: projection([{}, { ...stopped, by: "agent" }]),
      expected: { message: undefined, forkFrom: { sourceThreadId: "thread", runId: "run-0" } },
    },
  ])("$name", ({ input, expected }) => {
    const stop = deriveSafeguardStop(input);
    expect(stop?.message?.id).toBe(expected.message);
    expect(stop?.forkFrom).toEqual(expected.forkFrom);
  });

  it("ends once a later turn ran or the turn failed for another reason", () => {
    expect(deriveSafeguardStop(projection([stopped, {}]))).toBeNull();
    expect(deriveSafeguardStop(projection([{ failure: "api_error" }]))).toBeNull();
  });
});
