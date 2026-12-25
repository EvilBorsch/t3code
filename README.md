<p align="center">
  <a href="https://t3.codes">
    <img src="./assets/prod/t3-black-web-icon-192x192.png" width="80" height="80" alt="T3 Code logo" />
  </a>
</p>

<h1 align="center">T3 Code</h1>

<p align="center">The open-source control plane for coding agents.</p>

<p align="center">
  <a href="https://github.com/EvilBorsch/t3code/releases/latest"><strong>Download</strong></a> ·
  <a href="https://apps.apple.com/us/app/t3-code-remote-claude-more/id6787819824">iOS</a> ·
  <a href="https://play.google.com/store/apps/details?id=com.t3tools.t3code">Android</a> ·
  <a href="https://app.t3.codes">Web</a> ·
  <a href="./docs/README.md">Docs</a> ·
  <a href="https://discord.gg/jn4EGJjrvv">Discord</a>
</p>

<p align="center">
  <a href="https://t3.codes">
    <img src="./.github/readme/hero.webp" width="100%" alt="T3 Code on desktop with a finished Claude thread, next to the phone app asking to approve a command from Codex" />
  </a>
</p>

T3 Code runs the coding agents on your machine and gives them one fast interface. Start a thread at your desk, then approve the next step from your phone.

It works with Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, GitHub Copilot, and any [ACP](./docs/user/providers-acp.md) agent. If an agent is set up on your computer, T3 Code can control it.

## About this fork

This is a fork of [pingdotgg/t3code](https://github.com/pingdotgg/t3code). It started as the home of **account usage limits** in the UI; upstream has since shipped its own Limits tab and `/usage-limits` command, and the fork now builds its always-visible usage UI on top of upstream's data.

Install the desktop fork from [EvilBorsch/t3code Releases](https://github.com/EvilBorsch/t3code/releases/latest). In **Settings → About T3 Code**, choose **Update T3 from fork** to download a newer build from `main`, then confirm the restart. Compatible desktop releases update the app with a hot bundle. Releases that change the native shell or its loader use the platform updater. If `0.1.10011` fails to start with `Cannot find module '@ff-labs/fff-node'`, run the latest desktop installer over the existing installation. The desktop app and `t3 update` use the fork’s published releases from `main`. Linux updates use the AppImage or the `.deb` package. macOS builds are signed with the fork’s own certificate instead of an Apple Developer ID, so the first launch of a downloaded build needs **System Settings → Privacy & Security → Open Anyway**; in-app updates after that install on their own. Builds released before this signing was added need one manual reinstall from the DMG.

What the fork still carries on top of upstream:

- **Always-visible usage limits** — rings next to the composer send button for the selected provider (session, weekly, model-scoped weekly), each hover showing spent and remaining percent with the reset time; the same numbers appear on every provider row and as a section in the provider editor. The context window ring next to them is always on; upstream's "legacy" opt-in toggle is gone. Web and desktop only.
- **`t3 .` / `t3 open`** — open a directory in the installed desktop app as a new draft thread, with a pending-intent file so warm starts on macOS work too.
- **Search jumps to a project** — the sidebar Search opens Cmd+K (as in the old sidebar); picking a project there starts a new thread in it and expands its folder.
- **Providers are contacted only on demand** — T3 Code talks to a provider only while you use it in a thread, while Settings → Providers or Usage is open, or when you refresh. Launching the app or browsing threads sends nothing to providers, which matters when a provider is reachable only over a VPN.
- **OS file drops as mentions** — a file dropped from the desktop onto the composer becomes an absolute-path `@` mention when the app can resolve its path; images and everything else become attachments.
- **Turn-fold prompt previews** — each collapsed turn shows the prompt that started it and jumps back to it.
- **Codex model reroutes in the work log** — when Codex switches models mid-turn, the turn says so.
- **Agent tool groups** — choose what T3 adds to agents (visual replies, thread tools, pull request tools, browser, devices) in Settings → Browser; visual replies, thread tools and browser access are on by default, pull request tools and devices off.
- **Compact chip only on click** — on a stale Claude thread Enter sends with full history; clicking the Compact chip summarizes first, then sends.
- **Telemetry off by default** — product usage events and relay tracing stay off unless `T3CODE_TELEMETRY_ENABLED=true` is set (see [docs/user/telemetry.md](./docs/user/telemetry.md)).
- **OpenCode full access reaches outside the project** — both OpenCode adapters send an explicit `external_directory` allow, so a full-access OpenCode agent and its subagents are no longer confined to the workspace directory.

[**`diff_with_master.md`**](./diff_with_master.md) is the full handoff document for everything that differs from upstream — themes, rationale, pitfalls, and the open follow-ups left by the last upstream merge.

## What you get

- **Your subscriptions.** T3 Code does not resell tokens. It drives the agents you are already signed in to.
- **Every agent in one place.** Change models in the middle of a thread. Let Claude hand a task to Codex.
- **Desktop, web, and phone.** One server, and every client shows the same threads. There are apps for iOS and Android.
- **Remote ready.** Run agents on any machine. Connect over your local network, Tailscale, or [T3 Connect](./docs/user/remote-access.md).
- **Git built in.** Each thread can work in its own worktree. Review the diff, then commit, push, and open a pull request with one button.
- **Fast.** Performance is a feature here. We measure it, and we treat a dropped frame as a bug.
- **Open.** Source code is MIT licensed. If you don't like something, fork it under your own branding (see [Trademarks and forks](#trademarks-and-forks)).

## Install

### Desktop app

Download the Windows installer, macOS disk image, Linux AppImage, or `.deb` from the [fork releases](https://github.com/EvilBorsch/t3code/releases/latest).

If you haven't added the Extras bucket, run `scoop bucket add extras` before installing with Scoop.

### Command line

Use the `t3` command bundled with the desktop app, or download the matching CLI archive from the same release. Run `t3` to start the server and open the web app. Run `t3 update` to install the newest CLI release from the fork.

### Phone

Get the app from the [App Store](https://apps.apple.com/us/app/t3-code-remote-claude-more/id6787819824) or [Google Play](https://play.google.com/store/apps/details?id=com.t3tools.t3code). Then follow [remote access](./docs/user/remote-access.md) to connect it to your computer.

### Sign in to an agent

T3 Code needs one agent that is installed and signed in. For example, install [Claude Code](https://claude.com/product/claude-code) and run `claude auth login`, or install [Codex CLI](https://developers.openai.com/codex/cli) and run `codex login`.

[Provider setup](./docs/user/install.md#providers) has the steps for each agent. [Install T3 Code](./docs/user/install.md) covers nightly builds, AppImage, WSL, and NixOS.

## "Wait, what are you selling me?"

Nothing. We built T3 Code because we wanted the best possible development experience with agents. We were inspired by existing solutions like the Codex desktop app, Conductor, Claude Desktop and Cursor Glass, but none met our bar.

We wanted something performant, remote-ready, and truly open. If we ever go the wrong direction, we want you to have everything you need to fork the source code and build the tool that you want, under your own name and branding.

## Documentation

- [Install and first run](./docs/user/install.md)
- [Remote access from a phone or another machine](./docs/user/remote-access.md)
- [Permission modes](./docs/user/permission-modes.md)
- [Source control](./docs/user/source-control.md)
- [Connect outside agents over MCP](./docs/user/outside-agents.md)
- [FAQ](./docs/user/faq.md)

[All docs](./docs/README.md) has the full list.

## Contributing

We have limited review capacity. Small, focused fixes are the most likely to be merged. Features need an approved discussion first.

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) before you report a bug or open a pull request.
- Put feature requests in [Ideas](https://github.com/pingdotgg/t3code/discussions/categories/ideas).
- Build from source with the [development runbook](./docs/operations/00_development.md#first-checkout). The [architecture overview](./docs/internals/01_architecture.md) explains how it works.
- Get help in [Discord](https://discord.gg/jn4EGJjrvv).

## License

The source code in this repository is licensed under the [MIT License](./LICENSE).

## Trademarks and forks

The MIT license applies **only to the source code**. It does not grant any rights to T3 Tools, Inc.'s trademarks, branding, or trade dress, including the **T3 Code** name, wordmark, logos, and application icons.

If you fork, redistribute, or build on T3 Code's source code:

- **Use your own branding.** Replace the T3 Code name, wordmark, logos, and application icons in any public fork, redistributed build, website, package, or app store listing.
- **Be explicitly clear that your project is unofficial.** Do not use the T3 Code name, wordmark, logo, or branding in your own projects without making it unmistakably clear that your project is unofficial and not affiliated with or endorsed by T3 Tools, Inc.

Using our name, wordmark, logo, or branding in a way that suggests official status or affiliation is trademark infringement and unlawful. **Any project indicating or implying that it is an official version of T3 Code when it is not will be pursued to the full extent of the law.**

See [TRADEMARK.md](./TRADEMARK.md) for the full trademark and branding policy.
