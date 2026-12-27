# Recipes

One recipe per task. Each is a short list of numbered steps that you follow in order, then the tests the change
needs, then the same finish line: **`pnpm verify` is green**. Read [AGENTS.md](../../AGENTS.md) first for the
golden rules, and [coding standards](../coding-standards.md) for how code must behave.

`pnpm check:docs` checks every recipe: each path, script, token and exported name in backticks must exist. If a
recipe names something that is not there, the recipe is wrong. Fix it, or report it.

## Tabs (features)

| Task                                       | Recipe                                                    |
| ------------------------------------------ | --------------------------------------------------------- |
| Add a tab (a feature with a page)          | [add-a-tab](add-a-tab.md)                                 |
| Hide a tab, reorder tabs, pick the `/`     | [hide-or-reorder-a-tab](hide-or-reorder-a-tab.md)         |
| Remove a tab for good                      | [remove-a-tab](remove-a-tab.md)                           |
| Add a section to the settings dialog       | [add-a-setting](add-a-setting.md)                         |
| Add a command palette entry                | [add-a-command](add-a-command.md)                         |
| Add a workbench module (an AI surface)     | [add-a-workbench-module](add-a-workbench-module.md)       |
| Make a tab open without a spinner          | [make-a-tab-load-instantly](make-a-tab-load-instantly.md) |
| Add a search source to the palette         | [add-a-search-source](add-a-search-source.md)             |
| Add a notification kind                    | [add-a-notification-kind](add-a-notification-kind.md)     |
| Add a nav badge (a count on a tab)         | [add-a-nav-badge](add-a-nav-badge.md)                     |
| Add an overlay a tab shows over every page | [add-a-feature-overlay](add-a-feature-overlay.md)         |
| Add a view to a tab's view switcher        | [add-a-tab-view](add-a-tab-view.md)                       |

## Data

| Task                                        | Recipe                                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Add an endpoint                             | [add-an-endpoint](add-an-endpoint.md)                                                       |
| Add a server-composed widget kind           | [add-a-dashboard-widget-kind](add-a-dashboard-widget-kind.md)                               |
| Connect a real backend                      | [connect-a-real-backend](connect-a-real-backend.md)                                         |
| Add a module to the reference backend       | [add-a-server-module](add-a-server-module.md)                                               |
| Connect a coding sandbox backend            | [connect-a-sandbox-backend](connect-a-sandbox-backend.md)                                   |
| Connect voice, calls and image generation   | [connect-media-backends](connect-media-backends.md)                                         |
| Connect the agent backends (MCP, RAG, runs) | [connect-agent-backends](connect-agent-backends.md)                                         |
| Prove a backend fits the contract           | [verify-your-backend](verify-your-backend.md)                                               |
| Let the desktop agent work on local folders | [enable-local-mode-safely](enable-local-mode-safely.md)                                     |
| Put the desktop window on a server          | [connect-the-desktop-app-to-a-server](connect-the-desktop-app-to-a-server.md)               |
| Add a tool to the coding agent's tool host  | [add-a-tool](add-a-tool.md)                                                                 |
| Add an editor language or a language server | [add-a-language-server](add-a-language-server.md)                                           |
| Add a machine reached over plain SSH        | [add-an-ssh-machine](add-an-ssh-machine.md)                                                 |
| See, sync and wipe working trees on devices | [working-trees](working-trees.md)                                                           |
| Pair every AutoHUB agent as a worker        | [autohub-agents-as-workers](autohub-agents-as-workers.md)                                   |
| Add an app block type                       | [add-a-block-type](add-a-block-type.md)                                                     |
| Host apps, run code apps                    | [connect-app-hosting](connect-app-hosting.md)                                               |
| Publish an integration in the directory     | [publish-an-integration](publish-an-integration.md) <!-- feature: integrations -->          |
| Write a plugin (manifest, bundle, dev mode) | [write-a-plugin](write-a-plugin.md)                                                         |
| Add a message part type                     | [add-a-message-part-type](add-a-message-part-type.md)                                       |
| Connect an approvals backend                | [connect-an-approvals-backend](connect-an-approvals-backend.md) <!-- feature: approvals --> |
| Plug in a research harness                  | [plug-in-your-research-harness](plug-in-your-research-harness.md)                           |
| Add a coding agent part type                | [add-an-agent-part-type](add-an-agent-part-type.md)                                         |
| Add an event to the event catalog           | [add-an-event-type](add-an-event-type.md)                                                   |
| Add an API scope                            | [add-an-api-scope](add-an-api-scope.md)                                                     |
| Connect files and messages                  | [connect-workspace-backends](connect-workspace-backends.md)                                 |

## UI library and visuals

| Task                                   | Recipe                                                        |
| -------------------------------------- | ------------------------------------------------------------- |
| Add a UI component                     | [add-a-component](add-a-component.md)                         |
| Add a gallery section                  | [add-a-gallery-section](add-a-gallery-section.md)             |
| Use the rich-text editor               | [use-the-rich-text-editor](use-the-rich-text-editor.md)       |
| Add an icon (base set or brand glyph)  | [add-an-icon](add-an-icon.md)                                 |
| Add copy, plurals or a language        | [add-copy-and-a-locale](add-copy-and-a-locale.md)             |
| Add or remove a language (translators) | [add-a-language](add-a-language.md)                           |
| Rebrand                                | [rebrand](rebrand.md)                                         |
| Try a design without code, save it     | [experiment-with-designs](experiment-with-designs.md)         |
| Offer a design variant as a theme      | [add-a-user-selectable-theme](add-a-user-selectable-theme.md) |
| How the accessibility settings work    | [accessibility-settings](accessibility-settings.md)           |
| Add a 3D view (a scene, a glTF model)  | [add-a-3d-view](add-a-3d-view.md)                             |
| Build your own approval card or kind   | [build-your-own-approval](build-your-own-approval.md)         |
| Add a Popout or Modal preset           | [add-an-overlay-preset](add-an-overlay-preset.md)             |

## Optional behaviour and the whole template

| Task                                            | Recipe                                                  |
| ----------------------------------------------- | ------------------------------------------------------- |
| Add an optional behaviour that is not a tab     | [add-a-capability](add-a-capability.md)                 |
| Make the web app open offline                   | [enable-the-offline-shell](enable-the-offline-shell.md) |
| Remove messenger mode (assistant-only chat)     | [remove-messenger-mode](remove-messenger-mode.md)       |
| Remove an agent tool (a view, a chat control)   | [remove-agent-tools](remove-agent-tools.md)             |
| Turn this template into your app                | [strip-the-template](strip-the-template.md)             |
| Configure or remove teams, sharing, projects    | [collaboration](collaboration.md)                       |
| Send crash reports to a service                 | [wire-crash-reporting](wire-crash-reporting.md)         |
| Report, block, mute, the queue, flagged replies | [moderation-and-safety](moderation-and-safety.md)       |
| Deep links, the share target                    | [push-and-deep-links](push-and-deep-links.md)           |

## Release and operations

| Task                                                                                   | Recipe                                                                    |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Record changes, version, changelog, SBOMs, secrets, releasing                          | [cut-a-release](cut-a-release.md)                                         |
| Publish a release: the public source, the downloads, the site                          | [publish-downloads](publish-downloads.md)                                 |
| Let the desktop app update itself                                                      | [ship-desktop-updates](ship-desktop-updates.md)                           |
| Install, use, script and package the command-line app (CLI)                            | [use-the-cli](use-the-cli.md)                                             |
| Transfer a Claude Code project mid-flight (memory, plans, ledger, workflows, chats)    | [transfer-from-claude-code](transfer-from-claude-code.md)                 |
| Use more folders, output styles, a status line, side questions and feedback in the CLI | [cli-session-features](cli-session-features.md)                           |
| Connect plans, payments and usage limits                                               | [connect-billing](connect-billing.md)                                     |
| Add an analytics event, wire a vendor                                                  | [wire-an-analytics-vendor](wire-an-analytics-vendor.md)                   |
| Add a remote feature flag                                                              | [add-a-feature-flag](add-a-feature-flag.md)                               |
| Add an onboarding tour (coach marks)                                                   | [add-a-tour](add-a-tour.md)                                               |
| Write help articles and What's new entries, feedback backend                           | [write-help-articles-and-changelog](write-help-articles-and-changelog.md) |
| Customise and deploy the landing and docs site                                         | [customise-and-deploy-the-site](customise-and-deploy-the-site.md)         |
| Let your own always-on Cuck Code update itself from a session                          | [self-update-your-own-cuck-code](self-update-your-own-cuck-code.md)       |
| Export conversations and documents (Markdown, JSON, HTML, PDF)                         | [export-formats](export-formats.md)                                       |
| Prove a weaker agent can work from the docs                                            | [run-a-handoff-proof-round](run-a-handoff-proof-round.md)                 |

## How to follow a recipe

- Do the steps in order. Do not skip a step because it looks done; check it.
- When a step runs a generator, read what it prints: it lists every file it created or edited, and the next steps.
- A generator that refuses changes nothing. Read its message, fix the cause, and run it again.
- Stuck? The tooling is the truth ([AGENTS.md](../../AGENTS.md), first paragraph). Do not silence a check.
