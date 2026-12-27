---
title: Use Claude Code inside {appName}
summary: Run a project's sessions on Claude Code with your Claude account, and keep the history, memory, handoffs and files in {appName}.
category: work
keywords: claude code, claude account, subscription, pro, max, usage, engine, memory, handoff, attachments, model, swarm, machines, screenshot, crew, autohub
features: code
related: work-in-an-area, start-a-conversation
updated: 2026-11-22
order: 30
---

## What it does

A project can run its sessions on **Claude Code** instead of {appName}'s own agent. Each message you send runs the
real `claude` program as your Claude account, in the project's folder. It uses that account's usage, not your API
keys. You keep working in {appName}: the session, its history and its memory stay here.

## Sign in and pick the account

1. Open **Settings › Claude Code accounts** and add your Claude account.
2. Choose **Sign in**, then **Start Claude Code's sign-in**. Claude Code's own sign-in runs, and the card shows its
   link: choose **Open the sign-in page**, sign in with Anthropic, copy the code the page shows, paste it in the
   field and choose **Send the code**. {appName} types the code into Claude Code and keeps no copy; it never sees your
   password or token. The terminal itself is under **Show the terminal** if you need it.
3. Make the account your **default**, or pick it for one project. A project without its own account uses your
   default.

The session header's **Runs on** line then names Claude Code and the account, and the composer's model menu says
**Runs on Claude Code as** your account. That menu lists Claude Code's models (Opus, Sonnet, Haiku, or Claude Code's
default). It has no **Auto**, because routing only applies to {appName}'s own agent.

## What {appName} keeps

- **History.** Every message and reply is saved in the session, with the tools Claude Code used and the cards you
  answered. Work you do in a terminal with `claude` in the project's folder is read in as a session too.
- **Memory.** Each message starts with your pinned notes and the notes that match what you asked. Claude Code can
  recall, remember, correct and forget notes, and what it learns is learned by {appName} as well.
- **Handoffs.** When a reply ends, the project's handoff says where the work stopped and which files changed. The next
  session starts from it, on Claude Code or on {appName}'s agent. The brief, plan and decision log come with it.
- **Tools.** Claude Code gets the tools {appName}'s own agent has in the session, except the ones Claude Code already
  has (files, commands, git, the web, its todo list and notebooks). That includes the projects, the documents, earlier
  sessions, approvals, the working trees and asking you a question, and also the swarm, your machines and their
  screens, a crew, tests and test runs, previews, schedules, SSH targets, skills and the rest. Wiping a working tree
  always asks you first.
- **Files.** A picture you attach is shown to Claude Code when it is a PNG, JPEG, GIF or WebP of up to about 3.75 MB.
  Every attached file, a larger picture too, is copied to a folder of {appName}'s own outside the project, so nothing
  lands in your repository, and Claude Code is told where to read it. The copies are removed when you delete the chat
  or the project.

## What Claude Code can reach

- **The swarm.** When this computer is paired with others on your network, Claude Code sees them (`list_swarm`). It can
  take, finish and post work in their queues, and run a command on a machine one of them lends you
  (`run_on_swarm_machine`).
- **Your machines and their screens.** It lists your machines and runs a command on one (`run_on_machine`). When the
  session holds a lease on a machine, `screenshot_page` with `screen: true` shows Claude Code that machine's own screen
  as a picture. Use this to test a game, a kiosk or a TV dashboard on the device itself. Taking a picture of a screen
  counts as an action, so you are asked first, the same as for a command on that machine.
- **A crew.** It can start crew members (`start_subagent`) and wait for their answers (`wait_for_subagent`). Each
  member also runs on Claude Code, on the same Claude account. When a member wants to do something, you get the card,
  and it says which member asked. Claude Code also has its own helpers (its Task tool), but those do not show in the
  session's crew card and are not asked about here, so ask for {appName}'s crew when you want to see and approve what
  each member does.
- **Its own tools beside {appName}'s.** For language servers, schedules and skills, Claude Code has tools of its own
  too. {appName}'s say so in their descriptions. Its schedules run later on {appName}'s server, after Claude Code's
  run has ended. Its skills are the project's skill library in {appName}.
- **What it asks first.** Reading, and noting work in a queue, never asks. Anything that changes something is decided
  by the session's mode, the same way as for {appName}'s agent. In Plan it is refused. In Ask, Auto-edit and Auto you
  get a card in the session first, and nothing runs until you allow it. (In Auto, {appName}'s agent asks its reviewer
  first; Claude Code asks you instead, so a session on a Claude account never spends the project's API pools on a
  reviewer.) In Bypass it runs. While the session has a plan waiting for approval, nothing runs until you approve it.
  Claude Code does not ask you a second time.

## Test on AutoHUB agents

If {appName} is linked to AutoHUB, its fleet agents can be your machines too:

1. In AutoHUB, open {appName}'s page, then **Connect › Machines**, and offer the agents you want to test on.
2. Use agents on version **0.1.70 or later**. Older agents take only shell commands, not tool calls, so screenshots and
   tool calls do not work on them.
3. Put the session on the agent (a lease), then ask Claude Code to run the dashboard and look at the screen with
   `screenshot_page`.

## What is billed where

- Messages on Claude Code use your **Claude account's** usage. The cost Claude Code reports is shown under the
  account. For a subscription it is the equivalent cost; you are not billed for it.
- {appName}'s own background work, such as learning notes from a session, runs on your **API keys**. It never uses your
  Claude account.
- When the account reaches its limit, the project's setting decides: stop and tell you, use the account's extra usage,
  or continue on {appName}'s agent with your API keys until the account resets.
