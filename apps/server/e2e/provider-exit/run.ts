#!/usr/bin/env node
// E2E: процесс agy умирает посреди хода. Настоящий сервер T3 на временной базе, подставной agy.
// Запуск и описание сценариев: README.md рядом.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_VERSION,
  ORCHESTRATION_PROTOCOL_VERSION_TEXT,
} from "@t3tools/contracts/environment";
import { EnvironmentHttpApi } from "@t3tools/contracts/environmentHttp";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { WsRpcGroup } from "@t3tools/contracts/rpc";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NetService from "@t3tools/shared/Net";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Redacted from "effect/Redacted";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";

import { run } from "../../../../scripts/scenarios/shell.ts";

class E2eError extends Schema.TaggedError<E2eError>()("E2eError", { message: Schema.String }) {}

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

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodeStarted = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ threadId: ThreadId })),
);

const statuses = (projection: OrchestrationV2ThreadProjection) =>
  projection.runs.toSorted((a, b) => a.ordinal - b.ordinal).map((run) => run.status);
const lastError = (projection: OrchestrationV2ThreadProjection) => {
  const item = projection.turnItems.findLast((candidate) => candidate.type === "error");
  return item?.type === "error" ? `${item.failure.code}: ${item.failure.message}` : null;
};

const startServer = Effect.fn("e2e.startServer")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const node = yield* HostProcess.ExecutablePath;
  const host = yield* HostProcess.Environment;
  const serverDir = yield* path.fromFileUrl(new URL("../..", import.meta.url));
  const baseDir = path.join(root, "t3");
  const agy = path.join(root, "agy");
  yield* fs.makeDirectory(path.join(baseDir, "userdata"), { recursive: true });
  yield* fs.makeDirectory(path.join(root, "home"));
  yield* fs.writeFileString(
    agy,
    `#!/bin/sh\nexec "${node}" "${path.join(serverDir, "e2e/provider-exit/fake-agy.ts")}" "$@"\n`,
  );
  yield* fs.chmod(agy, 0o755);
  // Остальные провайдеры выключены: прогон не должен дойти до настоящих моделей.
  const off = ["codex", "claudeAgent", "cursor", "githubCopilot", "muse", "pi", "opencode"];
  yield* fs.writeFileString(
    path.join(baseDir, "userdata/settings.json"),
    yield* encodeJson({
      defaultModelSelection: { instanceId: "antigravity", model: "gemini-test-low" },
      providerInstances: {
        ...Object.fromEntries(off.map((driver) => [driver, { driver, enabled: false }])),
        antigravity: { driver: "antigravity", enabled: true, config: { binaryPath: agy } },
      },
    }),
  );
  const env = { PATH: host.PATH, HOME: path.join(root, "home"), OTEL_SDK_DISABLED: "true" };
  const port = yield* (yield* NetService.NetService).reserveLoopbackPort();
  yield* spawner.spawn(
    ChildProcess.make(
      node,
      [
        "src/bin.ts",
        "serve",
        "--base-dir",
        baseDir,
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        root,
      ],
      {
        cwd: serverDir,
        env,
        extendEnv: false,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
        forceKillAfter: "10 seconds",
      },
    ),
  );
  yield* fs.exists(path.join(baseDir, "userdata/server-runtime.json")).pipe(
    Effect.filterOrFail(
      (exists) => exists,
      () => new E2eError({ message: "Сервер T3 не запустился" }),
    ),
    Effect.retry({ schedule: Schedule.spaced("100 millis"), times: 600 }),
  );
  const cli = (args: ReadonlyArray<string>) =>
    run(node, ["src/bin.ts", ...args, "--base-dir", baseDir], { cwd: serverDir, env });
  return { cli, origin: `http://127.0.0.1:${port}` };
});

const connect = Effect.fn("e2e.connect")(function* (
  server: Effect.Success<ReturnType<typeof startServer>>,
) {
  const issued = yield* server.cli(["auth", "session", "issue", "--token-only", "--label", "e2e"]);
  const headers = { authorization: `Bearer ${issued.stdout.trim()}` };
  const http = yield* HttpApiClient.make(EnvironmentHttpApi, { baseUrl: server.origin });
  const { ticket } = yield* http.auth.webSocketTicket({ headers });
  const protocol = yield* Layer.build(
    RpcClient.layerProtocolSocket().pipe(
      Layer.provide(
        Socket.layerWebSocket(
          `${server.origin.replace("http", "ws")}/ws?orchestrationProtocol=${ORCHESTRATION_PROTOCOL_VERSION}&wsTicket=${encodeURIComponent(Redacted.value(ticket))}`,
        ),
      ),
      Layer.provide(NodeSocket.layerWebSocketConstructor),
      Layer.provide(RpcSerialization.layerJson),
    ),
  );
  const rpc = yield* RpcClient.make(WsRpcGroup).pipe(Effect.provideContext(protocol));
  const read = (threadId: ThreadId) =>
    http.orchestration
      .threadSnapshot({
        headers: {
          ...headers,
          [ORCHESTRATION_PROTOCOL_HEADER]: ORCHESTRATION_PROTOCOL_VERSION_TEXT,
        },
        params: { threadId },
      })
      .pipe(Effect.map((snapshot) => snapshot.projection));
  return { rpc, read };
});

const play = Effect.fn("e2e.play")(function* (
  scenario: Scenario,
  root: string,
  server: Effect.Success<ReturnType<typeof startServer>>,
  { rpc, read }: Effect.Success<ReturnType<typeof connect>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const project = path.join(root, scenario.name);
  yield* fs.makeDirectory(project);
  yield* fs.writeFileString(path.join(project, ".fake-agy-plan"), scenario.plan.join("\n"));
  yield* server.cli(["project", "add", project]);
  const started = yield* server.cli([
    "thread",
    "start",
    project,
    "Run the tests and fix what fails",
    "--title",
    scenario.name,
    "--provider",
    "antigravity",
    "--model",
    "gemini-test-low",
    "--json",
  ]);
  const { threadId } = yield* decodeStarted(started.stdout);
  const until = (done: (projection: OrchestrationV2ThreadProjection) => boolean) =>
    read(threadId).pipe(
      Effect.repeat({ schedule: Schedule.spaced("200 millis"), until: done }),
      Effect.timeoutOption("40 seconds"),
    );
  if (scenario.stop) {
    yield* until((projection) =>
      projection.turnItems.some((item) => item.type === "command_execution"),
    );
    const { runs } = yield* read(threadId);
    yield* rpc["orchestration.dispatchCommand"]({
      type: "run.interrupt",
      commandId: CommandId.make(`command:e2e-stop:${threadId}`),
      threadId,
      runId: runs[0]!.id,
      holdQueue: true,
    });
  }
  yield* until((projection) => String(statuses(projection)) === String(scenario.runs));
  yield* Effect.sleep(QUIET);
  const projection = yield* read(threadId);
  const prompts = yield* fs
    .readFileString(path.join(project, ".fake-agy-prompts"))
    .pipe(Effect.orElseSucceed(() => ""));
  const actual = {
    runs: statuses(projection),
    error: lastError(projection),
    prompts: prompts
      .trim()
      .split("\n")
      .map((line) => (line.includes("Continue where you left off") ? "continue" : "user")),
    notices: projection.turnItems.flatMap((item) =>
      item.type === "notification" ? [item.summary] : [],
    ),
  };
  const continued = scenario.runs.length - 1;
  const expected = {
    runs: scenario.runs,
    error: scenario.error,
    prompts: ["user", ...Array.from({ length: continued }, () => "continue")],
    notices: Array.from(
      { length: continued },
      () => "The agent runtime exited and T3 Code resumed this turn",
    ),
  };
  const passed = (yield* encodeJson(actual)) === (yield* encodeJson(expected));
  yield* Console.log(
    `${passed ? "PASSED" : "FAILED"} ${scenario.name}\n  expected ${yield* encodeJson(expected)}\n  actual   ${yield* encodeJson(actual)}`,
  );
  return passed;
});

const main = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const temporary = { prefix: "t3-provider-exit-" };
  const keep = (yield* HostProcess.Environment).T3_E2E_KEEP === "1";
  const root = yield* fs.realPath(
    yield* keep ? fs.makeTempDirectory(temporary) : fs.makeTempDirectoryScoped(temporary),
  );
  if (keep) yield* Console.log(`Данные прогона останутся в ${root}`);
  const server = yield* startServer(root);
  const client = yield* connect(server);
  const passed = yield* Effect.forEach(
    SCENARIOS,
    (scenario) => play(scenario, root, server, client),
    { concurrency: "unbounded" },
  );
  if (passed.includes(false)) return yield* new E2eError({ message: "Есть упавшие сценарии" });
});

NodeRuntime.runMain(
  main.pipe(
    Effect.scoped,
    Effect.provide([NodeServices.layer, NetService.layer, FetchHttpClient.layer]),
  ),
);
