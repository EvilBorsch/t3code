#!/usr/bin/env node
// E2E: процесс agy умирает посреди хода. Настоящий сервер T3 на временной базе, подставной agy.
// Запуск и описание сценариев: README.md рядом.
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { report, runE2e, startServer, statuses } from "../harness.ts";

interface Scenario {
  readonly name: string;
  /** По шагу на каждый запрос к agy; дальше он отвечает как обычно. */
  readonly plan: ReadonlyArray<"lose-stdin" | "fill-disk" | "hang">;
  readonly stop?: true;
  readonly runs: ReadonlyArray<string>;
  readonly error: string | null;
}

const LOST_STDIN =
  "process_exited: Antigravity stopped unexpectedly: read /dev/stdin: bad file descriptor. Retry the turn to continue.";

const SCENARIOS: ReadonlyArray<Scenario> = [
  {
    name: "one-crash",
    plan: ["lose-stdin"],
    runs: ["failed", "completed"],
    error: LOST_STDIN,
  },
  {
    name: "crash-loop",
    plan: Array.from({ length: 10 }, () => "lose-stdin" as const),
    runs: ["failed", "failed", "failed", "failed"],
    error: LOST_STDIN,
  },
  { name: "stopped-by-user", plan: ["hang"], stop: true, runs: ["interrupted"], error: null },
  {
    name: "disk-full",
    plan: ["fill-disk"],
    runs: ["failed"],
    error:
      "provider_storage_full: Antigravity could not save the turn because its disk or database was full. Check free space on the machine running T3 Code before retrying.",
  },
];

// Столько после ожидаемого итога тред должен простоять без новых ходов.
const QUIET = "8 seconds";

const lastError = (projection: OrchestrationV2ThreadProjection) => {
  const item = projection.turnItems.findLast((candidate) => candidate.type === "error");
  return item?.type === "error" ? `${item.failure.code}: ${item.failure.message}` : null;
};

const play = Effect.fn("e2e.play")(function* (
  scenario: Scenario,
  root: string,
  server: Effect.Success<ReturnType<typeof startServer>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const project = path.join(root, scenario.name);
  yield* fs.makeDirectory(project);
  yield* fs.writeFileString(path.join(project, ".fake-agy-plan"), scenario.plan.join("\n"));
  const thread = yield* server.startThread(scenario.name, "Run the tests and fix what fails");
  if (scenario.stop) {
    yield* thread.until(
      ({ turnItems }) => turnItems.some((item) => item.type === "command_execution"),
      "40 seconds",
    );
    yield* thread.stop;
  }
  yield* thread.until(
    (projection) => String(statuses(projection)) === String(scenario.runs),
    "40 seconds",
  );
  yield* Effect.sleep(QUIET);
  const projection = yield* thread.read;
  const prompts = yield* fs
    .readFileString(path.join(project, ".fake-agy-prompts"))
    .pipe(Effect.orElseSucceed(() => ""));
  const continued = scenario.runs.length - 1;
  return yield* report(
    scenario.name,
    {
      runs: scenario.runs,
      error: scenario.error,
      prompts: ["user", ...Array.from({ length: continued }, () => "continue")],
      notices: Array.from(
        { length: continued },
        () => "The agent runtime exited and T3 Code resumed this turn",
      ),
    },
    {
      runs: statuses(projection),
      error: lastError(projection),
      prompts: prompts
        .trim()
        .split("\n")
        .map((line) => (line.includes("Continue where you left off") ? "continue" : "user")),
      notices: projection.turnItems.flatMap((item) =>
        item.type === "notification" ? [item.summary] : [],
      ),
    },
  );
});

runE2e("t3-provider-exit-", (root) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const node = yield* HostProcess.ExecutablePath;
    const fakeAgy = yield* path.fromFileUrl(new URL("fake-agy.ts", import.meta.url));
    const binaryPath = path.join(root, "agy");
    yield* fs.writeFileString(binaryPath, `#!/bin/sh\nexec "${node}" "${fakeAgy}" "$@"\n`);
    yield* fs.chmod(binaryPath, 0o755);
    const server = yield* startServer(root, {
      driver: "antigravity",
      model: "gemini-test-low",
      binaryPath,
    });
    return yield* Effect.forEach(SCENARIOS, (scenario) => play(scenario, root, server), {
      concurrency: "unbounded",
    });
  }),
);
