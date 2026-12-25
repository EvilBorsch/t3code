#!/usr/bin/env node
// Ловит фичи форка, отвалившиеся при слиянии с апстримом: потерянные тесты форка — ошибка,
// исчезнувший код — список для просмотра, затем check:changed по всем отличиям от апстрима.
// Осознанно удалённый тест форка записывается в diff_with_master.md, «Retired fork tests».
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Command from "effect/cli/Command";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { git, gitLines } from "./check-changed.ts";

const UPSTREAM_REPOSITORY = "pingdotgg/t3code";
const FORK_DELTA_DOC = "diff_with_master.md";
const RETIRED_TESTS_SECTION = "Retired fork tests";
const TEST_FILES = ["*.test.ts", "*.test.tsx", "*.story.ts"];
const SOURCE_FILES = ["*.ts", "*.tsx", ...TEST_FILES.map((glob) => `:!${glob}`)];

// it("…", it.effect("…", а также название после it.effect.each(…)("…",
const TEST_TITLE = /(?:\b(?:it|test)(?:\.\w+)*|\))\(\s*(["'`])((?:\\.|(?!\1).)+)\1,/g;
const testTitles = (source: string) =>
  Array.from(source.matchAll(TEST_TITLE), (match) => match[2]!);

export interface UpstreamMerge {
  readonly commit: string;
  readonly fork: string;
  readonly upstream: string;
  readonly base: string;
}

export const findUpstreamRef = Effect.fn("forkCheck.findUpstreamRef")(function* (root: string) {
  const remote = (yield* gitLines(root, ["remote", "-v"]))
    .find((line) => line.includes(UPSTREAM_REPOSITORY))
    ?.split("\t")[0];
  if (remote === undefined) {
    return yield* Effect.fail(`fork-check: no git remote points at ${UPSTREAM_REPOSITORY}.`);
  }
  return `${remote}/main`;
});

export const findLastUpstreamMerge = Effect.fn("forkCheck.findLastUpstreamMerge")(function* (
  root: string,
  upstreamRef: string,
) {
  const [upstream] = yield* gitLines(root, ["merge-base", "HEAD", upstreamRef]);
  const merges = yield* gitLines(root, ["rev-list", "--merges", "--parents", "HEAD"]);
  for (const line of merges) {
    const [commit, ...parents] = line.split(" ");
    const fork = parents.find((parent) => parent !== upstream);
    if (commit === undefined || fork === undefined || !parents.includes(upstream!)) continue;
    const [base] = yield* gitLines(root, ["merge-base", fork, upstream!]);
    return { commit, fork, upstream: upstream!, base: base! } satisfies UpstreamMerge;
  }
  return yield* Effect.fail(`fork-check: no merge of ${upstreamRef} found in HEAD's history.`);
});

const fileAt = (root: string, revision: string, file: string) =>
  git(root, ["show", `${revision}:${file}`]).pipe(
    Effect.map((content) => content.toString()),
    Effect.orElseSucceed(() => ""),
  );

export const findLostForkTests = Effect.fn("forkCheck.findLostForkTests")(function* (
  root: string,
  merge: UpstreamMerge,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const retired =
    (yield* fs.readFileString(path.join(root, FORK_DELTA_DOC)))
      .split(/^## /m)
      .find((section) => section.startsWith(RETIRED_TESTS_SECTION)) ?? "";
  // Апстрим переносит тесты между файлами, поэтому название ищется во всех тестах.
  const hasTest = (title: string, revision: ReadonlyArray<string>) =>
    git(root, ["grep", "-qF", "-e", title, ...revision, "--", ...TEST_FILES]).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
  const changed = yield* gitLines(root, [
    "diff",
    "--name-only",
    "--no-renames",
    merge.base,
    merge.fork,
    "--",
    ...TEST_FILES,
  ]);
  const lost = yield* Effect.forEach(
    changed,
    Effect.fnUntraced(function* (file) {
      const upstreamTitles = new Set(testTitles(yield* fileAt(root, merge.base, file)));
      const merged = yield* fileAt(root, merge.commit, file);
      const missing = testTitles(yield* fileAt(root, merge.fork, file)).filter(
        (title) =>
          !upstreamTitles.has(title) && !merged.includes(title) && !retired.includes(title),
      );
      return yield* Effect.filter(missing, (title) =>
        // Тест, переименованный уже после слияния, есть в самом слиянии.
        Effect.all([hasTest(title, [merge.commit]), hasTest(title, [])]).pipe(
          Effect.map((found) => !found.includes(true)),
        ),
      ).pipe(Effect.map((titles) => titles.map((title) => ({ file, title }))));
    }),
    { concurrency: 8 },
  );
  return lost.flat();
});

const addedLines = Effect.fn("forkCheck.addedLines")(function* (
  root: string,
  from: string,
  to: string,
) {
  const byFile = new Map<string, Array<string>>();
  let lines: Array<string> = [];
  for (const line of yield* gitLines(root, [
    "diff",
    "-U0",
    "--no-renames",
    "--no-ext-diff",
    from,
    to,
    "--",
    ...SOURCE_FILES,
  ])) {
    if (line.startsWith("+++ ")) {
      lines = [];
      byFile.set(line.slice("+++ b/".length), lines);
    } else if (line.startsWith("+") && /\w{3}/.test(line)) {
      lines.push(line.slice(1).trim());
    }
  }
  return byFile;
});

export const findVanishedForkCode = Effect.fn("forkCheck.findVanishedForkCode")(function* (
  root: string,
  merge: UpstreamMerge,
) {
  const before = yield* addedLines(root, merge.base, merge.fork);
  const after = yield* addedLines(root, merge.upstream, merge.commit);
  const kept = new Set([...after.values()].flat());
  const files = yield* Effect.forEach(
    before,
    Effect.fnUntraced(function* ([file, lines]) {
      const candidates = lines.filter((line) => !kept.has(line));
      if (candidates.length === 0) return [];
      const merged = yield* fileAt(root, merge.commit, file);
      const gone = candidates.filter((line) => !merged.includes(line));
      return gone.length === 0 ? [] : [{ file, gone: gone.length, total: lines.length }];
    }),
    { concurrency: 8 },
  );
  return files.flat();
});

const forkCheck = Effect.fn("forkCheck")(function* () {
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const root = yield* path.fromFileUrl(new URL("..", import.meta.url));
  const upstreamRef = yield* findUpstreamRef(root);
  const merge = yield* findLastUpstreamMerge(root, upstreamRef);
  yield* Console.log(
    `fork-check: last upstream merge ${merge.commit.slice(0, 10)} (${merge.upstream.slice(0, 10)})`,
  );

  const vanished = yield* findVanishedForkCode(root, merge);
  if (vanished.length > 0) {
    yield* Console.log(
      "\nFork lines that merge dropped. Confirm upstream replaced each one on purpose:",
    );
    for (const { file, gone, total } of vanished) {
      yield* Console.log(`  ${gone} of ${total}  ${file}`);
    }
    yield* Console.log(`  Compare: git diff ${merge.fork.slice(0, 10)} HEAD -- <file>`);
  }

  const lost = yield* findLostForkTests(root, merge);
  if (lost.length > 0) {
    yield* Console.error(
      `\nThat merge lost ${lost.length} fork tests. Port each one to its new file, or name it under "${RETIRED_TESTS_SECTION}" in ${FORK_DELTA_DOC} if the feature is gone on purpose:`,
    );
    for (const { file, title } of lost) yield* Console.error(`  ${file}\n    ${title}`);
    return false;
  }

  const exitCode = yield* spawner.exitCode(
    ChildProcess.make(
      process.execPath,
      [path.join(root, "scripts/check-changed.ts"), upstreamRef, "--compact"],
      { cwd: root, stdout: "inherit", stderr: "inherit" },
    ),
  );
  return exitCode === 0;
});

if (import.meta.main) {
  Command.run(
    Command.make("fork-check", {}, () =>
      forkCheck().pipe(
        Effect.catch((error) =>
          Console.error(typeof error === "string" ? error : error.message).pipe(Effect.as(false)),
        ),
        Effect.flatMap((ok) =>
          Effect.sync(() => {
            if (!ok) process.exitCode = 1;
          }),
        ),
      ),
    ).pipe(Command.withDescription("Check that the fork's features survived the upstream merge.")),
    { version: "0.0.0" },
  ).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
}
