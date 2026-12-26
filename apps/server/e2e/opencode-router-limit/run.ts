#!/usr/bin/env node
// E2E: у 9router кончился лимит. Настоящие сервер T3 и OpenCode 2.x на временных базах, роутер подставной.
// Запуск и описание сценариев: README.md рядом.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { encodeJson, report, runE2e, startServer, statuses } from "../harness.ts";
import { startRouter, type Step, WORK_COMMAND } from "./router.ts";

interface Scenario {
  readonly name: string;
  readonly plan: ReadonlyArray<Step>;
  readonly stopAtLimit?: true;
  /** Идёт больше получаса, поэтому запускается только по имени. */
  readonly onRequest?: true;
  /** Сколько ждать `runs`: лимиты из плана проходят в реальном времени. */
  readonly timeout: Duration.Input;
  readonly runs: ReadonlyArray<string>;
  /** Класс последней ошибки в треде. */
  readonly error: string | null;
  /** Тред ждёт сброса, и время совпадает с временем роутера. */
  readonly resumesAtReset: boolean;
  readonly requests: ReadonlyArray<string>;
}

const SCENARIOS: ReadonlyArray<Scenario> = [
  {
    name: "long-limit",
    plan: [{ type: "work" }, { type: "limit", seconds: 30 * 60 }],
    timeout: "40 seconds",
    runs: ["failed"],
    error: "usage_limit",
    resumesAtReset: true,
    requests: ["user: work", "user: limit"],
  },
  {
    name: "limit-after-limit",
    plan: [
      { type: "work" },
      { type: "limit", seconds: 100, combo: true },
      { type: "work" },
      { type: "limit", seconds: 100, combo: true },
      { type: "answer" },
    ],
    timeout: "5 minutes",
    runs: ["failed", "failed", "completed"],
    error: "usage_limit",
    resumesAtReset: false,
    requests: [
      "user: work",
      "user: limit",
      "continue: work",
      "continue: limit",
      "continue: answer",
    ],
  },
  {
    // 9router называет срок не больше 30 минут, даже если до настоящего сброса часы.
    name: "limit-still-there",
    plan: [
      { type: "work" },
      { type: "limit", seconds: 100, combo: true },
      { type: "limit", seconds: 100, combo: true },
      { type: "answer" },
    ],
    timeout: "5 minutes",
    runs: ["failed", "failed", "completed"],
    error: "usage_limit",
    resumesAtReset: false,
    requests: ["user: work", "user: limit", "continue: limit", "continue: answer"],
  },
  {
    name: "short-limit",
    plan: [{ type: "work" }, { type: "limit", seconds: 20 }, { type: "answer" }],
    timeout: "60 seconds",
    runs: ["completed"],
    error: "usage_limit",
    resumesAtReset: false,
    requests: ["user: work", "user: limit", "user: answer"],
  },
  {
    name: "stopped-by-user",
    plan: [{ type: "work" }, { type: "limit", seconds: 40 }, { type: "answer" }],
    stopAtLimit: true,
    timeout: "60 seconds",
    runs: ["interrupted"],
    error: "usage_limit",
    resumesAtReset: false,
    requests: ["user: work", "user: limit"],
  },
  {
    name: "not-a-limit",
    plan: [
      { type: "work" },
      {
        type: "error",
        message: "[401]: Provided authentication token is expired (reset after 2m)",
      },
    ],
    timeout: "3 minutes",
    runs: ["failed"],
    error: "provider_error",
    resumesAtReset: false,
    requests: ["user: work", "user: error"],
  },
  {
    // Дольше 15 минут OpenCode между повторами не ждёт, поэтому 16 минут пережидает уже T3.
    name: "long-limit-after-long-limit",
    onRequest: true,
    plan: [
      { type: "work" },
      { type: "limit", seconds: 16 * 60 },
      { type: "work" },
      { type: "limit", seconds: 16 * 60 },
      { type: "answer" },
    ],
    timeout: "34 minutes",
    runs: ["failed", "failed", "completed"],
    error: "usage_limit",
    resumesAtReset: false,
    requests: [
      "user: work",
      "user: limit",
      "continue: work",
      "continue: limit",
      "continue: answer",
    ],
  },
];

const modelOf = (scenario: Scenario) => `codex/${scenario.name}`;
// Столько после ожидаемого итога тред должен простоять без новых ходов.
const QUIET = "8 seconds";

const play = Effect.fn("e2e.play")(function* (
  scenario: Scenario,
  server: Effect.Success<ReturnType<typeof startServer>>,
  router: Effect.Success<ReturnType<typeof startRouter>>,
) {
  const model = modelOf(scenario);
  const thread = yield* server.startThread(
    scenario.name,
    "Run the tests and fix what fails",
    `9router/${model}`,
  );
  if (scenario.stopAtLimit) {
    yield* thread.until(
      ({ turnItems }) => turnItems.some((item) => item.type === "error"),
      scenario.timeout,
    );
    yield* thread.stop;
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    yield* Effect.sleep(Duration.millis((router.limitedUntil(model) ?? now) - now));
  }
  yield* thread.until(
    (projection) => String(statuses(projection)) === String(scenario.runs),
    scenario.timeout,
  );
  yield* Effect.sleep(QUIET);
  const { runs, turnItems, thread: state } = yield* thread.read;
  const failure = turnItems.flatMap((item) => (item.type === "error" ? [item.failure] : [])).at(-1);
  const recovery = state.limitRecovery;
  const drift = Date.parse(recovery?.resetAt ?? "") - (router.limitedUntil(model) ?? 0);
  return yield* report(
    scenario.name,
    {
      runs: scenario.runs,
      commands: scenario.plan.filter((step) => step.type === "work").length,
      error: scenario.error,
      resumesAtReset: scenario.resumesAtReset,
      requests: scenario.requests,
    },
    {
      runs: statuses({ runs }),
      commands: turnItems.filter(
        (item) => item.type === "command_execution" && item.input === WORK_COMMAND,
      ).length,
      error: failure?.class ?? null,
      resumesAtReset: recovery?.autoResume === true && Math.abs(drift) < 3_000,
      requests: router.log(model),
    },
  );
});

runE2e("t3-opencode-router-limit-", (root) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const host = yield* HostProcess.Environment;
    const names = process.argv.slice(2);
    const scenarios = SCENARIOS.filter(({ name, onRequest }) =>
      names.length > 0 ? names.includes(name) : !onRequest,
    );
    const router = yield* startRouter(
      new Map(scenarios.map((scenario) => [modelOf(scenario), scenario.plan])),
    );
    const config = path.join(root, "home/.config/opencode");
    yield* fs.makeDirectory(config, { recursive: true });
    yield* fs.writeFileString(
      path.join(config, "opencode.json"),
      yield* encodeJson({
        autoupdate: false,
        providers: {
          "9router": {
            package: "aisdk:@ai-sdk/openai-compatible",
            settings: { baseURL: router.url, apiKey: "e2e" },
            models: Object.fromEntries(
              scenarios.map((scenario) => [
                modelOf(scenario),
                {
                  capabilities: { tools: true, input: ["text"], output: ["text"] },
                  limit: { context: 200_000, output: 32_000 },
                },
              ]),
            ),
          },
        },
      }),
    );
    const server = yield* startServer(root, {
      driver: "opencode",
      model: `9router/${modelOf(scenarios[0]!)}`,
      binaryPath: host.OPENCODE_BIN ?? "opencode",
    });
    return yield* Effect.forEach(scenarios, (scenario) => play(scenario, server, router), {
      concurrency: "unbounded",
    });
  }),
);
