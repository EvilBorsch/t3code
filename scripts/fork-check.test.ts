// oxlint-disable effecttsgo/node-builtin-import -- builds a temp git repository synchronously
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { findLastUpstreamMerge, findLostForkTests, findVanishedForkCode } from "./fork-check.ts";

it.effect("reports what an upstream merge lost of the fork, and nothing it only moved", () =>
  Effect.gen(function* () {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-fork-check-"));
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true })),
    );
    const git = (...args: ReadonlyArray<string>) =>
      NodeChildProcess.execFileSync(
        "git",
        [
          "-c",
          "user.name=Fixture",
          "-c",
          "user.email=fixture@example.invalid",
          "-c",
          "commit.gpgsign=false",
          "-c",
          `core.hooksPath=${root}/no-hooks`,
          ...args,
        ],
        { cwd: root, stdio: ["ignore", "pipe", "ignore"] },
      );
    const commit = (files: Readonly<Record<string, string | null>>, message: string) => {
      for (const [file, content] of Object.entries(files)) {
        if (content === null) NodeFS.rmSync(NodePath.join(root, file));
        else NodeFS.writeFileSync(NodePath.join(root, file), content);
      }
      git("add", "-A");
      git("commit", "-m", message);
    };
    const tests = (...titles: ReadonlyArray<string>) =>
      titles.map((title) => `it.effect(\n  "${title}",\n  () => run(),\n);\n`).join("");

    git("init", "-b", "main");
    commit(
      {
        "adapterV2.ts": "export const upstreamCode = 1;\n",
        "adapterV2.test.ts": tests("upstream scenario"),
        "diff_with_master.md": "",
      },
      "base",
    );
    git("branch", "upstream");
    commit(
      {
        "adapterV2.ts": "export const upstreamCode = 1;\nexport const forkRings = 2;\n",
        "adapterV2.test.ts": tests(
          "upstream scenario",
          "fork keeps rings",
          "fork shows reroutes",
          "fork refreshes on open",
          "fork renamed later",
        ),
        "diff_with_master.md":
          '## Reroutes\nTest: "fork shows reroutes".\n## Retired fork tests\n- "fork refreshes on open"\n',
      },
      "fork",
    );
    git("checkout", "upstream");
    commit(
      {
        "adapterV2.ts": null,
        "adapterV2.test.ts": null,
        "adapter.ts": "export const upstreamCode = 1;\n",
        "adapter.test.ts": tests("upstream scenario, reworded"),
      },
      "upstream renames the adapter",
    );
    git("checkout", "main");
    git("merge", "--no-commit", "--no-ff", "-s", "ours", "upstream");
    commit(
      {
        "adapterV2.ts": null,
        "adapterV2.test.ts": null,
        "adapter.ts": "export const upstreamCode = 1;\n",
        "adapter.test.ts": tests(
          "upstream scenario, reworded",
          "fork keeps rings",
          "fork renamed later",
        ),
      },
      "merge",
    );
    commit(
      {
        "adapter.test.ts": tests(
          "upstream scenario, reworded",
          "fork keeps rings",
          "fork has a new name",
        ),
      },
      "rename a fork test",
    );

    const merge = yield* findLastUpstreamMerge(root, "upstream");
    assert.deepEqual(yield* findLostForkTests(root, merge), [
      { file: "adapterV2.test.ts", title: "fork shows reroutes" },
    ]);
    assert.deepEqual(yield* findVanishedForkCode(root, merge), [
      { file: "adapterV2.ts", gone: 1, total: 1 },
    ]);

    NodeFS.writeFileSync(
      NodePath.join(root, "adapter.test.ts"),
      tests("fork keeps rings", "fork shows reroutes"),
    );
    assert.deepEqual(yield* findLostForkTests(root, merge), []);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
