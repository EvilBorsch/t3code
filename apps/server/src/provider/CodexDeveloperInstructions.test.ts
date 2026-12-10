import * as NodeAssert from "node:assert/strict";

import { t3AgentTools } from "@t3tools/provider-core/server/mcpSession";
import { T3_CODE_DEVICE_TOOL_INSTRUCTIONS } from "@t3tools/provider-core/server/orchestrationInstructions";
import { describe, it } from "vite-plus/test";

import {
  buildCodexAdditionalContext,
  CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
} from "./CodexDeveloperInstructions.ts";

const NO_TOOLS = t3AgentTools(undefined);
const ALL_TOOLS = t3AgentTools({
  capabilities: new Set(["orchestration", "pull-requests", "html", "preview", "device"]),
});

describe("buildCodexAdditionalContext", () => {
  describe.each([
    { model: "custom-model", modelName: "Custom 🦊 Model", reasoningEffort: "xhigh" },
  ])("with runtime $model", (runtime) => {
    it.each([NO_TOOLS, ALL_TOOLS])(
      "keeps every entry within Codex's per-entry cap with tools %j",
      (tools) => {
        const context = buildCodexAdditionalContext(runtime, tools);

        for (const [key, entry] of Object.entries(context)) {
          // Codex counts ceil(UTF-8 bytes / 4) tokens, excluding keys and wrappers.
          const bytes = Buffer.byteLength(entry.value, "utf8");
          const limit = CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES;
          NodeAssert.ok(
            bytes <= limit,
            `${key}: ${bytes} UTF-8 bytes exceeds Codex's ${limit}-byte per-entry cap by ${bytes - limit} bytes; split the instructions into separate entries to avoid silent truncation`,
          );
        }
      },
    );
  });
});

describe("T3 context entries per agent tool group", () => {
  const runtime = { model: "gpt-5.3-codex", reasoningEffort: "high" };

  it("keeps runtime info alone for a session without T3 tools", () => {
    const context = buildCodexAdditionalContext(runtime, NO_TOOLS);

    NodeAssert.deepEqual(Object.keys(context), ["t3_code_runtime"]);
    NodeAssert.match(context.t3_code_runtime!.value, /<runtime_info>/);
    NodeAssert.doesNotMatch(context.t3_code_runtime!.value, /link_pull_request/);
  });

  it("describes only the granted groups", () => {
    const context = buildCodexAdditionalContext(
      runtime,
      t3AgentTools({ capabilities: new Set(["html", "device"]) }),
    );
    const orchestration = orchestrationText(context);

    NodeAssert.match(orchestration, /html_render/);
    NodeAssert.doesNotMatch(orchestration, /delegate_task/);
    NodeAssert.doesNotMatch(orchestration, /preview_/);
    NodeAssert.ok(context.t3_code_tools!.value.includes(T3_CODE_DEVICE_TOOL_INSTRUCTIONS));
    NodeAssert.doesNotMatch(context.t3_code_tools!.value, /ToolSearch/);
    NodeAssert.doesNotMatch(context.t3_code_tools!.value, /preview_status/);
  });

  it("describes the browser only with the preview tools", () => {
    const browser = buildCodexAdditionalContext(
      runtime,
      t3AgentTools({ capabilities: new Set(["preview"]) }),
    );
    NodeAssert.match(browser.t3_code_tools!.value, /preview_open/);
    NodeAssert.equal(buildCodexAdditionalContext(runtime, NO_TOOLS).t3_code_tools, undefined);
  });
});

function orchestrationText(context: ReturnType<typeof buildCodexAdditionalContext>) {
  return Object.entries(context)
    .filter(([key]) => key.startsWith("t3_code_orchestration_"))
    .map(([, entry]) => entry.value)
    .join("\n");
}
