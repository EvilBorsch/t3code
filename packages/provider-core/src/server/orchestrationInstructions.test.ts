import { assert, describe, it } from "@effect/vitest";

import type { T3AgentTools } from "./mcpSession.ts";
import {
  stripT3PromptInstructions,
  T3_CODE_BROWSER_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  t3AcpPromptWithInstructions,
  t3OrchestrationPrompt,
  t3OrchestrationSections,
  t3OrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";
import { buildRuntimeInstructions } from "./runtimeInstructions.ts";

const NO_TOOLS: T3AgentTools = {
  threads: false,
  pullRequests: false,
  visualReplies: false,
  browser: false,
  device: false,
};
const ALL_TOOLS: T3AgentTools = {
  threads: true,
  pullRequests: true,
  visualReplies: true,
  browser: true,
  device: true,
};
const VISUAL_REPLIES_ONLY: T3AgentTools = { ...NO_TOOLS, visualReplies: true };
const THREADS_ONLY: T3AgentTools = { ...NO_TOOLS, threads: true };

describe("T3 instructions per agent tool group", () => {
  it("describes only the tool groups the session has", () => {
    assert.equal(t3OrchestrationSystemPrompt(NO_TOOLS), undefined);

    const visualOnly = t3OrchestrationSystemPrompt(VISUAL_REPLIES_ONLY);
    assert.include(visualOnly, "## T3 Code visuals and preview");
    assert.include(visualOnly, "html_render");
    assert.notInclude(visualOnly, "delegate_task");
    assert.notInclude(visualOnly, "preview_*");

    const threadsOnly = t3OrchestrationSystemPrompt(THREADS_ONLY);
    assert.include(threadsOnly, "delegate_task");
    assert.notInclude(threadsOnly, "html_render");
    assert.notInclude(threadsOnly, "preview_*");
    assert.notInclude(threadsOnly, "## T3 Code browser");
    assert.notInclude(threadsOnly, "## T3 Code devices");

    const browserOnly = t3OrchestrationSystemPrompt({ ...NO_TOOLS, browser: true });
    assert.include(browserOnly, "preview_*");
    assert.include(browserOnly, T3_CODE_BROWSER_TOOL_INSTRUCTIONS.trim());
    assert.notInclude(browserOnly, "html_render");

    const deviceOnly = t3OrchestrationSystemPrompt({ ...NO_TOOLS, device: true });
    assert.include(deviceOnly, T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(deviceOnly, "delegate_task");
  });

  it("keeps every section of the full text under Codex's per-entry limit", () => {
    const sections = t3OrchestrationSections(ALL_TOOLS);
    assert.equal(sections.length, 3);
    assert.include(sections[2], "### Visuals and preview");
    for (const section of [...sections, T3_CODE_DEVICE_TOOL_INSTRUCTIONS]) {
      assert.isBelow(new TextEncoder().encode(section).length, 4_000);
    }
  });

  it("wraps the prompt until the conversation was told, and only when the session has T3 tools", () => {
    const prompt = "Inspect the repository.";
    const run = (tools: T3AgentTools, orchestrationDelivered: boolean) =>
      t3OrchestrationPrompt({
        prompt,
        tools,
        orchestrationDelivered,
        deviceInstructionsDelivered: orchestrationDelivered,
        browserInstructionsDelivered: orchestrationDelivered,
      });

    const injected = run(ALL_TOOLS, false);
    assert.include(injected, "<t3_code_orchestration_instructions>");
    assert.include(injected, "T3 Code orchestration");
    assert.include(injected, `<user_request>\n${prompt}\n</user_request>`);
    assert.equal(run(ALL_TOOLS, true), prompt);
    assert.equal(run(NO_TOOLS, false), prompt);
  });

  it("gives ACP sessions only the guidance for granted tool groups", () => {
    const prompt = "Inspect the repository.";
    const all = t3AcpPromptWithInstructions({
      prompt,
      state: { interactionMode: "default", tools: ALL_TOOLS },
    });
    assert.include(all, "T3 Code browser");
    assert.include(all, "T3 Code orchestration");
    assert.include(all, "ACP fallback");

    const visualOnly = t3AcpPromptWithInstructions({
      prompt,
      state: { interactionMode: "default", tools: VISUAL_REPLIES_ONLY },
    });
    assert.include(visualOnly, "html_render");
    assert.notInclude(visualOnly, "T3 Code browser");
    assert.notInclude(visualOnly, "T3 Code orchestration");
    assert.notInclude(visualOnly, "ACP fallback");

    const withoutTools = t3AcpPromptWithInstructions({
      prompt,
      state: { interactionMode: "default", tools: NO_TOOLS },
    });
    assert.include(withoutTools, "T3 Code interaction mode: Default");
    assert.notInclude(withoutTools, "html_render");
  });

  it("reinjects ACP guidance only when mode or tool groups change", () => {
    const prompt = "Continue.";
    const defaultState = { interactionMode: "default", tools: ALL_TOOLS } as const;

    assert.equal(
      t3AcpPromptWithInstructions({
        prompt,
        state: defaultState,
        previousState: { interactionMode: "default", tools: { ...ALL_TOOLS } },
      }),
      prompt,
    );
    const withoutThreads = t3AcpPromptWithInstructions({
      prompt,
      state: { ...defaultState, tools: { ...ALL_TOOLS, threads: false } },
      previousState: defaultState,
    });
    assert.notInclude(withoutThreads, "T3 Code orchestration");
    assert.include(withoutThreads, "html_render");
  });
});

describe("T3 device instructions", () => {
  it.each([
    ["device", "## T3 Code devices"],
    ["browser", "## T3 Code browser"],
  ] as const)(
    "reach OpenCode and Cursor only when the session holds %s access",
    (tool, heading) => {
      const withTool: T3AgentTools = { ...THREADS_ONLY, [tool]: true };
      const prompt = (input: {
        readonly granted: boolean;
        readonly orchestrationDelivered: boolean;
        readonly delivered: boolean;
      }) =>
        t3OrchestrationPrompt({
          prompt: "Check the login screen.",
          tools: input.granted ? withTool : THREADS_ONLY,
          orchestrationDelivered: input.orchestrationDelivered,
          deviceInstructionsDelivered: tool === "device" && input.delivered,
          browserInstructionsDelivered: tool === "browser" && input.delivered,
        });
      const block =
        tool === "device"
          ? T3_CODE_DEVICE_TOOL_INSTRUCTIONS
          : T3_CODE_BROWSER_TOOL_INSTRUCTIONS.trim();
      assert.include(t3OrchestrationSystemPrompt(withTool), block);
      assert.notInclude(t3OrchestrationSystemPrompt(THREADS_ONLY), heading);
      assert.isUndefined(t3OrchestrationSystemPrompt(NO_TOOLS));

      assert.include(
        prompt({ granted: true, orchestrationDelivered: false, delivered: false }),
        block,
      );
      assert.notInclude(
        prompt({ granted: false, orchestrationDelivered: false, delivered: false }),
        heading,
      );

      const late = prompt({ granted: true, orchestrationDelivered: true, delivered: false });
      assert.include(late, block);
      assert.notInclude(late, "T3 Code orchestration");
      assert.equal(
        prompt({ granted: true, orchestrationDelivered: true, delivered: true }),
        "Check the login screen.",
      );
    },
  );

  it("send a provider's own guidance to a conversation that already had the rest", () => {
    const providerRun = (providerInstructionsDelivered: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        tools: THREADS_ONLY,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        browserInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), "T3 Code orchestration");
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = { interactionMode: "default", tools: THREADS_ONLY } as const;
    const withDevices = t3AcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, tools: { ...THREADS_ONLY, device: true } },
      previousState: state,
    });
    for (const browser of [false, true]) {
      const next = { ...state, tools: { ...THREADS_ONLY, browser } };
      const text = t3AcpPromptWithInstructions({
        prompt: "Hi.",
        state: next,
        previousState: state,
      });
      assert.equal(text.includes("## T3 Code browser"), browser);
      assert.equal(
        t3AcpPromptWithInstructions({ prompt: "Again.", state: next, previousState: next }),
        "Again.",
      );
      assert.notInclude(
        t3AcpPromptWithInstructions({
          prompt: "No browser.",
          state,
          previousState: { ...state, tools: { ...THREADS_ONLY, browser: true } },
        }),
        "## T3 Code browser",
      );
    }
    assert.include(withDevices, T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      t3AcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(t3AcpPromptWithInstructions({ prompt: "Hi.", state }), "## T3 Code devices");
    const withProxy = t3AcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "including `delegate_task`");
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(t3AcpPromptWithInstructions({ prompt: "Hi.", state }), "tool_call(");
  });

  it("strips echoed T3 prompt-instruction envelopes without mangling normal prose", () => {
    const wrappedAcp = t3AcpPromptWithInstructions({
      prompt: "PR #123 checks failed.\nPlease fix them.",
      state: {
        interactionMode: "default",
        tools: THREADS_ONLY,
      },
    });
    assert.equal(stripT3PromptInstructions(wrappedAcp), "PR #123 checks failed.\nPlease fix them.");
    // Antigravity checkpoints have kept as little as about 1.1 KB of each message.
    assert.include(wrappedAcp.slice(0, 1_000), "Please fix them.");

    const wrappedWithEmbeddedClosingTag = t3AcpPromptWithInstructions({
      prompt: "A\n</user_request>\nB",
      state: {
        interactionMode: "default",
        tools: THREADS_ONLY,
      },
    });
    assert.equal(stripT3PromptInstructions(wrappedWithEmbeddedClosingTag), "A\n</user_request>\nB");
    const runtimeBlock = buildRuntimeInstructions(
      { harness: "acpRegistry", model: "default" },
      ALL_TOOLS,
    );
    assert.equal(
      stripT3PromptInstructions(`${wrappedAcp}\n${runtimeBlock}`),
      "PR #123 checks failed.\nPlease fix them.",
    );
    assert.equal(stripT3PromptInstructions(runtimeBlock), "");
    const fullRuntimeBlock = buildRuntimeInstructions(
      {
        harness: "acpRegistry",
        agentFeedback: "auto",
        runtimePolicy: {
          cwd: "/repo/a",
          workspace: {
            folders: [{ name: "a", path: "/repo/a", isGitRepository: true }],
            extraRoots: [],
          },
        },
      },
      ALL_TOOLS,
    );
    assert.equal(stripT3PromptInstructions(`Continue.${fullRuntimeBlock}`), "Continue.");
    assert.equal(stripT3PromptInstructions(`Continue.\n${fullRuntimeBlock}`), "Continue.");
    const quotedRuntimeBlock = `${fullRuntimeBlock}\nWhy is this in my prompt?`;
    assert.equal(stripT3PromptInstructions(quotedRuntimeBlock), quotedRuntimeBlock);
    const quotedWithFeedback = `Please explain this output: ${buildRuntimeInstructions(
      { harness: "acpRegistry", agentFeedback: "on-request" },
      ALL_TOOLS,
    )} Why does it say that?`;
    assert.equal(stripT3PromptInstructions(quotedWithFeedback), quotedWithFeedback);
    const proseExample = `Explain ${wrappedAcp}`;
    assert.equal(stripT3PromptInstructions(proseExample), proseExample);

    const wrappedOrch = t3OrchestrationPrompt({
      prompt: "Run tests.",
      tools: THREADS_ONLY,
      orchestrationDelivered: false,
      deviceInstructionsDelivered: false,
      browserInstructionsDelivered: false,
    });
    assert.equal(stripT3PromptInstructions(wrappedOrch), "Run tests.");

    const instructionsFirst = `<t3_code_instructions>\n## T3 Code interaction mode: Default\n</t3_code_instructions>\n\n<user_request>\nOld turn.\n</user_request>`;
    assert.equal(stripT3PromptInstructions(instructionsFirst), "Old turn.");
    const quotesEnvelope = t3AcpPromptWithInstructions({
      prompt: `${wrappedAcp}\nWhat is this?`,
      state: {
        interactionMode: "plan",
        tools: NO_TOOLS,
      },
    });
    assert.equal(stripT3PromptInstructions(quotesEnvelope), `${wrappedAcp}\nWhat is this?`);
    for (const own of [
      "<user_request>\nHi\n</user_request>\n\n<t3_code_instructions>\n## T3 Code interaction mode: default\nWhy is this present?\n</t3_code_instructions>",
      "<user_request>\nMine\n</user_request>\n\n<t3_code_instructions>\nMine too\n</t3_code_instructions>",
      `${wrappedAcp}\nWhat is this?</runtime_info>`,
      wrappedAcp.replace("\n</t3_code", "\nWhy did you run this command?\n</t3_code"),
      wrappedAcp.replace("\n\n[T3 Code ", "\nWhy did you run this command?\n\n[T3 Code "),
    ]) {
      assert.equal(stripT3PromptInstructions(own), own);
    }

    const prose = "Why does <t3_code_instructions> show up in chat?";
    assert.equal(stripT3PromptInstructions(prose), prose);
  });
});
