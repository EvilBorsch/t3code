# Diff vs `origin/main` (fork branch `main`)

> Handoff document for **everything** on this branch that differs from `origin/main`
> (upstream `pingdotgg/t3code`; the default branch is `main`, there is no `master`).
> Published as [`EvilBorsch/t3code`](https://github.com/EvilBorsch/t3code). Written so a
> human or an LLM can continue without reconstructing intent from commits.
>
> This file describes the **current** delta only. Features upstream has since absorbed, or that
> its rewrites made obsolete, are listed once under _Absorbed or obsolete_ so nobody re-adds them.

**Sync status 2026-12-28:** merged `upstream/main` at `2246697f91` (+862 commits, mostly 731 fixes and 103 performance changes; the provider settings redesign (#65586) replaced `ProviderInstanceCard.tsx`, a Labs toggle folds background updates (§33), agents can read usage limits when allowed, T3 Code Wrapped; state migrations 183–190; `HOT_BUNDLE_COMPAT_SHELL_ABI_HASH` unchanged). Previous sync 2026-12-25 at `e64f19bac6b` (+365 commits in two merges: GitHub Copilot as a built-in provider, Bitbucket Data Center, user MCP servers started on first use, provider settings on mobile; the `@t3tools/contracts` and Effect barrels are gone, so fork files import their submodules; state migration 182; `HOT_BUNDLE_COMPAT_SHELL_ABI_HASH` unchanged). Previous sync 2026-12-23 at `34313831622` (+420 commits: about 320 fixes and 70 performance changes, telemetry tiers (§19), file links open in a dialog, optional deletion of old tool calls, Cursor SDK 1.7.0 (§30), state migrations 178–181; `HOT_BUNDLE_COMPAT_SHELL_ABI_HASH` unchanged). Previous sync 2026-12-22 at `146d4b690b` (+343 commits, mostly fixes and performance; Claude Opus 5.6 and Sonnet 5.6, Electron 44.13.3, state migration 177; `HOT_BUNDLE_COMPAT_SHELL_ABI_HASH` unchanged). Previous sync 2026-12-21 at `c107b68a91` (+3,782 commits: `/fork` from last reply, `:` local skill expansion in composer, sidebar environment filtering, thread group icons/colors/tints, `Ctrl+Tab` recent-thread switching, `Ctrl+Shift+,/.` reasoning effort shortcuts, interactive Home Screen widgets on mobile, Cohere Transcribe 2 local dictation & M4A voice messages, screen-sharing secret masking & inline pasted API key protection, GitHub PR artifacts view, automatic CLI updates opt-in per environment, per-account quota & reset times, open-thread-at-last-message, agent-arranged sidebar rows, MCP tools on mobile, terminal-opened URLs in thread browser, PR stack merge). Previous sync 2026-12-11 at `726c83dd12` (+519 commits: zero-token scheduled-task gate scripts, redesigned voice composer/settings, launched-thread caller wake, Linked environments out of Labs, Tab-complete default on in Settings → Threads, Antigravity transport/restart recovery & swarm watchdog fixes, Windows child-process cleanup, SQLite WAL & diff worker perf; `shellAbiHash` unchanged at `417655e4d9c16b2f`). Previous sync 2026-12-10 at `cfd39ab7a6` (desktop `0.1.15`, pnpm 12.26 / vite-plus 1.9, Effect 4.2, `apps/mobile-nitro`, thread pop-out windows, subagents panel, Settings → Tools MCP gateway/manager, Read-Aloud speech, upstream standalone PATH `agy update` & `oauth-personal` Keychain limits; `boringSidebarEnabled` returned to upstream default `false`, `autoResumeLimitedThreads` defaulted to `true`), 2026-12-02 at `2674f6dcaa` (General Translation v12 tagged-template `gt\`…\``+ catalog tree format, Antigravity usage limits restored via`agy usage --json`requiring`agy`1.5.22+, Grok Build SDK replacing Grok ACP), 2026-11-29 at `df2cbe3961`, 2026-11-25 at `21a96989b0`(upstream reworked telemetry
defaults: CI detection,`DO_NOT_TRACK`; the fork's opt-in is re-applied, see §19), and
2026-11-23 at `d1a6c35f73`(desktop`0.1.11`, migrations 103–110, Node `26.13.1`per`engines`). Upstream ships UI i18n (General Translation v12): fork UI strings go
through ``gt`…` `` / `<T>` / ``msg`…` `` with keys in every locale catalog (`apps/web/src/i18n/translations`,
mobile likewise), enforced by `t3code(no-untranslated-copy)`and`vp run i18n:check`. Since 2026-10-29 the
fork lives on `main`of`EvilBorsch/t3code`(local`main`tracks`fork/main`on macOS and`origin/main`on Windows); the older branches`fix-claude-usage-master`and`fix-claude-usage-master-merge-1028`are frozen. Never use GitHub's
"Sync fork" button: it would discard the fork's commits. The 2026-10-28 merge brought upstream's deletion of`LegacySidebar.tsx`(the`legacySidebarEnabled`setting now opens the "boring sidebar" mode of`Sidebar.tsx`), a rewritten composer and design,
pnpm 12 / vite-plus 1.4 (update the global `vp`with`vp upgrade`), and state migrations 062–072 —
063 drops the V1 projections, so a pre-merge build cannot reopen the migrated `statev2.sqlite`.
Re-check with:

```bash
git fetch upstream main
git rev-list --left-right --count upstream/main...HEAD
git diff --stat upstream/main...HEAD
```

**Upstream merge & OTA release routine:** on `main`, fetch the fork remote and upstream, fast-forward to fork `main` if it
is ahead, merge upstream `main` (`git merge upstream/main` on Windows where `origin` = fork and `upstream` = pingdotgg; `git merge origin/main` on macOS where `fork` = fork and `origin` = pingdotgg), resolve conflicts, verify, and **push to `EvilBorsch/t3code` `main`**.
"Verify" means `pnpm run test:fork` (`scripts/fork-check.ts`), run after committing the merge:

1. **Lost fork tests fail it.** Upstream renames test files (#55591 renamed every `…AdapterV2`), and a merge then drops the
   fork's cases without a conflict: 15 disappeared that way on 2026-12-21, and nobody saw what they guarded. Port each reported test to
   the new file. If the feature is gone on purpose, name the test under _Retired fork tests_ below.
2. **Dropped fork code is listed.** For each file, confirm that upstream replaced those lines on purpose.
3. **`check:changed` over the whole fork delta**: types, lint, i18n, knip, and every test beside a file the fork changes. That runs
   upstream's tests too, which catches a merge that brings back code upstream deleted.
   Browser tests run as their own step (fork change in `scripts/check-changed.ts`): next to 140 other files one Vite process serves
   their modules so slowly that they time out. The step also waits longer for the browser: after a lockfile change Vite
   rebuilds its dependency cache first, which can take over a minute.

`publish-hot-bundle.ts` runs the same check and publishes nothing when it fails (a repeat on the same files is instant). `--skip-checks` is
only for a dev box whose failures are all listed under _Follow-ups_ as failing there without the fork.

For ordinary JS/TS changes (and upstream merges without GitHub runners), publish a cross-platform hot-bundle OTA release locally with `node scripts/publish-hot-bundle.ts` (~40s, no GitHub runners — uploads `t3-hot-bundle-<version>.tar.gz` + `t3-hot-bundle.json` as `--latest`, emitting `HOT_BUNDLE_COMPAT_SHELL_ABI_HASH = "417655e4d9c16b2f"` so even pre-`v0.1.10018` installed shells accept the OTA). Installed apps on every platform and packaging layout (Windows `.exe`/`.zip`, macOS signed/unsigned `.app`, Linux `.deb`/`.AppImage`/extracted AppImage/unpacked `.tar.gz`, even without `app-update.yml`) check `t3-hot-bundle.json` first via `Electron.net.fetch` (respecting system/VPN proxy), always offer and activate newer fork hot-bundles for the running shell's `currentShellAbiHash` (relying on `boot.cjs`'s 2-attempt crash rollback if a bundle fails to start), never wipe the hot-bundle offer or fall through to `electron-updater`'s `"Please check update first"` on transient check errors, and update over the air via **"Update T3 from fork"** without needing GitHub runners. Treat every section below as fork-owned when resolving conflicts:
never take upstream's side of those files wholesale, and check §19 (telemetry) after every merge. Upstream's lint now rejects off-scale
Tailwind values and restyled `components/ui` exports (`shadcn/no-arbitrary-values`,
`shadcn/no-restyle`, `shadcn/no-raw-colors`); run `vp lint` on the fork files after every merge.

---

## 1. Always-visible usage limits (composer + provider list)

**Why.** Upstream ships the data (`ServerProvider.usageLimits`, Usage → Limits, the
`/usage-limits` composer banner) but shows it only on demand. This fork exists to keep spent
and remaining quota visible while working.

**What.**

- `apps/web/src/components/chat/ProviderUsageMeter.tsx` — one ring per window beside the
  composer send button for the selected provider. Badges: session `5h`, weekly `7d`,
  model-scoped weekly = model initial (Claude's `seven_day_<model>`), monthly `30d`. Fill is
  the spent share; colour is success, warning from 75%, error above 90%. Hovering any ring
  opens the full breakdown: every window with `% used · % left`, a bar, reset countdown plus
  absolute time, pace, and banked Codex reset credits.
- `ProviderUsageMeter.logic.ts` (+ `.test.ts`) — ordering, badges, expiry. A window whose
  reset has passed renders 0% with "waiting for fresh data" instead of a stale number.
  An account that cannot report (`unavailable`) or a failed probe draws nothing.
- `settings/ProviderUsageLimits.tsx` — the same rings on every enabled row of the provider list
  (`ProviderInstanceRow.tsx`; the column is narrow, so ring, badge and percent only) and a "Usage
  limits" section in the open provider (`ProviderInstanceDetail.tsx`), built on upstream's
  `LimitWindows` bars and placed after the account rows.
- `ChatComposer.tsx` passes `selectedProviderStatus` into `ComposerFooterPrimaryActions`
  (`chat/ComposerFooterControls.tsx`) as `usageProvider`; the meter renders first in that
  footer, then the context ring, then the Compact chip and send button. Upstream measures the
  resting actions' width, so the rings need no reserved padding.
- Clock is the shared minute tick (`hooks/useNowMinute`), never a per-component timer.
- Codex can report only a weekly window on some plans (`primary` = 7d, `secondary` null);
  a single `7d` ring is data, not a bug.
- Usage access (`ProviderInstanceConfig.usageAccess`) defaults to **allowed** unless explicitly
  set to `"denied"` (`ProviderInstanceRegistry.ts`, `UsageService.ts`, `ProviderInstanceDetail.tsx`),
  so Antigravity, Claude, and OpenCode limit rings work immediately after upgrades without
  manual opt-in (while §14 still ensures providers are contacted only on demand).
- Mobile keeps upstream's on-demand panel only.
- Upstream's closest feature is the **Usage** item of the thread details card (#26859, #26904; off
  by default, right-click the card or **Settings → Appearance → Thread details**). It is not a
  replacement: the card is inline only in a wide chat with the card pinned, and otherwise a popover
  that closes when the composer takes focus. The user chose to keep the rings (2026-10-29); the
  Usage item stays available as an extra.

## 2. Context window ring always on

Upstream deleted the composer's context ring, its `contextWindowMeterEnabled` setting and
`ContextWindowMeter.logic.ts` (#33131, 521ac7c218); context usage lives only in the thread details
card's "Context window" item, off by default. The fork keeps the ring: `chat/ContextWindowMeter.tsx`
(restored from upstream's last version, trimmed to the ring plus its hover popover; no "Compact
context" button, no loading placeholder) renders in the composer footer whenever the thread reports a
context window. `ChatComposer.tsx` derives the snapshot and passes it to `ComposerFooterControls.tsx`
(`activeContextWindow`); the compaction helpers it uses are upstream's `compaction.logic.ts`. There
is no setting left to bypass.

## 3. Send rechecks a logged-out provider before refusing

`chat/useComposerSend.ts` (`onSend`): when the selected provider's cached status is
`auth.status === "unauthenticated"`, the send first refreshes that instance (an explicit request,
see §14) and goes through if the recheck finds it signed in; otherwise it refuses with the server's
message, before any side effect. Sign in via the CLI, then just send again.
Upstream only blocks sends for Antigravity and excludes such providers from load balancing.
(The former Claude probe-cwd patch is absorbed, see below.)

## 4. Terminal / node-pty under packaged Electron

- `apps/server/src/terminal/NodePtyAdapter.ts` — resolves `node-pty`'s package dir through
  `app.asar` → `app.asar.unpacked` (and `node_modules.asar` → `.unpacked`) so `spawn-helper`
  is found. The package.json resolver is injectable through `NodePtyPackageJsonResolverRef`,
  next to upstream's `NodePtyModuleLoaderRef`. Upstream's desktop now ships a staged runtime,
  so the rewrite may never fire; it is a no-op unless the path contains `app.asar`.
- The "make the helper executable" once-guard is keyed by helper path, not one process-wide
  flag, so adapters with different resolvers each chmod their own helper.
- Tests in `NodePtyAdapter.test.ts` (runs the fake node-pty).

## 5. `t3 .` / `t3 open` → desktop workspace with a new draft thread

**UX.** `t3 .`, `t3 open .`, `t3 open <path>` resolve the directory, find the installed desktop
app (Nightly → Beta → Alpha → `T3 Code`, or `T3CODE_DESKTOP_BINARY` / `T3CODE_DESKTOP_APP`), hand it
an open-workspace intent, and the renderer creates the project if missing, waits until it is
in the read model, expands it and opens a **new draft** (pencil semantics, no server thread
until first send). `t3 <path>` with no server flag (any flag except `--cwd`) goes to the desktop
when one is installed; otherwise it falls back to upstream's default server command. Bare `t3`
always starts the server: dev runners launch it bare and configure it through env, so handing it
to an installed desktop app broke `vp run dev` (test in `cli/desktopLaunch.test.ts`).
`t3 start` / `t3 serve` stay explicit.

Upstream's closest feature is `t3 app [path]` (`cli/app.ts`, `DesktopAppActivation`), which only
works when the desktop app is already running; its "Install `t3` command" settings button only
puts the bundled server CLI on PATH, and its `t3 ./dir` starts a web server. Rebuilding
`t3 open` on top of `t3 app` would be a reasonable later simplification.

**Flow.**

```
t3 . / t3 open <path>
  → apps/server/src/binCli.ts → cli/open.ts (+ cli/desktopLaunch.ts)
  → write $T3CODE_HOME/userdata/pending-open-workspace.json
  → macOS: open -a "<app>.app" --args --open-workspace=<abs> --new-thread
     other: spawn the binary with the same args
  → desktop main: DesktopOpenIntent (argv | second-instance | pending-file)
  → DesktopWindow.dispatchOpenWorkspace (upstream's shared renderer dispatch, reveals the window)
  → DesktopOpenWorkspaceListener → openWorkspaceInDesktop() → project + draft → ack
```

**macOS specifics.** Launch Services does not reliably deliver argv to an already-running
Electron app, so the pending file is the real channel: the app reads it on cold start,
`second-instance`, `activate`, and a ~750ms poller for warm starts while it is frontmost.
Files older than 120s are ignored and deleted. Argv uses the `--open-workspace=<path>` form so
Chromium cannot insert switches between flag and value.

**Files.**

| Area          | Paths                                                                                                                                                                                                                                                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Shared        | `packages/shared/src/desktopOpenArgs.ts` (+ test; `./desktopOpenArgs` export in `packages/shared/package.json`) — arg serialize/parse, pending-file read/write/clear                                                                                                                                         |
| Contracts     | `packages/contracts/src/ipc.ts` — `DesktopOpenWorkspaceIntent` (`source: argv \| second-instance \| pending-file`), bridge `onOpenWorkspace` / `getPendingOpenWorkspace` / `ackOpenWorkspace`                                                                                                                |
| CLI           | `apps/server/src/binCli.ts` (root command), `cli/open.ts`, `cli/desktopLaunch.ts` (+ test; `DesktopAppResolver` reference so tests never launch the real app — upstream's `cli/app.test.ts` pins "no desktop installed")                                                                                     |
| Desktop main  | `app/DesktopOpenIntent.ts`, `app/DesktopApp.ts`, `main.ts`, `window/DesktopWindow.ts`, `ipc/channels.ts`, `ipc/methods/window.ts`, `ipc/DesktopIpcHandlers.ts`, `preload.ts`                                                                                                                                 |
| Renderer      | `apps/web/src/lib/openWorkspaceIntent.ts` (+ test), `components/DesktopOpenWorkspaceListener.tsx` (subscribes once the primary environment is connected), mounted from `AppSidebarLayout.tsx`                                                                                                                |
| Identity      | `app/DesktopEnvironment.ts` exposes `customUserDataDirName` for a custom `T3CODE_DESKTOP_APP_USER_MODEL_ID`; `app/DesktopUserData.ts` puts that build in `<appData>/<name>` (e.g. `com-t3tools-t3code-local-open`), so a local rebuild never fights the installed app's single-instance lock. Tests in both. |
| Local scripts | `scripts/t3-local.sh` (the `/opt/homebrew/bin/t3` symlink target; execs `apps/server/dist/bin.mjs`, unsets `T3CODE_DESKTOP_BINARY` unless `T3CODE_USE_LOCAL_DESKTOP=1`), `scripts/t3-code-desktop-local.mjs` (launch the rebuilt app with an isolated bundle id, debugging only)                             |

**Pitfalls.**

1. The installed app must be built from this branch: a stock build ignores
   `--open-workspace` and never reads the pending file.
2. Never hand-edit an installed `.app` (`Info.plist`, `app.asar`) — that broke launches once.
   Reinstall from the built zip.
3. The pending-intent ack exists for the cold-start race where IPC fires before React mounts:
   the renderer pulls the intent with `getPendingOpenWorkspace` once its listener subscribes, and
   `ack` clears it. Desktop main does not resend on a timer; a resend loop revealed the window
   every 500ms while the backend booted. Do not remove peek/ack without a replacement.
4. Do not reuse the server's `autoBootstrapProjectFromCwd` for this; different semantics.
5. With a desktop app installed, `t3 ./missing-dir` fails with "not a directory" instead of
   creating it, unlike upstream's documented `t3 <path>`.

## 6. Turn-fold prompt preview

Upstream's V2 timeline folds each response by `runId`. When a user message starts the
response, the fold row carries `userPromptPreview` (whitespace collapsed, ≤140 chars) and
`userMessageId`; both are null when a notification starts it. The preview is a button that
scrolls to the prompt, and collapsing a fold scrolls back to its prompt (decided in
`TurnFoldTimelineRow` from `row.expanded`), since a long turn leaves the viewport on the final
reply. `chat/MessagesTimeline.tsx`, `MessagesTimeline.logic.ts` (+ test).

## 8. Boring sidebar search opens Cmd+K; a project result starts a new draft

`boringSidebarEnabled` uses upstream's default (`false` in `packages/contracts/src/settings.ts`); **Settings → Labs → Boring sidebar** turns it on. Upstream covers what the fork used to patch into the legacy
sidebar: subagent threads are hidden by `filterSidebarV2VisibleThreads` (`partitionSidebarThreads`,
folders, counts, jump keys, sorting), and the active row is revealed by `sidebar/routeReveal.ts`,
including inside a collapsed folder. The fork keeps only:

- In boring mode the sidebar's **Search** row is a button that opens Cmd+K (threads, projects,
  settings), like the legacy sidebar, instead of upstream's inline thread-only filter
  (`SidebarThreadHeader` `commandPaletteSearch`). The default mode keeps the inline filter.
- `CommandPalette.tsx` `openProjectFromSearch` opens a **new draft** in the project (upstream
  opens its latest thread) and expands the project's folder with `sidebarFolderExpansionKeys(group)`.
- `DesktopOpenWorkspaceListener.tsx` (§5) expands with the same keys, built from
  `buildSidebarProjectSnapshots({ groupScratchProjects: true })`, so a stored `false` on a
  repository or scratch folder cannot win.
- Tests: "keeps subagent threads out of boring folders and drops a folder holding only subagents"
  in `Sidebar.logic.test.ts`; "starts a new draft in a searched project and expands its folder, not
  its latest thread" in `CommandPalette.browser.test.tsx` (replaces upstream's latest-thread test).

Known gap: picking the thread that is already open does not re-scroll (the route does not change).

## 9. Composer OS file drop → path mentions

`chat/composerFileDrop.ts` (+ test) — `planComposerFileDrop`: in a **local** environment
(upstream's `folderDropTarget(...) === "local"`), a dropped file whose absolute path the desktop
bridge resolves (`DesktopBridge.getPathForFile`, upstream's) becomes an `@` path mention. Images,
browser drops, path-less files and every drop into a remote environment go through upstream's
attachments. Upstream's own `addDroppedFolders` handles folders. Wired in `ChatComposer.tsx`
`addDroppedFiles`.

## 10. Codex model reroute notice in the work log

`apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts` — the `model/rerouted` handler
still updates the subagent model selection (upstream), then attaches a completed
`system_notice` turn item to the active turn: _"Model switched: gpt-x → gpt-y
(highRiskCyberActivity)"_. No active turn (child or finished turn) → nothing is shown. Test:
"shows a model reroute in the turn's work log" in `CodexAdapter.test.ts`. Claude's
`model_refusal_fallback` notice is upstream's. Known gap: Claude `retracted_message_uuids` are
not processed, so a refused partial answer can stay visible.

## 11. Syntax highlighter engine claim

`apps/web/src/lib/syntaxHighlighting.ts` — `claimSyntaxHighlighterEngine()`, called in
`main.tsx` before the first render. `getSharedHighlighter` keeps one highlighter per document
and the first caller picks the regex engine; without the early claim the diff panel could
create it on the JS engine and stall the chat. Upstream's call sites now pass
`PREFERRED_HIGHLIGHTER`, so the claim is mostly a guard; `@pierre/diffs` still defaults to
`shiki-js` for a caller that omits it. Test: `syntaxHighlighting.engine.test.ts` (asserts the
highlighter name).

## 12. Settings defaults (agent tool groups & usage-limit auto-resume)

`packages/contracts/src/settings.ts`:

- Since 2026-10-30 visual replies, thread tools and browser access default to on, pull request tools and devices to off (user's choice). With §15's `/mcp` filter, an agent without a group never sees its tools. Claude Code and Codex defer MCP tool schemas behind tool search, so an enabled group costs only its prompt text up front.
- Since 2026-12-10 `autoResumeLimitedThreads` (**Settings → Threads → Resume after usage limits**) defaults to `true` (upstream: `false`), while `boringSidebarEnabled` returned to upstream's default `false`.

## 13. Local macOS build signing

Unsigned builds left Electron's stock linker signature, which macOS cannot match to TCC
grants, so the app asked for folder access on every launch. `scripts/sign-macos-local.ts`
(+ test) is an electron-builder `afterSign` hook, wired by `scripts/build-desktop-artifact.ts`
for unsigned mac builds, that ad-hoc signs the bundle. The ad-hoc cdhash changes per build, so
macOS asks once per install; `T3CODE_DESKTOP_LOCAL_SIGN_IDENTITY=<self-signed cert>` gives an
identity that survives rebuilds.

## 14. Providers are contacted only on demand

**Why.** The user reaches providers only through a VPN; any automatic probe without it risks a ban.
Upstream probes every enabled provider at server start, every few minutes while any client is in
the foreground (every client always sends the generic `provider-status` scope), and from several
watchers. The fork's former chat-open refresh (all providers with `refreshModels`) is gone.
Client side: `makeBackgroundActivity` reports no `provider-status` scope until a screen retains one
(`packages/client-runtime/src/rpc/backgroundActivity.test.ts`, a fork file: upstream deleted its own).

**Rule.** The server contacts a provider instance only when:

1. a provider session for it is live (`ProviderSessionManager` retains it on the session scope;
   server-started turns — restart recovery, usage-limit resume, idle compaction, scheduled tasks —
   count as use);
2. a foreground client shows it: the Providers page (web Settings → Providers, mobile environment
   detail) retains a per-instance `{type:"provider-status", instanceId}` scope and checks once on
   open;
3. the user asks: plain/targeted refresh, `refreshModels`, `reloadSecrets`, updates, auth flows,
   and `limitsOnly` with `userInitiated` (Usage page, mobile limits view). A send to a cached
   signed-out provider rechecks it first (§3). Manually picking a different model in chat
   (`chat/useComposerSelection.ts`) triggers a one-shot targeted `refreshProviders({ instanceId })`
   when that provider's limits are missing, failed, expired, or stale (≥60s on cross-provider
   switch), so composer rings appear immediately without visiting Settings → Providers or starting
   background polling.

**Where.** `BackgroundPolicy` (`shouldContactProvider`, `retainProviderSession`,
`providerDemandChanges`) is the single gate; `ProviderHostLive` maps instance-scoped
`provider-status` to it, the generic scope is always false. `managedProvider` skips the startup,
interval and settings-change probes without demand and checks once demand appears (never checked,
stale, or a skipped settings change). `ProviderRegistry` answers workspace scans without demand with
the folder's last real scan or, failing that, the machine catalog as a complete snapshot, and
rescans those machine-answered folders once demand appears (`fresh` scans are explicit); it
refreshes limits only for providers in use unless `userInitiated`, and PATH rebuilds /
model-manifest changes probe only providers in use. A live session counts as demand even while
host power rules (locked/low power) pause page-driven polling. Managed Codex's startup `idle`
auth event refreshes only with demand. The Codex `auth.json` watcher, the
installed-version refresh (`server.ts`) and ACP sign-in method discovery wait for demand. Usage-limit
hubs keep polling while any foreground client exists (`shouldRunOpportunisticWork`).

## 15. Agent tool groups (what T3 adds to agents)

**Why.** Upstream always attaches its `t3-code` MCP server (~80 tools) to every provider session
and appends long orchestration and PR-linking instructions; tools a session may not use
(`preview_*`, `device_*`) were still listed and refused at call time. The user wants a request from
T3 to reach Claude Code / Codex like their own CLI, opting into T3 extras one group at a time.

**What.** Five server settings, project-scoped, under **Settings → Browser → Agent access**
(upstream removed the Integrations page; `/settings/integrations` redirects there):

| Setting                               | MCP capability                                         | Prompt text                                                                      | Default  |
| ------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------- | -------- |
| `enableAgentVisualReplies` (fork)     | `html` (fork; incl. `send_to_user`)                    | visuals section, Claude's `send_to_user` text                                    | on       |
| `enableAgentThreadTools` (fork)       | `orchestration`, `worktree`, `background-wait`¹        | orchestration instructions, handoff `t3_thread_read` hints, `t3_background_wait` | on       |
| `enableAgentPullRequestTools` (fork)  | `pull-requests`, `issues`                              | `<pull_request_linking>` (incl. upstream's `link_issue` sentence)                | off      |
| `enableAgentBrowserAccess` (upstream) | `preview`                                              | browser block                                                                    | on (§12) |
| `enableAgentDeviceAccess` (upstream)  | `device` (also needs upstream's `enableDeviceSupport`) | device block                                                                     | off      |

¹ only when the provider supports background waits (upstream's rule). The theme tools
(`t3_theme_read` / `t3_theme_set`) ride on `orchestration`. `tool_search` is always listed but its
results are filtered to what the caller may see.

`runtime_info` is always sent (Codex now gets it even without MCP). With every group off no
credential is issued and the `t3-code` server is not attached. With every group on, behavior is
upstream's.

**How.**

- `ProviderSessionManager.prepareMcpSession` grants exactly the enabled groups' capabilities
  (resolved per project, fail-closed for a missing project); an empty set clears and revokes the
  credential; a changed set rotates it. `McpSessionRegistry.issue` grants exactly what it is asked
  for. OAuth clients (`auth/McpOAuth.ts`) also get `html`.
- `mcp/McpHttpServer.ts` — `toolkitCapabilities` maps each toolkit to its capability; the auth
  middleware filters `tools/list` responses and answers `tools/call` for a hidden tool with a
  JSON-RPC "not found" error without running it. A coverage test fails when a registered tool is
  missing from the table: add every new upstream toolkit there. Upstream's `McpSchema.EnabledWhen`
  (used for `hiddenFromSubagents` / `hiddenWhileLinksOff`) and the newer `McpServer.visibility`
  (its deferred listing) would be the native mechanism; switching breaks upstream tests that expect
  the handler-level "capability missing" error. The filter runs after upstream's auth middleware.
- Device text (upstream #25661) follows the `device` group: `t3OrchestrationSystemPrompt(tools)`
  appends `T3_CODE_DEVICE_TOOL_INSTRUCTIONS` (OpenCode, Pi, ACP), `t3OrchestrationPrompt` re-sends it
  to Cursor conversations that lack it, Codex puts it in `t3_code_tools`, and Claude gets the
  ToolSearch variant plus upstream's `SubagentStart` hook. `AgentContextBudget.test.ts` measures
  Claude without device access, like upstream, so `agentContextBudget.json` stays upstream's.
- `packages/provider-core/src/server/mcpSession.ts` — `T3AgentTools` / `t3AgentTools(session)`;
  `orchestrationInstructions.ts` builds on upstream's short sections: the orchestration sections
  (incl. request_secret, environment and thread links) need thread tools, and in upstream's
  "Visuals and preview" section the inline-chart bullet needs visual replies and the `preview_*`
  bullet needs browser. With every group on the text equals upstream's.
  `t3OrchestrationSections(tools)` feeds Codex's numbered entries. `runtimeInstructions.ts` (PR
  block only with PR tools), `handoffBudget.ts`. Every adapter passes `T3AgentTools` instead of
  a `hasT3Mcp` boolean: `ClaudeAdapter` (upstream's `t3_background_wait` text only with thread
  tools), `CodexAdapter` via `buildCodexAdditionalContext` (upstream dropped
  `developer_instructions`), `provider-acp`, `provider-cursor`, `provider-opencode` (v1, v2),
  `provider-copilot`, `provider-muse`, `provider-pi` (`T3_PI_SYSTEM_PROMPT`, built in `mcpInjection.ts` with the PR block
  only with PR tools; upstream #31727 hard-codes a fallback in the extension, which a merge must not
  bring back: without T3 tools Pi gets no T3 text). Antigravity carries the PR block in its
  session system prompt (upstream), so `AcpAdapterRuntimeInput.t3Tools` gates that append too.
  `evals/mcp-tool-use/run.ts` and
  `AgentContextBudget.test.ts` measure with every group on. Expect small, mechanical merge
  conflicts at those call sites.
- `ContextHandoffDelivery.ts` / `ProviderTurnStartService.ts` drop `t3_thread_read` hints at
  delivery when the receiving session lacks thread tools.
- `packages/effect-codex-app-server/src/replay.ts` ignores `t3_code_*` `additionalContext` keys when
  matching `turn/start`, like `developer_instructions`.
- UI: `settings/IntegrationsSettings.tsx` (`AgentToolGroupSettings`, rendered on the Browser page),
  `ProjectDefaultsSettings.tsx`, `settingsSearch.ts`, `SettingsPanels.tsx`; mobile: the "Agent
  tools" section of the threads settings screen. User doc: `docs/user/project-settings.md` →
  Agent tools.

**Tests.** `ProviderSessionManager.test.ts` (capability sets per settings, overrides, rotation,
all-off), `McpHttpServer.test.ts` (filtered list, refused call, coverage), adapter tests for each
provider (prompt per tool set), `ContextHandoffBudget.test.ts`, provider-core instruction tests.

## 16. Claude prompt cache TTL survives 5-minute tail writes

Upstream's Compact chip (#16631, #17127, #17945) appears when a large Claude thread's prompt cache
looks expired, using the TTL of the latest response's cache write. Claude Code writes the
conversation prefix with 1h entries but sometimes only a short tail with 5m, so a turn ending on such
a write reported 5 minutes and the chip appeared after 5 minutes idle while the prefix stayed cached.
`ClaudeAdapter.ts` remembers per native thread which model wrote 1h (until the next
`compact_boundary`; a model switch forgets it, since each model has its own cache) and keeps
reporting 1h; sessions that only write 5m (API key, Bedrock, Vertex) keep 5 minutes. The memory is
not persisted across server restarts. The TTL also dates `promptCacheExpiresAt`, which upstream's
idle compaction (`IdleCompaction.ts`, "Before the cache expires" beta) schedules from; without
the fix that mode would compact ~3 minutes after a 5m tail write. Tests in
`ClaudeAdapter.test.ts` ("prompt cache TTL" scenarios, "dates the idle compaction deadline an
hour after a five-minute tail write").

## 17. OpenCode V2 full access reaches outside the workspace

V2's full-access rules (`sessionRules` in `packages/provider-opencode/src/server/v2/adapter.ts`)
sent only `*`, but the default `build`/`plan` agents carry OpenCode's `external_directory → ask`
rule and `*` did not override it, so full-access sessions prompted for every path outside the
project. The fork sends `*` and then an explicit `external_directory → allow`. (V1 is upstream's
now, see _Absorbed_.) Tests: `Adapters/OpenCode2Adapter.test.ts`.

## 18. Compact chip compacts only on click

Upstream's Compact chip (#16631, #17127, #25818 "Compact/Keep + tokens"; TTL in §16) is a
toggle that defaults to Compact, so Enter on a stale Claude thread starts a `/compact` run and
queues the message behind it. In the fork the chip is a one-shot action: Enter and the send
button always send with full history, and clicking the chip compacts first and then sends the
draft (with an empty composer it only runs `/compact`). The collapsed mobile composer's send
button sends directly. `ComposerPrimaryActions.tsx` renders the chip (upstream's look, no
pressed state), `ChatComposer.tsx` (`compactAndSend`) routes the click, `useComposerSend.ts`
passes `options.compactFirst`, and `ChatView.logic.ts` `planComposerTurn` compacts only with
`compactFirst` (test "sends with full history unless the Compact chip asked to compact first").
There is no keep-full-history state. Upstream's idle-compaction setting still applies: "When you
return" is this chip, "Never" hides it. The chip reads "Summarize {tokens} tokens of history";
`compactFirst` survives upstream's delayed sends (dictation finishing, images preparing), and a
fresh session never compacts first. Browser tests in `ChatView.browser.test.tsx`: "sends a Codex follow-up on
a cold Claude thread without compacting first" and "drops the compact offer while /clear is armed, and its chip
compacts before sending". User doc: `docs/user/providers-claude.md`. Upstream's **mobile app** (#34263) compacts stale
Claude threads before sending with no chip; that is upstream's and not covered by this section.

## 19. Telemetry forbidden

**Hard rule of the fork: nothing leaves the machine for T3's telemetry unless the user explicitly
sets `T3CODE_TELEMETRY_ENABLED=true`.** Upstream sends product events (`ingest.t3.codes` → PostHog)
and relay traces (Axiom) at the level chosen in Settings, "minimal" by default (#56412). In the fork that
level counts only after the opt-in: without the variable the status is locked to `off`, Settings shows the
lock, and neither a saved level nor `T3CODE_TELEMETRY_TIER` turns anything on. Managed policy and
`DO_NOT_TRACK` still win over the opt-in. Agent feedback reports go out through `AnalyticsService.record`, so
the same gate covers them.

Every guarded line carries a `ФОРК-ТЕЛЕМЕТРИЯ` comment. **When resolving a merge, never take
upstream's side of these lines**; upstream rewrites them regularly (2026-11-25: CI detection and
`DO_NOT_TRACK`; 2026-12-23: tiers), and a silent auto-merge can flip the default back on.

| Layer                                                                                 | Fork line                                                                                                                                                           | Upstream default it replaces                                   |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Everything the server and desktop send (product events, relay traces, health reports) | `packages/shared/src/otelEnvironment.ts` `resolveTelemetryStatus`: locked to `off` unless `T3CODE_TELEMETRY_ENABLED` is true                                        | the level saved in Settings, `minimal` when unset; `off` on CI |
| Web client before the server reports its status                                       | `apps/web/src/lib/telemetryFleet.ts`: `readStoredLockTier() ?? "off"`                                                                                               | the client's own choice                                        |
| Relay tracing in the web renderer                                                     | `apps/web/src/cloud/publicConfig.ts` `relayTelemetryEnabled()`: `false` outside a window and for the hosted app; otherwise the desktop bridge or the server answers | `true` in both cases                                           |

Tests that pin the defaults: `AnalyticsService.test.ts` ("does not send batch requests when telemetry is
$case"), `otelEnvironment.test.ts`, server `cloud/relayTracing.test.ts` ("reports the server's relay tracing
policy to clients"), web `lib/runtime.test.ts` (hosted app and browser without a server answer export nothing),
desktop `ipc/methods/window.test.ts`. User docs: `docs/user/telemetry.md` and `docs/user/faq.md` (opt-in wording,
keep it on merges). After every upstream merge:

```bash
git grep -n "ФОРК-ТЕЛЕМЕТРИЯ"     # 3 code sites + test notes must still be there
git grep -n "resolveTelemetryStatus(" -- apps packages ':!*.test.ts'   # every sender must go through it
```

Not covered: the mobile app (store builds are upstream's; crash reports default on with their own
**Send crash reports** toggle, mobile relay tracing has no toggle) and **Publish agent activity**
(a relay feature for mobile notifications, not telemetry; Settings → Sharing & access).

## 20. Thread titles come from the thread's own model

Upstream titles every thread with the **Text generation model** setting. The fork titles it with
the thread's own model at its lowest reasoning effort (first `effort` / `reasoningEffort` choice
the provider lists), with no fallback model; a model with upstream's `supportsTextGeneration: false`
counts as unable. If the thread's provider cannot generate text, or
generation fails after its retries, a first-message title becomes `UNTITLED_THREAD_TITLE`
("Untitled", `provider-core/server/threadTitleContext.ts`), and `Orchestrator.ts` arms title
generation again on the next user message while the thread still has that title (unless the user
renamed it to that title themselves, upstream's `titleRenamed`). A failed manual
**Regenerate title** keeps the old title. The Text generation model row and its search entry are
gone from Settings → Threads; the stored `textGenerationModelSelection` still drives commit
messages, branch names and PR text unless Writing & review sets its own model.
`ThreadTitleRegenerationService.ts` (+ test "titles a thread with its own model at the lowest
reasoning effort", "leaves the thread untitled when its model cannot title it"). User doc:
`docs/user/thread-sidebar.md`.

## 21. Antigravity 5xx / `UNAVAILABLE` backoff retry and auto-continue

Upstream only auto-continues Antigravity turns on a mid-turn `404` (`resumeWith: "continue"`,
one immediate retry). Transient server/capacity errors (`503 UNAVAILABLE: No capacity available`,
`502 Bad Gateway`, `500 INTERNAL`, `504`) failed the turn immediately and required manually
typing "continue". `apps/server/src/provider/acp/AntigravityTurnOutcome.ts` now returns
`resumeWith: "continue"` with `resumeRetry: { maxAttempts: 5, baseDelayMs: 5_000, maxDelayMs: 30_000 }`
for `httpStatus >= 500 || status === "UNAVAILABLE"`. `packages/provider-acp/src/server/adapter.ts`
supports multi-attempt `resumeRetry` with exponential backoff (respecting `failure.resetAt` when
present), reports `{ attempt, maxAttempts, retryDelayMs }` via `Provider retry` items, and cancels
the pending retry sleep immediately on `interruptTurn` (Stop) or a manual steer. Tests in
`AntigravityTurnOutcome.test.ts` and `AcpAdapter.test.ts` ("retries resumable 5xx failures with
backoff, recovers, exhausts, and cancels on interrupt").

## 22. System `agy` gets one-click updates

**Why.** The user runs the system `agy` (`%LOCALAPPDATA%\agy\bin`, found via `PATH`) because agfix
patches only that binary and its watchdog re-patches it after updates. Upstream offers updates only for
T3's managed runtime, so an outdated PATH `agy` silently lost features (usage limits need 1.5.22+).

**What.** `Drivers/AntigravityDriver.ts`: when the probe (or `resolveMaintenance`) resolves an
executable outside the managed `versions/` directory, it forks the (rate-limited, on-demand) release
manifest check and exposes a native `update` action (`<agy> update`, lock `antigravity-native`,
explicitly stripping `AGY_CLI_DISABLE_AUTO_UPDATE`). The advisory compares the last-handshake
version with the manifest release, so the generic settings badge, update button and launch
notification apply; when `enableProviderUpdateChecks` is off, `versionAdvisory` still keeps
`canUpdate: true` and `updateCommand` (matching Claude/Codex/OpenCode) and shows the last known
release (§26), and
`canUpdateProvider` (`packages/client-runtime/src/providerUpdate.ts`) keeps one-click updates clickable when
`compatibilityAdvisory` reports an outdated/unsupported version. `afterUpdate` reads
`<agy> --version` once (the probe never spawns agy) so post-update verification sees the new
version. Never switch a PATH user to the managed runtime: agfix would not patch it. The macOS
Keychain fallback for usage limits is gone: upstream now stores the token in a file, so an account
signed in before the 2026-12-21 merge must sign in once in **Settings → Providers**.
`AntigravityProvider.ts` resets the 5-minute usage throttle on explicit `refreshUsage`, bypasses the
throttle whenever limits are missing, `probeFailed`, or contain an expired window, clears the
throttle timestamp on `probeFailed`, and handles `snapshot.refreshUsage` even when `usageLimits` is
still `undefined` (while `antigravityUsageLimits.ts` tolerates non-JSON notice lines around the
JSON payload and allows 45s for cold `agy` unpacks). Tests in `AntigravityDriver.test.ts`,
`antigravityUsageLimits.test.ts`, `AntigravityProvider.test.ts`, and
`ProviderUpdateLaunchNotification.logic.test.ts`.

## 24. Hot-bundle CommonJS fallback for packaged native modules

**Why.** After a JS hot-bundle OTA update, `boot.ts` patches CommonJS `Module._nodeModulePaths` and
`NODE_PATH` so `require()` resolves packaged native modules from `app.asar/node_modules`, whereas
ESM `import("ffi-rs")` ignores both and fails with `ERR_MODULE_NOT_FOUND`. On Windows that caused
`DesktopManagedPolicy` to fail, making `DesktopWslEnvironment.isAvailable` return `false` and hiding
all WSL settings from the UI.

**What.** `apps/desktop/src/updates/loadPackagedModule.ts` (+ test) tries the static dynamic
`import()` first (preserving dev, Vitest `vi.mock()`, and non-hot-bundle behavior) and falls back
to CommonJS `require(specifier)` when dynamic import fails in a detached hot bundle. Wired into
`DesktopManagedPolicy.ts`, `WindowsForeground.ts`, `MacProcessAuditToken.ts`,
`GlobalShiftShortcutWorker.ts`, `ChromiumKeys.ts`, and `PasskeyBackendMac.ts` without bumping
`HOT_BUNDLE_SHELL_LOADER_VERSION`, so existing installed shells receive the fix over OTA.

## 23. Antigravity inherits global CLI MCP config

**Why.** Claude Code, Codex, and OpenCode already inherit MCP servers configured in their CLI homes,
whereas upstream's isolated `GEMINI_HOME` linked/copied only `skills`, `plugins`, `AGENTS.md`,
`GEMINI.md`, and `config/skills.json`, leaving `~/.gemini/config/mcp_config.json` out.

**What.** `apps/server/src/provider/antigravityAuthSupport.ts`: adds `["config", "mcp_config.json"]`
to `antigravityUserConfigFiles` so `prepareAntigravityProfile` symlinks it on POSIX (macOS/Linux)
and copies it on Windows alongside the other global user config files (while keeping text-generation
temp profiles isolated). On both POSIX and Windows, an untracked profile `mcp_config.json` that is
an empty placeholder (`""`, `"{}"`, `{"mcpServers":{}}`) or identical to `~/.gemini` is replaced/adopted
so existing profiles receive CLI MCP updates while customized profile-owned files stay untouched.
Tests in `antigravityAuthSupport.test.ts`.

## 25. Harness plugin sync & toggle (Antigravity, Claude Code, Codex, OpenCode)

**Why.** Plugins installed via CLI (e.g. `agy plugin install`) lived in `~/.gemini/config/plugins`, which T3 Code's isolated Antigravity `GEMINI_HOME` never referenced; global `~/.gemini/config/AGENTS.md` was also missed, and T3 Code had no UI to enable or disable installed harness plugins.

**What.**

- `apps/server/src/provider/antigravityAuthSupport.ts`: adds `["config", "AGENTS.md"]` and `["config", "GEMINI.md"]` to `antigravityUserConfigFiles`, generates `profile/config/plugins.json` referencing `~/.gemini/config/plugins` and inheriting `~/.gemini/config/plugins.json` (retiring legacy symlinks to avoid duplication), and syncs `plugins` enable/disable entries from `~/.gemini/config/config.json` into `profile/config/config.json` while preserving profile-local keys such as `swarm`.
- `apps/server/src/provider/Drivers/AntigravitySkills.ts`: discovers plugin skills from `profile/config/plugins.json`, `~/.gemini/config/plugins.json`, and `plugins/` directories, deduplicating by canonical directory and plugin name.
- `apps/server/src/mcp/AgentPlugins.ts` (+ `AgentPlugins.test.ts`), `packages/contracts/src/agentTools.ts`, `packages/contracts/src/rpc.ts`, `apps/server/src/ws.ts`, `packages/client-runtime/src/state/server.ts`, `apps/web/src/components/settings/ToolsSettingsPanel.tsx`: lists plugins across Antigravity, Claude Code, Codex, and OpenCode with zero duplication and exposes `tools.agentPlugins` / `tools.setAgentPluginEnabled` + a **Harness plugins** toggle section in **Settings → Tools** (writing back to each harness's real config: `~/.gemini/config/config.json` + isolated Antigravity profiles, `~/.claude/settings.json`, `~/.codex/config.toml`, and `~/.config/opencode/opencode.json` + `.t3-disabled-plugins.json`).

## 26. An explicit provider check reaches every provider

**Why.** "Refresh provider status" on the Providers page failed as a whole when one instance could not
refresh its models (a signed-out Antigravity was enough), so no provider showed an update. With
`enableProviderUpdateChecks` off, the user's setting, even an explicit check found no new versions.

**What.** `ws.ts` (`serverRefreshProviders`): a check of all providers logs one instance's
`refreshModels` failure and goes on; a check of a single instance still reports its reason.
`ProviderRegistry.ts` (`invalidateModelCaches`, explicit checks only) always refreshes the version
source and resolves the latest versions itself when background checks are off.
`maintenanceResolver.ts` (`lastKnownProviderVersion`): with background checks off, automatic status
reads show the last known version and never touch the network. Tests: `ws.test.ts`,
`ProviderRegistry.test.ts`, `maintenanceResolver.test.ts`, `AntigravityDriver.test.ts`.

## 27. Escape does not stop a run

**Why.** Upstream (#50351) made Escape stop the running turn whenever the composer is empty or focus is
outside a text field, so closing a menu with one press too many killed a run. The user asked to remove it.

**What.** `packages/shared/src/keybindings.ts` has no default rule for `thread.stop`; the command stays
assignable in Settings. Startup also wrote the old default into every saved `keybindings.json`, so
`LATE_DEFAULT_KEYBINDINGS` in `apps/server/src/keybindings.ts` (`thread.stop:unassign-escape`) turns that
exact rule into an unassigned one, once. A merge that brings the default back changes nothing for those
configs, but new installs would get it again. Tests: "unassigns the saved Escape shortcut that stopped
runs, once" (`keybindings.test.ts`), "Escape in the empty composer leaves the run going, and only Stop stops
it" (`ChatView.browser.test.tsx`, replaces upstream's "shows Stop as Stopping" test).

## 28. Search lists threads newest first

**Why.** Upstream orders found threads by match quality times use, so dates in the list jump around.

**What.** Rank still decides which threads fit in the list; `listNewestFirst` (`paletteSearch.ts`) then
orders them by the date their row shows (`ThreadSearchSubject.shownAt`: last message or run), and message
matches by the message's date (`rankMessageMatches` option `newestFirst`). It covers Cmd+K on web and both
mobile apps, and the sidebar and mobile list searches, where `searchThreadList` returns one `results` list
instead of `titleMatches`, so an upstream merge that concatenates the two again fails the type check.
The open thread stays last in Cmd+K. Upstream raises one leading message match to the top; the fork ignores
that mark in thread lists, and in Cmd+K `insertLead` (`threadSearch.ts`) places the match among the threads by
its date. The server, the `t3_thread_search` tool, and the composer's `@` picker
keep upstream's rank. Tests: "lists title and message matches together, newest first by the date on the
row" (`threadSearch.test.ts`), "lists found threads newest first, however well they match"
(`CommandPalette.logic.test.ts`), "lists title and message matches across shelves by date"
(`threadList.test.ts`).

## 29. Claude's safeguards stop the thread

**Why.** Claude Code answers a safeguard refusal by moving the session to a weaker model and going on.
The user wants the thread to stop, stand out in the sidebar, and offer to reword the message or move to
another model.

**What.** `ClaudeSettings.safeguardAction` (`stop` by default, `switchModel` for upstream's behavior) becomes
the SDK flag setting `switchModelsOnFlag` in `makeClaudeQueryOptions`, above `~/.claude/settings.json` and below
an explicit `--settings`. `refusal_fallback_prompt` must stay out of `supportedDialogKinds`: declared, it turns
the stop into a dialog. A result with `stop_reason: "refusal"` fails the run with
`SAFEGUARD_STOPPED_ERROR_CODE`, which clients already receive as `lastErrorCode`, so the protocol is unchanged.
`resolveThreadListStatus` shows it as `action` ("Needs you"), which a visit does not clear, unlike `failed`; settling the thread does.
`deriveSafeguardStop` (`packages/client-runtime/src/state/threadSafeguardStop.ts`) picks the message to reword and
the run to fork from, skipping earlier stops. It needs `turnItems`, which ChatView's outline leaves out, so
ChatView reads it through `selectSafeguardStop` (`threadSelections.ts`). The notice is `SafeguardStopBanner.tsx` on web and
`SafeguardStopCard.tsx` in both mobile apps. The banner's rewind target needs the full timeline rows, not ChatView's
filtered ones, or a turn that background work started is dropped with the stopped one. `rewindToMessage` became `restoreMessageToDraft`, which a fork calls
without a rewind. `stableClaudeQueryOptions` drops `switchModelsOnFlag`, so upstream's recorded Claude transcripts keep
matching.

**Continue on fallback model** sends the ordinary `manualContinuationOfRunId`; continuing a run that ended with
`SAFEGUARD_STOPPED_ERROR_CODE` is the consent, so the protocol is unchanged. `ProviderTurnStartService` reads the
continued run's error and sets `allowSafeguardFallback` on the turn; only `ClaudeAdapter` reads it. A resumed turn always
opens a new process, there with `switchModelsOnFlag: true`. The next turn reopens the process, or, when background work or
a wakeup would be lost, turns the flag off through `applyFlagSettings`. Claude Code picks the fallback model, T3 keeps no
table of them. `deriveResumableRunId` must not return a safeguard stop: the composer's Resume and Enter are not consent.
The clients send the stopped run's model, not the composer's pick. A continuation has its own empty message, so
`deriveSafeguardStop` looks past it for the one to reword.

Tests: "reports terminal API failure for safeguard refusal", "stops on a safeguard by default", "a continued safeguard
stop may fall back, and the next message stops again in $name" (`ClaudeAdapter.test.ts`), "continuing a safeguard stop
allows the fallback model for that turn only" (`ProviderTurnStart.story.ts`), "continuing a safeguard stop keeps the
stopped turn's model and releases the held queue" (`ChatView.browser.test.tsx`), `threadSafeguardStop.test.ts`, "editing the stopped message keeps the turn a background task
started before it" (`ChatView.browser.test.tsx`), `SafeguardStopBanner.browser.test.tsx`, "keeps a safeguard stop waiting on the user after the
thread was opened" (`threadInbox.test.ts`).

## 30. Cursor background commands under an older shell

A hot bundle runs with the native packages of the installed shell, so new code can meet an older `@cursor/sdk`.
Upstream's SDK 1.7.0 keeps background commands after a run by itself, and its `backgroundShell` hook returns nothing.
SDK 1.5.5, inside shells built before 2026-12-23, kills a command unless the hook returns `true`, so
`listenForBackgroundShells` (`CursorAgentSdk.ts`) still answers. Drop this once no installed shell carries 1.5.5.
Test: "reports only the current agent’s background shell starts and exits in order" (`CursorAgentSdk.test.ts`).
After a merge that bumps a package from `scripts/lib/cli-external-packages.ts`, check the new code against the
version in the installed app.

## 31. Failed Codex subagents report their error instead of stale progress

**Why.** Upstream's `CodexAdapter` drops `failureMessage` and `failureErrorInfo` when `finalizeCodexTurn` finishes a
failed native subagent turn: `subagent.result` stays `null` and no `error` item is written to the child thread.
Every client then renders the stale last `progress` (usually the last bash command) in red beside the failure icon,
hiding why the subagent actually stopped (`usage_limit_exceeded`, `cyber_policy`, etc.).

**What.** `resolveCodexTurnFailure` (`CodexAdapter.ts`) is shared between `makeRootTerminalEvent` and failed native
subagent finalization. When a subagent turn ends with `status: "failed"`, `finalizeCodexTurn` emits a
`makeProviderFailureTurnItem` into the child thread (replacing any active retry item instead of duplicating it) and
passes `result: failure.message` to `emitSubagentTaskUpdate`, so web, desktop, mobile, and parent wake summaries all
surface the real error.
Tests: "records a failed subagent's error as its result and child error item instead of stale command progress",
"uses the subagent error notification when turn/completed fails without an error message" (`CodexAdapter.test.ts`).

## 32. A turn whose provider process died continues by itself

**Why.** Upstream continues turns only after T3 itself restarts. When the provider process died mid-turn (seen on
2026-12-25: `agy` 1.6.4 lost its stdin, `read /dev/stdin: bad file descriptor`, exit 1), the thread stayed on
"Provider error" until the user typed "continue".

**What.** `cutOffByProviderExit` (`RestartBackgroundNote.ts`): a failed run whose failure code is in
`PROVIDER_PROCESS_EXIT_CODES` and whose prompt was delivered goes through the existing restart continuation, for every
provider. Same setting, prompt and guards (Stop, archived, snoozed, pending approval); at most 3 continuations in a
row, counted from the chain of runs without a time window. Invariants to keep in a merge:

- `handleRunUpdate`, Stop, `run.interrupt` and `restartBlocksAutoSettlement` (`Orchestrator.ts`) consider any `failed`
  run, not only one that was itself a continuation.
- `writeReleasedWorkNote` (`ProviderSessionManager.ts`) uses another effect id while the run is still `running`:
  otherwise its effect runs early, does nothing, and takes the id the failed run needs.
- An ACP turn held open by background work fails with the process exit error, not a bare `transport_error`.
- `AntigravityPromptFailure.ts` shows the reason from agy's own log (`ACP server run error: …`); a full disk keeps
  `provider_storage_full`, which is not continued.

Tests: "Spec: Provider Process Exit Continuation" (`RestartAndRecovery.story.ts`), "classifies an agy exit after …" and
"ends a run held open by a running command on …" (`AntigravityAdapter.test.ts`). E2E with a real server and a fake
`agy`: `node apps/server/e2e/provider-exit/run.ts`.

## 33. Progress reports fold under the answer that replaced them

**Why.** Upstream keeps every `final_answer` reply of a settled turn visible. ACP agents mark each substantive reply
before a background wakeup that way (#62576), and each reply before a delegated task's wake is kept too (#59425), so an
agent that reports after every subagent left a pile of "done with X, waiting for Y" above its result.

**What.** `selectSupersededTurnFoldReportIds` (`packages/shared/src/turnFoldReplies.ts`): a later substantive reply
folds earlier reports unless they are 1.5 times longer than it. It always applies; upstream's Labs toggle "Fold
background updates" (`selectSupersededTurnFoldUpdateIds`, `foldBackgroundUpdates`) works on top of it and stays off by
default. Invariants to keep in a merge:

- The first reply after a steer answers the user and never folds; neither does the reply before the first wake of a
  delegated task.
- Clients apply it to settled turns only (`deriveFoldRetainedAssistantEntryIds` on web, `deriveFeedFoldRetainedAssistantIds`
  in `client-runtime`), in the normal and zen views. Server paging sees texts cut short, so it keeps sending every
  `final_answer` reply.

Tests: "an agent that reports after each subagent it waits for" (`MessagesTimeline.logic.test.ts`), "folds the reports
an agent wrote while waiting for subagents under its result" (`threadFeed.test.ts`), "keeps the answer before delegated
tasks report, not every report they woke" (`turnFoldReplies.test.ts`).

## 34. OpenCode threads resume after a 9router limit

**Why.** 9router reports an exhausted limit as HTTP 503 with the real status and wait only in the text:
`[codex/…] [429]: The usage limit has been reached (reset after 21m 54s)`. OpenCode 2.x types that as
`provider.internal`, so the thread showed a provider error without a reset time and usage-limit recovery never armed.
OpenCode also retried on its own for hours, waiting at most 15 minutes at a time.

**What.** The OpenCode 2.x adapter (`packages/provider-opencode/src/server/v2/adapter.ts`) reads the wait from the text
and reports a `usage_limit` failure with `resetAt`; the existing recovery then resumes the thread after every limit, not
only the first. Invariants to keep in a merge:

- Only `[429]` is a limit. 9router appends "(reset after …)" to bad tokens, unsupported models, and outages too.
- A wait over 15 minutes ends the turn at once, so T3 resumes it at the reset. OpenCode sits out shorter ones, and T3
  takes over when its retries run out.
- An OpenCode subagent keeps waiting on its own: T3 resumes threads, not subagents.

Tests: the "9router" cases in `OpenCode2Adapter.test.ts`. End to end with the real OpenCode and a stub router:
`node apps/server/e2e/opencode-router-limit/run.ts`.

## 35. LAN addresses behind a proxy VPN

**Why.** Every machine runs a VPN. Windows lists its tunnel (`happ-xray`, `172.19.0.1/30`) before the NIC, so pairing
links and routes named an address that only exists on that machine, and a phone on the same Wi-Fi could not connect.

**What.** `isTunnelMac` and `isPointToPointNetmask` in `packages/shared/src/hostClassification.ts`:

- Pairing links (`DesktopServerExposure.ts`, `startupAccess.ts`) take a tunnel (all-zero MAC) only when nothing else is
  external.
- Routes sent to clients (`DirectEndpoints.ts`) drop `/30` tunnels, which have no room for another device. WireGuard and
  Tailscale networks also have an all-zero MAC but reach other devices, so they stay listed.

Tests: "advertises the NIC ahead of a VPN tunnel listed first" (`DesktopServerExposure.test.ts`), "pairs over the NIC
ahead of a VPN tunnel listed first" (`startupAccess.test.ts`), "skips a proxy VPN's point-to-point tunnel but keeps a
WireGuard network" (`DirectEndpoints.test.ts`). End to end with the VPN on: `node apps/server/e2e/lan-address/run.ts`.

## 36. Tests for reverting a turn that links a folder on Windows

Upstream's `removeNewLinks` (`GitVcsDriver.ts`) keeps a revert from deleting files behind a junction the turn made. Only
the tests are fork code: "reverting a turn that …" and "reverting a turn keeps a folder link that was there before it"
(`GitVcsDriver.test.ts`) run the whole sequence of `CheckpointService` against a real Git for Windows, including staged
links, which upstream's test does not.

## 37. Paired devices and machine links do not expire

**Why.** Upstream ends a paired device or a machine link after 30 idle days, and it has to be paired again.

**What.** `UNTIL_REVOKED` (100 years) in `apps/server/src/auth/EnvironmentAuth.ts` replaces both 30-day windows. Sessions
that are still valid move to it the next time they renew. Browser cookies, outside MCP agents, T3 Connect and the
one-hour access tokens keep upstream's lifetimes; revoking works as before.

Tests: "keeps a paired device signed in …" and "keeps a peer link until …" (`EnvironmentAuth.test.ts`). End to
end with a shifted clock: `node apps/server/e2e/session-lifetime/run.ts`.

## Retired fork tests

Titles of fork tests removed on purpose; `scripts/fork-check.ts` reads this section and does not report them.

- "falls back to electron-updater when shell ABI mismatches": the OTA now activates on any shell ABI.

## Non-product files in the delta

- `README.md` — fork section.
- `docs/user/usage.md` — two sentences on the composer rings.
- `diff_with_master.md` — this file.

---

## Absorbed or obsolete (do not re-add)

| Former fork feature                                                                                                | Upstream now                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Usage-limit **data** path (`providerUsage.ts`, `ProviderUsageMonitor`, registry overlay, `ServerProvider.usage`)   | `ServerProvider.usageLimits`, `ProviderUsageLimitsIngestion`, Limits tab (#9507). Only the UI in §1 is fork code.                                                                                                                    |
| Thread message search (FTS5 migration, `searchThreads` RPC, palette)                                               | Upstream `searchThreads`, in-thread find (`mod+f`). Only the order of results is fork code (§28); the live DB's migration ledger matches upstream.                                                                                   |
| Claude `model_refusal_fallback` handling and its work-log notice                                                   | `ClaudeAdapter` emits a `system_notice` itself. The V1 `ProviderRuntimeIngestion` mapping was deleted with V1.                                                                                                                       |
| Hard-coded Claude catalog (Opus 5 / xhigh)                                                                         | Remote model manifest (#9084).                                                                                                                                                                                                       |
| Claude logged-out detection (`unauthenticated` status)                                                             | Upstream's `apiProvider` model; a logged-out Claude reports `ready`. See follow-ups.                                                                                                                                                 |
| `ProviderStatusBanner` preferring the server message                                                               | Upstream does the same.                                                                                                                                                                                                              |
| Assistant item id namespacing (`AcpSessionRuntime` export + test, "empty Cursor replies after `session/load`")     | `packages/provider-acp` namespaces ids per runtime and blocks `session/load` replay; the V2 ACP adapter scopes ids by turn; Cursor now runs on the Cursor SDK.                                                                       |
| Warm thread cache healing (`isReusableThreadDetailCache`)                                                          | V2 client cache is schema-versioned (`ORCHESTRATION_THREAD_CACHE_SCHEMA_VERSION`) and drops undecodable entries; bounded windows persist with their cursor, so "no user message" is a valid state. Fix corruption by a version bump. |
| Changed-files tree auto-expand (≤12 files)                                                                         | Upstream's `ChangedFilesCard` remembers its own expanded state and starts collapsed.                                                                                                                                                 |
| Context-ring padding (`pr-28/pr-20/pr-12`)                                                                         | Upstream measures the composer's resting actions width.                                                                                                                                                                              |
| Claude probe in a neutral directory (`os.tmpdir()`)                                                                | Upstream probes from the server `stateDir` (233e70b3b2), also neutral and fast.                                                                                                                                                      |
| Legacy sidebar patches (subagent filter, active-row reveal, `useRevealActiveThreadRow`, `Sidebar.reveal.test.tsx`) | `LegacySidebar.tsx` deleted (#21039); boring sidebar filters subagents (`filterSidebarV2VisibleThreads`) and reveals via `sidebar/routeReveal.ts` (#23519, #25234).                                                                  |
| Fork FTS5 palette hooks (clear scope, reveal row)                                                                  | Upstream indexed Cmd+K search (#24343) and route reveal widens a hiding project scope. Only "expand the folder" remains (§8).                                                                                                        |
| MCP tool catalogs per session capability (fa65fe8b78)                                                              | Per-request caller isolation is upstream's. Hiding tools by capability is back as §15's `/mcp` filter (one server, filtered per caller), not one server per capability set.                                                          |
| Terminal attach never dropping an `error` event as a duplicate (`Manager.ts`)                                      | The startup failure is in the snapshot itself (`TerminalSessionSnapshot.error`, #37088), so every attachment gets it once.                                                                                                           |
| Context-window toggle row, search entry and legacy-target id removed from settings (§2)                            | Upstream deleted the setting and the ring itself (#33131). Only the restored ring remains (§2).                                                                                                                                      |
| OpenCode V1 full access `external_directory → allow` (`openCodePermissionRules`, subagents)                        | Upstream sends it itself (#35401, 166cb00897); its "maps runtime modes…" test covers it. Only V2 remains (§17).                                                                                                                      |

---

## Building and installing

```bash
node scripts/build-desktop-artifact.ts --platform mac --target dmg --arch arm64 \
  --build-version <apps/desktop version>-nightly.<YYYYMMDD>.<n>
ditto -x -k release/T3-Code-<version>-arm64.zip /tmp/t3-install
codesign --verify --deep --strict "/tmp/t3-install/T3 Code (Nightly).app"
rm -rf "/Applications/T3 Code (Nightly).app" && mv "/tmp/t3-install/T3 Code (Nightly).app" /Applications/
```

Rebuilds web + server + desktop, so `t3` (symlink → `scripts/t3-local.sh` →
`apps/server/dist/bin.mjs`) updates with it. Never keep a second `.app` copy around: same bundle
id, and macOS TCC ping-pongs folder prompts between them. The previous zip in `release/` is
the rollback; a V2 build's data lives in `statev2.sqlite`, so rolling back to a V1 build reads the
untouched `state.sqlite` and misses everything done since.

## How to validate

```bash
# merge losses, then types, lint, i18n, knip and the tests of the whole fork delta;
# some upstream sidebar tests assert English weekday names
LANG=en_US.UTF-8 pnpm run test:fork

# manual
cd /some/project && t3 .      # installed app focuses, project appears, new draft opens
t3 .                          # again while the app is open: same, via the pending file
t3 start --no-browser         # explicit server still works
```

## Follow-ups (not done)

- **Logged-out Claude.** Upstream reports a logged-out Claude as `ready`; re-adding an
  `unauthenticated` status needs a rule that does not mislabel Bedrock.
- Claude reroute: process `retracted_message_uuids` (§10).
- Usage rings on mobile.
- **On-demand providers (§14).** A provider whose settings change outside the Providers page (for
  example in `settings.json`) shows the old status until it is next used or the page is opened.
- **MCP group filter (§15)** parses `/mcp` POST bodies and does not filter SSE-framed
  `tools/list`; porting it to `McpSchema.EnabledWhen` needs upstream's handler-error tests adjusted.
- **PR-watch wake text** (`pullRequestWatch.ts`, `PullRequestWatchReactor.ts`) names
  `watch_pull_request` even when PR tools were switched off after a watch started.
- **Mobile tracing** (`apps/mobile/src/features/observability/tracing.ts`) is not gated by §19.
- **Pending-file poll (§5)** reads the state dir every 750ms for the app's lifetime; an
  `fs.watch` or a poll bounded to `activate`/`second-instance` would do.
- `t3 open` writes the pending file under the shell's `$T3CODE_HOME`; an app started by Launch
  Services does not see that variable, so the hand-off silently does nothing when it is set.
- Turn-fold preview (§6) shows mentions as raw `[name](/abs/path)` markdown.
- The unauthenticated send gate (§3) checks only the primary model selection.
- Upstream tests that fail only on a macOS dev box (not fork code): `scripts/build-npm-launcher.test.ts`
  (`/var` vs `/private/var`) and desktop `DesktopLinuxUrlHandler.test.ts` theme icons
  (case-insensitive filesystem).
- **Windows dev box (2026-11-20 merge).** About 35 tests fail only on Windows: POSIX path
  assertions (`/` vs `\`, `C:\` drive), symlink `EPERM`, `chmod` execute bits, `cmd.exe` instead of a
  POSIX shell, `process.getuid` missing (Claude task-output tailing), plus `Orchestrator.control-reads`
  needing Node 26's `StatementSync#stat`. Upstream CI runs Ubuntu/macOS only. Fork-only tests in that
  set: `cli/desktopLaunch.test.ts` (2), `terminal/NodePtyAdapter.test.ts` (chmod), desktop
  `DesktopUserData.test.ts` (custom profile path); making them path-agnostic is open.
- Rebuild `t3 open` on upstream's `t3 app` activation, and ship it in a real release, so `t3 .`
  works without building from this checkout.
