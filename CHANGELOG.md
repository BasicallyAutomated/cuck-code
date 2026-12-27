# Changelog

What changed in each release, newest first, written for the people who use the app. Entries come from `.changes/`
fragments (`pnpm change <patch|minor|major> "…"`), collected by `pnpm release:version`
(docs/recipes/cut-a-release.md). Never rewrite a released section.

<!-- release:next (new releases go below this line) -->

## 0.3.2 — 2026-12-26

### Fixes and improvements

- An app folder made by any earlier version opens in this one. Going from 0.3.0 to 0.3.1 could stop with "changed after it was applied", because notes inside the app's own database files had changed.

## 0.3.1 — 2026-12-26

### Fixes and improvements

- In a Claude Code chat, a message you resend keeps its work after a restart or a usage limit, and Claude Code's own summaries show as dividers.

## 0.3.0 — 2026-12-25

### New features

- Machines: an AutoHUB agent that cannot reach this app on your network (another house, a laptop away from home) now connects its worker through AutoHUB, encrypted end to end, and works like any other machine: on the board, with its own leases and transfers.
- Inside AutoHUB: Full screen is a setting in your profile menu, ticked while on. AutoHUB no longer hangs its own Full screen control over the top of the app (in the way on a phone held upright); Esc still leaves full screen.
- Install with one line on macOS, Linux and Windows, then `cuck open` shows the app in your browser. A project can be connected to its GitHub or other Git repositories: see what is new, merge it into your own version, push your work back. New project offers the app's own source, to make your own version of it that later releases merge into. A chat opens on its newest messages at once.

### Fixes and improvements

- Security: the desktop updater's TLS (rustls 0.23.46) fixes RUSTSEC-2026-0346 to 0349, and the app moves to Tauri 2.12.3 (updater 2.14.0).
- Security: the desktop app moves to Tauri 2.12.5, and its TLS certificate checks (rustls-webpki 0.103.16) fix RUSTSEC-2026-0382.
- Security: the desktop updater unpacks Windows updates with zip 9.5.1 (tauri-plugin-updater 2.14.1), which fixes RUSTSEC-2026-0367 to 0369, RUSTSEC-2026-0429, 0545 and 0548.
- Sign-ins to the page shared on your network now last through a restart of the app, and a window the server signed out says it was signed out of the server, with Sign in again, instead of an error on every page. Turning the page off, or switching it between HTTPS and plain HTTP, signs everyone out.
- In chat, the logo beside a reply is now the one mark that watches: while the model works, the <•> opens into an eye (the < turns up into the lid, the > flattens into the line under the red pupil, which looks around), and closes back into the logo when the reply ends. Its colours stay the logo's; with reduced motion it switches without the animation.
- Deploys: accepting a deploy card works whenever you get to it, also after the agent's turn that asked has ended; the update starts, and the session's next turn is told what became of it.
- Deploys: one card per deploy. In Ask mode the agent's deploy request no longer asks "may it run?" before filing the deploy card; the card is the decision, and it still waits for you in every mode.
- Spending: a Claude Code session's cost is now each turn's own. Every turn of a resumed Claude Code session used to be recorded with the whole session's cost so far on top of its own, so a long session's spend read many times too high (and the supervisor could warn of spending that had not happened). Rows already recorded are not changed.

## 0.2.0 — 2026-12-07

### New features

- Accounts: the first person to open a new install sets up the admin account. Admins add people, reset passwords and
  make organizations with roles (owner, admin, member, guest). Your profile picture switches between Personal and
  your organizations.
- Projects belong to a person or an organization. Share any project with chosen people. Admins see everyone's
  projects in their own view.
- Sign in through AutoHUB: open Cuck Code from AutoHUB and you land in your own account. The first time, you create
  one or link the account you already have. Several AutoHUBs can be paired at once.
- Each AutoHUB business becomes an organization here, with its people added automatically.
- Machines are used only by the people an admin assigns them to. AutoHUB machines can follow their Stockyard
  assignee.
- What's new shows once per person, on whichever device you open first.
- The desktop app updates itself: it checks for signed updates and installs them when you say so.

### Changes

- People who aren't admins work in a sandbox on this machine: no unsandboxed shell, commands, previews or tool
  servers, and Claude Code, Codex and OpenCode sessions are for admins.

## 0.1.0 — 2026-10-16

### New features

- The first version.
