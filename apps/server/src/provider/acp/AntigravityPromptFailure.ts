import { sanitizeAcpStderrExcerpt } from "@t3tools/provider-acp/server/stderr";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AcpProcessExitedError } from "effect-acp/errors";

const isStorageFullExit = Schema.is(
  Schema.TaggedStruct("AcpProcessExitedError", {
    cause: Schema.Struct({ reason: Schema.Literal("storageFull") }),
  }),
);

const isServerRunErrorExit = Schema.is(
  Schema.TaggedStruct("AcpProcessExitedError", {
    cause: Schema.Struct({ reason: Schema.Literal("serverRunError"), detail: Schema.String }),
  }),
);

// agy redirects diagnostics to its per-process log.
const readLogTail = Effect.fnUntraced(
  function* (logFile: string) {
    const fs = yield* FileSystem.FileSystem;
    const file = yield* fs.open(logFile);
    const size = Number((yield* file.stat).size);
    const limit = 256 * 1024;
    const bytes = yield* file.readAlloc(limit, { position: BigInt(Math.max(0, size - limit)) });
    return Option.isNone(bytes) ? "" : new TextDecoder().decode(bytes.value);
  },
  Effect.scoped,
  Effect.orElseSucceed(() => ""),
);

// A Go stack dump can follow the abort, and when the log shares the full disk, writes stop
// before the abort is recorded.
const diskFullBeforeExit = (log: string) => {
  const abort = log.lastIndexOf("\nSIGABRT: abort");
  const end = abort >= 0 ? abort : log.length;
  return /^[EW]\d{4} .*\.go:\d+\] .*: (?:no space left on device|database or disk is full)$/mu.test(
    log.slice(Math.max(0, end - 8192), end),
  );
};

export const diagnoseAntigravityExit = Effect.fnUntraced(function* (
  error: AcpProcessExitedError,
  logFile: string | undefined,
) {
  const log = logFile ? yield* readLogTail(logFile) : "";
  if (error.code === 2 && diskFullBeforeExit(log)) {
    return yield* new AcpProcessExitedError({
      ...error,
      cause: { reason: "storageFull", cause: error.cause },
    });
  }
  const runError = /^E\d{4} .*\.go:\d+\] ACP server run error: (.{1,300})/mu.exec(log)?.[1];
  if (runError === undefined) return yield* error;
  const detail = sanitizeAcpStderrExcerpt(runError, yield* HostProcess.HomeDirectory);
  return yield* new AcpProcessExitedError({
    ...error,
    cause: { reason: "serverRunError", detail, cause: error.cause },
  });
});

export const antigravityPromptFailure = (cause: unknown) =>
  isStorageFullExit(cause)
    ? makeProviderFailure({
        class: "provider_error",
        code: "provider_storage_full",
        message:
          "Antigravity could not save the turn because its disk or database was full. Check free space on the machine running T3 Code before retrying.",
        retryable: false,
      })
    : isServerRunErrorExit(cause)
      ? makeProviderFailure({
          class: "provider_error",
          cause,
          message: `Antigravity stopped unexpectedly: ${cause.cause.detail}. Retry the turn to continue.`,
        })
      : undefined;
