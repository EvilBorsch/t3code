#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- отдельный процесс, который T3 запускает вместо настоящего agy.
// Подставной `agy acp`: говорит по ACP v1 и на каждый запрос берёт следующую строку из файла
// `.fake-agy-plan` в папке проекта. Ответ, журнал и коды выхода сняты с настоящего agy 1.6.4.
import * as NodeFS from "node:fs";
import * as NodeReadline from "node:readline";

const PLAN_FILE = ".fake-agy-plan";
const PROMPTS_FILE = ".fake-agy-prompts";
const args = process.argv.slice(2);
const logFile = args[args.indexOf("--log-file") + 1];

if (args[0] === "--version") {
  process.stdout.write("1.6.4\n");
  process.exit(0);
}
if (args.includes("--help")) process.exit(0);

const send = (message: object) =>
  void process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const update = (sessionId: string, payload: object) =>
  send({ method: "session/update", params: { sessionId, update: payload } });

const models = {
  currentModelId: "gemini-test-low",
  availableModels: [{ modelId: "gemini-test-low", name: "Gemini Test Low" }],
};
const session = {
  models,
  modes: {
    currentModeId: "default",
    availableModes: [
      { id: "default", name: "Default" },
      { id: "auto_edit", name: "Auto edit" },
      { id: "yolo", name: "YOLO" },
    ],
  },
  configOptions: [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: models.currentModelId,
      options: models.availableModels.map(({ modelId, name }) => ({ value: modelId, name })),
    },
  ],
};

function die(log: string, code: number): never {
  if (logFile !== undefined) NodeFS.appendFileSync(logFile, log);
  process.exit(code);
}
const loseStdin = () =>
  die(
    "E1225 20:28:39.869400       1 serve.go:59] ACP server run error: read /dev/stdin: bad file descriptor\n" +
      "Error: read /dev/stdin: bad file descriptor\n",
    1,
  );
const fillDisk = () =>
  die(
    "E1218 09:20:17.230196  80 errorreport.go:271] write session.db: no space left on device\nSIGABRT: abort\n",
    2,
  );

let hanging = false;

function nextStep(): string {
  if (!NodeFS.existsSync(PLAN_FILE)) return "answer";
  const [step = "answer", ...rest] = NodeFS.readFileSync(PLAN_FILE, "utf8").trim().split("\n");
  NodeFS.writeFileSync(PLAN_FILE, rest.join("\n"));
  return step || "answer";
}

function prompt(id: number, sessionId: string, blocks: ReadonlyArray<{ readonly text?: string }>) {
  const text = blocks.map((block) => block.text ?? "").join("\n");
  NodeFS.appendFileSync(PROMPTS_FILE, `${JSON.stringify(text)}\n`);
  const step = nextStep();
  if (step === "answer") {
    update(sessionId, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Done." },
    });
    send({ id, result: { stopReason: "end_turn" } });
    return;
  }
  update(sessionId, {
    sessionUpdate: "tool_call",
    toolCallId: `call-${process.pid}-${id}`,
    kind: "execute",
    title: "go test ./...",
    status: "in_progress",
    rawInput: { CommandLine: "go test ./...", WaitMsBeforeAsync: 10_000 },
  });
  // Процесс живёт ещё немного, чтобы T3 успел записать начатую команду.
  if (step === "lose-stdin") setTimeout(loseStdin, 300);
  if (step === "fill-disk") setTimeout(fillDisk, 300);
  hanging = step === "hang";
}

NodeReadline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  switch (method) {
    case "initialize":
      return send({
        id,
        result: {
          protocolVersion: 1,
          agentInfo: { name: "Antigravity ACP Server", version: "1.6.4" },
          agentCapabilities: {
            loadSession: true,
            auth: { logout: {} },
            sessionCapabilities: { resume: {} },
            promptCapabilities: { image: true, audio: false, embeddedContext: true },
          },
          authMethods: [{ id: "oauth-personal", name: "Google" }],
        },
      });
    case "session/new":
      return send({ id, result: { sessionId: `fake-${process.pid}`, ...session } });
    case "session/load":
    case "session/resume":
      return send({ id, result: session });
    case "session/set_config_option":
      return send({ id, result: { configOptions: session.configOptions } });
    case "session/prompt":
      return prompt(id, params.sessionId, params.prompt);
    case "session/cancel":
      // T3 шлёт cancel и после возобновления сессии, когда отменять нечего.
      if (hanging) loseStdin();
      return;
    default:
      if (id !== undefined && method !== undefined) send({ id, result: {} });
  }
});
