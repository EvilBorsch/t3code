import { createMemoryHistory } from "@tanstack/react-router";
import { WS_METHODS } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// Маршрут грузит ChatView лениво, а первая трансформация занимает 6–11 с; импорт выносит её из таймаута теста.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

const SIGNED_OUT_CODEX = {
  ...CODEX_PROVIDER,
  auth: { status: "unauthenticated" },
  message: "Codex is signed out.",
};

/** Открывает тред с провайдером, который в кэше значится разлогиненным, и отправляет сообщение. */
async function sendToCachedSignedOutProvider(threadId: string, recheckedProvider: unknown) {
  const thread = threadWithHistory(threadId, 1);
  const environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    providers: [SIGNED_OUT_CODEX],
  });
  const refreshes: Array<{ readonly instanceId?: string; readonly cwd?: string }> = [];
  const refresh = answerRpc(
    WS_METHODS.serverRefreshProviders,
    (input: { readonly instanceId?: string; readonly cwd?: string }) => {
      refreshes.push(input);
      return Effect.succeed({ providers: input.cwd === undefined ? [recheckedProvider] : [] });
    },
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("Hello{Enter}");
  return {
    rechecks: () => refreshes.filter((input) => input.cwd === undefined),
    [Symbol.asyncDispose]: async () => {
      await app[Symbol.asyncDispose]();
      refresh[Symbol.dispose]();
      environment[Symbol.dispose]();
    },
  };
}

it("a send to a provider cached as signed out goes through once the recheck finds it signed in", async () => {
  await using send = await sendToCachedSignedOutProvider("signed-in-again", CODEX_PROVIDER);

  await vi.waitFor(() =>
    expect(dispatchedCommands().map((command) => command.type)).toContain("message.dispatch"),
  );
  expect(send.rechecks()).toEqual([expect.objectContaining({ instanceId: "codex" })]);
  await expect.element(page.getByText("Codex is signed out.")).not.toBeInTheDocument();
});

it("a send to a provider still signed out after the recheck is refused", async () => {
  await using send = await sendToCachedSignedOutProvider("still-signed-out", SIGNED_OUT_CODEX);

  await expect.element(page.getByText("Codex is signed out.")).toBeVisible();
  expect(dispatchedCommands().map((command) => command.type)).not.toContain("message.dispatch");
  expect(send.rechecks()).toEqual([expect.objectContaining({ instanceId: "codex" })]);
});
