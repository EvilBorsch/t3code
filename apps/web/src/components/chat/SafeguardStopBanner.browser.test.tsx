import { RunId } from "@t3tools/contracts/baseSchemas";
import { mSource } from "gt-react";
import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { safeguardStopBannerItem } from "./SafeguardStopBanner";

it("does not start a second fork while the first is being created", async () => {
  const forked = Promise.withResolvers<void>();
  await using screen = await render(
    <>
      {
        safeguardStopBannerItem(
          {
            stop: { runId: RunId.make("run"), message: null, forkFrom: null },
            editMessage: null,
            onEditInFork: () => forked.promise,
            onSwitchModel: null,
          },
          mSource,
        ).actions
      }
    </>,
  );
  const button = screen.getByRole("button", { name: "Edit in a fork" });
  await button.click();
  await expect.element(button).toBeDisabled();

  forked.resolve();
  await expect.element(button).toBeEnabled();
});
