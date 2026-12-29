#!/usr/bin/env node
// E2E: телефон и связь между машинами переживают 60 дней простоя. Два настоящих `t3 serve` на временных базах.
// Запуск и описание сценариев: README.md рядом.
import {
  AuthAccessTokenType,
  AuthEnvironmentBootstrapTokenType,
  AuthTokenExchangeGrantType,
} from "@t3tools/contracts/auth";
import { EnvironmentHttpApi } from "@t3tools/contracts/environmentHttp";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NetService from "@t3tools/shared/Net";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { run } from "../../../../scripts/scenarios/shell.ts";
import { makeDpopKey } from "../../src/auth/dpop.testkit.ts";
import { connect, disabledProviders, encodeJson, report, runE2e } from "../harness.ts";

const IDLE_DAYS = 60;

const decodePairing = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ credential: Schema.String })),
);
const decodeSessions = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Array(Schema.Struct({ sessionId: Schema.String, subject: Schema.String })),
  ),
);

/** Машина с T3: база и порт одни и те же при каждом запуске, часы сервера и CLI сдвинуты на `shiftDays`. */
const makeMachine = Effect.fn("e2e.makeMachine")(function* (root: string, name: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const node = yield* HostProcess.ExecutablePath;
  const host = yield* HostProcess.Environment;
  const cwd = yield* path.fromFileUrl(new URL("../..", import.meta.url));
  const clock = new URL("clock.mjs", import.meta.url).href;
  const home = path.join(root, name, "home");
  const baseDir = path.join(root, name, "t3");
  yield* fs.makeDirectory(home, { recursive: true });
  yield* fs.makeDirectory(path.join(baseDir, "userdata"), { recursive: true });
  yield* fs.writeFileString(
    path.join(baseDir, "userdata/settings.json"),
    yield* encodeJson({ providerInstances: disabledProviders }),
  );
  const port = yield* (yield* NetService.NetService).reserveLoopbackPort();
  const origin = `http://127.0.0.1:${port}`;
  const http = yield* HttpApiClient.make(EnvironmentHttpApi, { baseUrl: origin });

  const start = Effect.fn("e2e.start")(function* (shiftDays: number) {
    const env = {
      PATH: host.PATH,
      SystemRoot: host.SystemRoot,
      TEMP: host.TEMP,
      HOME: home,
      USERPROFILE: home,
      OTEL_SDK_DISABLED: "true",
      T3_E2E_CLOCK_SHIFT_DAYS: String(shiftDays),
    };
    const program = ["--import", clock, "src/bin.ts"];
    yield* spawner.spawn(
      ChildProcess.make(
        node,
        [
          ...program,
          "serve",
          "--base-dir",
          baseDir,
          "--host",
          "127.0.0.1",
          "--port",
          String(port),
          home,
        ],
        {
          cwd,
          env,
          extendEnv: false,
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
          forceKillAfter: "10 seconds",
        },
      ),
    );
    yield* http.metadata
      .descriptor()
      .pipe(Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 450 }));
    const cli = (...args: ReadonlyArray<string>) =>
      run(node, [...program, ...args, "--base-dir", baseDir], { cwd, env }).pipe(
        Effect.map(({ stdout }) => stdout.trim()),
      );
    const revoke = (subject: string) =>
      cli("auth", "session", "list", "--json").pipe(
        Effect.flatMap(decodeSessions),
        Effect.flatMap((sessions) =>
          Effect.forEach(
            sessions.filter((session) => session.subject === subject),
            ({ sessionId }) => cli("auth", "session", "revoke", sessionId),
          ),
        ),
      );
    return { cli, revoke };
  });
  return { origin, http, start };
});

runE2e("t3-session-lifetime-", (root) =>
  Effect.gen(function* () {
    const pc = yield* makeMachine(root, "pc");
    const tablet = yield* makeMachine(root, "tablet");
    const phoneKey = makeDpopKey();

    /** Запрос токена у планшета с подписью ключом телефона, как в мобильном приложении. */
    const phoneToken = Effect.fn("e2e.phoneToken")(function* (
      credential: string,
      type: typeof AuthAccessTokenType | typeof AuthEnvironmentBootstrapTokenType,
      shiftDays: number,
    ) {
      const now = yield* Clock.currentTimeMillis;
      return yield* tablet.http.auth.token({
        headers: {
          dpop: phoneKey.sign({
            method: "POST",
            url: `${tablet.origin}/oauth/token`,
            token: credential,
            iat: Math.floor(now / 1000) + shiftDays * 24 * 60 * 60,
          }),
        },
        payload: {
          grant_type: AuthTokenExchangeGrantType,
          subject_token: credential,
          subject_token_type: type,
          requested_token_type: AuthAccessTokenType,
        },
      });
    });

    const { token, tabletId } = yield* Effect.gen(function* () {
      const onPc = yield* pc.start(0);
      const onTablet = yield* tablet.start(0);
      const pairingCode = onTablet.cli("auth", "pairing", "create", "--json").pipe(
        Effect.flatMap(decodePairing),
        Effect.map(({ credential }) => credential),
      );
      const paired = yield* phoneToken(yield* pairingCode, AuthEnvironmentBootstrapTokenType, 0);
      yield* onPc.cli(
        "environment",
        "link",
        tablet.origin,
        "--pairing-code",
        yield* pairingCode,
        "--access",
        "full-access",
      );
      const { environmentId } = yield* tablet.http.metadata.descriptor();
      return { token: paired.access_token, tabletId: environmentId };
    }).pipe(Effect.scoped);

    const onPc = yield* pc.start(IDLE_DAYS);
    const onTablet = yield* tablet.start(IDLE_DAYS);
    const owner = yield* onPc.cli("auth", "session", "issue", "--token-only");
    const { rpc } = yield* connect(pc.origin, owner);

    const signIn = (accessToken: string) =>
      phoneToken(accessToken, AuthAccessTokenType, IDLE_DAYS).pipe(
        Effect.match({
          onSuccess: ({ token_type }) => `signed in with ${token_type}`,
          onFailure: (error) =>
            "credentialFailureReason" in error ? error.credentialFailureReason : error._tag,
        }),
      );
    // Компьютер просит у планшета код для своего клиента: так работает «Connect to interact».
    const callOverLink = rpc["peerLinks.pairClient"]({ environmentId: tabletId }).pipe(
      Effect.match({
        onSuccess: (result) => (result.type === "credential" ? "credential" : result.reason),
        onFailure: (error) => ("reason" in error ? error.reason : error._tag),
      }),
    );

    const afterIdle = yield* report(
      `idle-${IDLE_DAYS}-days`,
      { phone: "signed in with DPoP", link: "credential" },
      { phone: yield* signIn(token), link: yield* callOverLink },
    );
    yield* onTablet.revoke("one-time-token");
    yield* onTablet.revoke("mcp-client");
    const afterRevoke = yield* report(
      "revoked",
      { phone: "session_revoked", link: "refused" },
      { phone: yield* signIn(token), link: yield* callOverLink },
    );
    return [afterIdle, afterRevoke];
  }),
);
