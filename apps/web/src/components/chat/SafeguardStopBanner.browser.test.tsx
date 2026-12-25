import { RunId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { mSource } from "gt-react";
import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { safeguardStopBannerItem } from "./SafeguardStopBanner";

it.each([
  { button: "Edit in a fork", action: "onEditInFork" },
  { button: "Continue on fallback model", action: "onContinue" },
])("$button does not start again while the first request is running", async (row) => {
  const finished = Promise.withResolvers<void>();
  await using screen = await render(
    <>
      {
        safeguardStopBannerItem(
          {
            stop: {
              runId: RunId.make("run"),
              modelSelection: {
                instanceId: ProviderInstanceId.make("claudeAgent"),
                model: "claude-opus-5-6",
              },
              message: null,
              forkFrom: null,
            },
            editMessage: null,
            onEditInFork: null,
            onContinue: null,
            onSwitchModel: null,
            [row.action]: () => finished.promise,
          },
          mSource,
        ).actions
      }
    </>,
  );
  const button = screen.getByRole("button", { name: row.button });
  await button.click();
  await expect.element(button).toBeDisabled();

  finished.resolve();
  await expect.element(button).toBeEnabled();
});
