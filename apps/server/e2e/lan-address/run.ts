#!/usr/bin/env node
// E2E: на компьютере включён VPN, телефон подключается по локальной сети. Настоящий `t3 serve` на временной базе.
// Запуск и описание сценариев: README.md рядом.
import {
  AuthAccessTokenType,
  AuthEnvironmentBootstrapTokenType,
  AuthTokenExchangeGrantType,
} from "@t3tools/contracts/auth";
import { EnvironmentHttpApi } from "@t3tools/contracts/environmentHttp";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isPointToPointNetmask } from "@t3tools/shared/hostClassification";
import * as NetService from "@t3tools/shared/Net";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";

import { connect, disabledProviders, E2eError, encodeJson, report, runE2e } from "../harness.ts";

const SCENARIOS = [
  { name: "serve-all-interfaces", flags: ["--host", "0.0.0.0"] },
  { name: "serve-lan", flags: ["--lan"] },
];

const play = Effect.fn("e2e.play")(function* (
  root: string,
  { name, flags }: (typeof SCENARIOS)[number],
  tunnels: ReadonlySet<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const host = yield* HostProcess.Environment;
  const home = path.join(root, name, "home");
  const baseDir = path.join(root, name, "t3");
  yield* fs.makeDirectory(home, { recursive: true });
  yield* fs.makeDirectory(path.join(baseDir, "userdata"), { recursive: true });
  yield* fs.writeFileString(
    path.join(baseDir, "userdata/settings.json"),
    yield* encodeJson({ providerInstances: disabledProviders }),
  );
  const port = yield* (yield* NetService.NetService).reserveLoopbackPort();
  const server = yield* spawner.spawn(
    ChildProcess.make(
      yield* HostProcess.ExecutablePath,
      ["src/bin.ts", "serve", "--base-dir", baseDir, "--port", String(port), ...flags, home],
      {
        cwd: yield* path.fromFileUrl(new URL("../..", import.meta.url)),
        env: {
          PATH: host.PATH,
          SystemRoot: host.SystemRoot,
          TEMP: host.TEMP,
          HOME: home,
          USERPROFILE: home,
          OTEL_SDK_DISABLED: "true",
        },
        extendEnv: false,
        stdin: "ignore",
        stderr: "ignore",
        forceKillAfter: "10 seconds",
      },
    ),
  );
  const pairingLine = yield* server.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.filter((line) => line.startsWith("Pairing URL: ")),
    Stream.runHead,
    Effect.timeout("90 seconds"),
  );
  if (Option.isNone(pairingLine)) {
    return yield* new E2eError({ message: "Сервер T3 не напечатал ссылку" });
  }
  const link = new URL(pairingLine.value.slice("Pairing URL: ".length));

  const http = yield* HttpApiClient.make(EnvironmentHttpApi, { baseUrl: link.origin });
  const session = yield* http.auth.token({
    headers: {},
    payload: {
      grant_type: AuthTokenExchangeGrantType,
      subject_token: new URLSearchParams(link.hash.slice(1)).get("token") ?? "",
      subject_token_type: AuthEnvironmentBootstrapTokenType,
      requested_token_type: AuthAccessTokenType,
    },
  });
  const { rpc } = yield* connect(link.origin, session.access_token);
  const { directEndpoints = [] } = yield* rpc["server.getConfig"]({});
  const routes = directEndpoints.map((endpoint) => new URL(endpoint.httpBaseUrl));
  return yield* report(
    name,
    { linkUsesTunnel: false, linkIsKnownRoute: true, tunnelRoutes: [] },
    {
      linkUsesTunnel: tunnels.has(link.hostname),
      linkIsKnownRoute: routes.some((route) => route.origin === link.origin),
      tunnelRoutes: routes.map((route) => route.hostname).filter((address) => tunnels.has(address)),
    },
  );
}, Effect.scoped);

runE2e("t3-lan-address-", (root) =>
  Effect.gen(function* () {
    const interfaces = (yield* HostProcess.NetworkInterfaces)();
    const tunnels = new Set(
      Object.values(interfaces).flatMap((entries = []) =>
        entries
          .filter((entry) => isPointToPointNetmask(entry.netmask))
          .map(({ address }) => address),
      ),
    );
    if (tunnels.size === 0) {
      return yield* new E2eError({
        message: "Нет туннеля с сетью /30: включите Happ или другой VPN на sing-box либо xray",
      });
    }
    return yield* Effect.forEach(SCENARIOS, (scenario) => play(root, scenario, tunnels), {
      concurrency: "unbounded",
    });
  }),
);
