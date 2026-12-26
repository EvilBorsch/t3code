// Заглушка 9router: OpenAI-совместимый API, который отвечает на лимит так же, как настоящий роутер.
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- NodeHttpServer нужен сам сервер Node.
import * as NodeHttp from "node:http";

import { encodeJson } from "../harness.ts";

/** Что роутер отвечает на очередной запрос модели; дальше идёт следующий шаг. */
export type Step =
  /** Модель вызывает команду, OpenCode выполняет её и приходит со следующим запросом. */
  | { readonly type: "work" }
  /** Лимит всех аккаунтов: 503 до сброса. Комбо моделей в 9router не присылает `retry-after`. */
  | { readonly type: "limit"; readonly seconds: number; readonly combo?: true }
  /** Сбой, который не проходит. */
  | { readonly type: "error"; readonly message: string }
  | { readonly type: "answer" };

export const WORK_COMMAND = "echo ok";

const ChatRequest = Schema.Struct({
  model: Schema.String,
  messages: Schema.Array(Schema.Struct({ role: Schema.String, content: Schema.Unknown })),
  tools: Schema.optional(
    Schema.Array(Schema.Struct({ function: Schema.Struct({ name: Schema.String }) })),
  ),
});

// Как formatRetryAfter в 9router: «4h 5m 9s», нулевые части пропущены.
const resetAfter = (seconds: number) => {
  const parts = [
    [Math.floor(seconds / 3600), "h"],
    [Math.floor((seconds % 3600) / 60), "m"],
    [seconds % 60, "s"],
  ] as const;
  const text = parts.flatMap(([value, unit]) => (value > 0 ? [`${value}${unit}`] : []));
  return `(reset after ${text.join(" ") || "0s"})`;
};

const stream = Effect.fnUntraced(function* (
  model: string,
  delta: object,
  finish: "stop" | "tool_calls",
) {
  const chunk = (choice: object) =>
    encodeJson({
      id: "chatcmpl-e2e",
      object: "chat.completion.chunk",
      created: 1_766_700_000,
      model,
      choices: [{ index: 0, finish_reason: null, delta: {}, ...choice }],
      usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 },
    });
  const chunks = [
    yield* chunk({ delta: { role: "assistant", ...delta } }),
    yield* chunk({ finish_reason: finish }),
    "[DONE]",
  ];
  return HttpServerResponse.text(chunks.map((data) => `data: ${data}\n\n`).join(""), {
    contentType: "text/event-stream",
  });
});

/** Ключ `plans` это модель, по одной на сценарий. */
export const startRouter = Effect.fn("e2e.startRouter")(function* (
  plans: ReadonlyMap<string, ReadonlyArray<Step>>,
) {
  const states = new Map(
    [...plans].map(([model, plan]) => [
      model,
      { steps: [...plan], limitedUntil: null as number | null, log: [] as Array<string> },
    ]),
  );
  const server = yield* NodeHttpServer.make(NodeHttp.createServer, { host: "127.0.0.1", port: 0 });
  yield* server.serve(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const body = yield* request.json.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(ChatRequest)),
      );
      const state = states.get(body.model)!;
      // Служебные запросы OpenCode (заголовок сессии) идут без инструментов.
      if (!body.tools?.length) return yield* stream(body.model, { content: "Title" }, "stop");

      const now = DateTime.toEpochMillis(yield* DateTime.now);
      if (state.limitedUntil !== null && now >= state.limitedUntil) {
        state.limitedUntil = null;
        state.steps.shift();
      }
      const step = state.steps[0] ?? { type: "answer" };
      const prompts = body.messages.filter(({ role }) => role === "user");
      const resumed = (yield* encodeJson(prompts.at(-1))).includes("Continue where you left off");
      const sender = !resumed
        ? "user"
        : prompts.length > 1
          ? "continue"
          : "continue without history";
      const entry = `${sender}: ${step.type}`;
      if (state.log.at(-1) !== entry) state.log.push(entry);

      const refuse = (message: string, headers: Record<string, string> = {}) =>
        encodeJson({ error: { message: `[${body.model}] ${message}` } }).pipe(
          Effect.map((text) =>
            HttpServerResponse.text(text, {
              status: 503,
              contentType: "application/json",
              headers,
            }),
          ),
        );
      switch (step.type) {
        case "limit": {
          state.limitedUntil ??= now + step.seconds * 1_000;
          const seconds = Math.ceil((state.limitedUntil - now) / 1_000);
          return yield* refuse(
            `[429]: The usage limit has been reached ${resetAfter(seconds)}`,
            step.combo ? {} : { "retry-after": String(seconds) },
          );
        }
        case "error":
          return yield* refuse(step.message);
        case "work": {
          state.steps.shift();
          const shell = body.tools.find((tool) => /^(bash|shell)$/.test(tool.function.name));
          return yield* stream(
            body.model,
            {
              tool_calls: [
                {
                  index: 0,
                  // T3 различает команды по этому id, поэтому у сценариев он разный.
                  id: `call_${body.model}_${state.log.length}`,
                  type: "function",
                  function: {
                    name: shell?.function.name,
                    arguments: yield* encodeJson({
                      command: WORK_COMMAND,
                      description: "Run tests",
                    }),
                  },
                },
              ],
            },
            "tool_calls",
          );
        }
        case "answer":
          state.steps.shift();
          return yield* stream(body.model, { content: "All tests pass." }, "stop");
      }
    }),
  );
  const { port } = server.address as { readonly port: number };
  return {
    url: `http://127.0.0.1:${port}/v1`,
    /** Кто и на какой шаг попал; повторы одного и того же запроса записаны один раз. */
    log: (model: string) => states.get(model)!.log,
    limitedUntil: (model: string) => states.get(model)!.limitedUntil,
  };
});
