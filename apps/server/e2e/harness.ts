// Общее для e2e-прогонов: настоящий сервер T3 на временной базе, клиент к нему и отчёт по сценариям.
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
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as HttpClient from "effect/http/HttpClient";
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
import type * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";

import { run } from "../../../scripts/scenarios/shell.ts";

export class E2eError extends Schema.TaggedError<E2eError>()("E2eError", {
  message: Schema.String,
}) {}

export const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodeStarted = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ threadId: ThreadId })),
);

export const statuses = ({ runs }: Pick<OrchestrationV2ThreadProjection, "runs">) =>
  runs.toSorted((a, b) => a.ordinal - b.ordinal).map((run) => run.status);

interface Provider {
  readonly driver: string;
  readonly model: string;
  readonly binaryPath: string;
}

const DRIVERS = [
  "antigravity",
  "claudeAgent",
  "codex",
  "cursor",
  "githubCopilot",
  "muse",
  "opencode",
  "pi",
];

/** Настройки сервера, при которых прогон не дойдёт до настоящих моделей. */
export const disabledProviders = Object.fromEntries(
  DRIVERS.map((name) => [name, { driver: name, enabled: false }]),
);

/** HTTP- и WebSocket-клиент к серверу по адресу `origin`. */
export const connect = Effect.fn("e2e.connect")(function* (origin: string, token: string) {
  const headers = { authorization: `Bearer ${token}` };
  const http = yield* HttpApiClient.make(EnvironmentHttpApi, { baseUrl: origin });
  const { ticket } = yield* http.auth.webSocketTicket({ headers });
  const protocol = yield* Layer.build(
    RpcClient.layerProtocolSocket().pipe(
      Layer.provide(
        Socket.layerWebSocket(
          `${origin.replace("http", "ws")}/ws?orchestrationProtocol=${ORCHESTRATION_PROTOCOL_VERSION}&wsTicket=${encodeURIComponent(Redacted.value(ticket))}`,
        ),
      ),
      Layer.provide(NodeSocket.layerWebSocketConstructor),
      Layer.provide(RpcSerialization.layerJson),
    ),
  );
  const rpc = yield* RpcClient.make(WsRpcGroup).pipe(Effect.provideContext(protocol));
  return { headers, http, rpc };
});

/** Сервер на базе `<root>/t3` с домашней папкой `<root>/home` и единственным провайдером. */
export const startServer = Effect.fn("e2e.startServer")(function* (
  root: string,
  { driver, model, binaryPath }: Provider,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const node = yield* HostProcess.ExecutablePath;
  const host = yield* HostProcess.Environment;
  const serverDir = yield* path.fromFileUrl(new URL("..", import.meta.url));
  const baseDir = path.join(root, "t3");
  yield* fs.makeDirectory(path.join(baseDir, "userdata"), { recursive: true });
  yield* fs.makeDirectory(path.join(root, "home"), { recursive: true });
  yield* fs.writeFileString(
    path.join(baseDir, "userdata/settings.json"),
    yield* encodeJson({
      defaultModelSelection: { instanceId: driver, model },
      providerInstances: {
        ...disabledProviders,
        [driver]: { driver, enabled: true, config: { binaryPath } },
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
  const issued = yield* cli(["auth", "session", "issue", "--token-only", "--label", "e2e"]);
  const { headers, http, rpc } = yield* connect(`http://127.0.0.1:${port}`, issued.stdout.trim());

  /** Новый проект в папке `<root>/<title>` и тред в нём. */
  const startThread = Effect.fn("e2e.startThread")(function* (
    title: string,
    prompt: string,
    threadModel = model,
  ) {
    const project = path.join(root, title);
    yield* fs.makeDirectory(project, { recursive: true });
    yield* cli(["project", "add", project]);
    const started = yield* cli([
      "thread",
      "start",
      project,
      prompt,
      "--title",
      title,
      "--provider",
      driver,
      "--model",
      threadModel,
      "--json",
    ]);
    const { threadId } = yield* decodeStarted(started.stdout);
    const read = http.orchestration
      .threadSnapshot({
        headers: {
          ...headers,
          [ORCHESTRATION_PROTOCOL_HEADER]: ORCHESTRATION_PROTOCOL_VERSION_TEXT,
        },
        params: { threadId },
      })
      .pipe(Effect.map((snapshot) => snapshot.projection));
    const until = (
      done: (projection: OrchestrationV2ThreadProjection) => boolean,
      timeout: Duration.Input,
    ) =>
      read.pipe(
        Effect.repeat({ schedule: Schedule.spaced("200 millis"), until: done }),
        Effect.timeoutOption(timeout),
      );
    const stop = Effect.gen(function* () {
      const { runs } = yield* read;
      yield* rpc["orchestration.dispatchCommand"]({
        type: "run.interrupt",
        commandId: CommandId.make(`command:e2e-stop:${threadId}`),
        threadId,
        runId: runs.at(-1)!.id,
        holdQueue: true,
      });
    });
    return { read, until, stop };
  });
  return { startThread };
});

export const report = Effect.fn("e2e.report")(function* (
  name: string,
  expected: object,
  actual: object,
) {
  const [wanted, got] = [yield* encodeJson(expected), yield* encodeJson(actual)];
  const passed = wanted === got;
  yield* Console.log(
    `${passed ? "PASSED" : "FAILED"} ${name}\n  expected ${wanted}\n  actual   ${got}`,
  );
  return passed;
});

/** Прогоняет сценарии во временной папке; `T3_E2E_KEEP=1` оставляет её для разбора. */
export const runE2e = <E>(
  prefix: string,
  scenarios: (
    root: string,
  ) => Effect.Effect<
    ReadonlyArray<boolean>,
    E,
    NodeServices.NodeServices | NetService.NetService | HttpClient.HttpClient | Scope.Scope
  >,
) =>
  NodeRuntime.runMain(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const keep = (yield* HostProcess.Environment).T3_E2E_KEEP === "1";
      const root = yield* fs.realPath(
        yield* keep ? fs.makeTempDirectory({ prefix }) : fs.makeTempDirectoryScoped({ prefix }),
      );
      if (keep) yield* Console.log(`Данные прогона останутся в ${root}`);
      const passed = yield* scenarios(root);
      if (passed.includes(false)) return yield* new E2eError({ message: "Есть упавшие сценарии" });
    }).pipe(
      Effect.scoped,
      Effect.provide([NodeServices.layer, NetService.layer, FetchHttpClient.layer]),
    ),
  );
