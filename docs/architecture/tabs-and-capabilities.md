# Tabs, capabilities and media

The tabs that ship, the capability switchboard (`config/capabilities.ts`) and the media pieces. The per-tab detail is in the [system map](../map/README.md). Overview: [Architecture](README.md).

## Tabs

The tabs are the ids in `FEATURES` (`config/features.ts`), in nav order. Each is a folder in `src/features/` with a
manifest (`feature.ts`); removing one is `pnpm feature:remove <id>`, and any subset (chat alone included) passes
every gate (`pnpm check:generators` proves it).

| Id (folder)    | Route                    | What it is                                                                                                                                                                                      | Capabilities                                                         |
| -------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `chat`         | `/chat/:conversationId?` | The assistant chat ([Chat feature](chat.md#chat-feature))                                                                                                                                       | `chat.*`                                                             |
| `lab`          | `/lab`                   | A model-evaluation console: Investigate, Manage, Test and Compare views (`?view=`), pinned to the rail's foot                                                                                   | `lab.compare` <!-- feature: lab -->                                  |
| `agents`       | `/agents`                | Agent tools: runs, assistants, spaces, knowledge, prompts, memory, connectors, tools (`?view=`) ([Agents feature](agents-documents-apps-plugins.md#agents-feature))                             | `agents.*` <!-- feature: agents -->                                  |
| `integrations` | `/integrations`          | The integrations directory (install with consent, settings, uninstall) and installed plugins (`?view=`) ([Developer platform](agents-documents-apps-plugins.md#developer-platform-and-plugins)) | `integrations.directory`, `plugins.*` <!-- feature: integrations --> |

Not tabs: `settings` (the settings dialog, a core surface) and `dev-gallery` (`/__gallery`, dev surfaces only;
`?tune` adds the live tuning panel, see [Branding pipeline](platform-and-brand.md#branding-pipeline)).

## Capabilities

`config/capabilities.ts` (`CAPABILITIES`) is the switchboard for optional behaviour that is not a whole tab. Each
switch's JSDoc says what it adds, what turning it off hides and how to remove it for good.

| Group            | Switches                                                                                                                                                                                                                                                                                 | Owner                                                                                                                                |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `chat`           | `attachments`, `editing`, `branching`, `thinking`, `toolCalls`, `citations`, `feedback`, `modelPicker`, `conversationActions`, `search`, `math`, `diagrams` (off), `canvas`, `temporary`, `assistantPicker`, `promptInsert`, `contextTools`, `usage`, `richCanvas`, `richComposer` (off) | `src/features/chat` ([Chat capabilities](chat-composer-and-modes.md#chat-capabilities))                                              |
| `commandPalette` | `enabled`                                                                                                                                                                                                                                                                                | `src/app/shell/command-palette`                                                                                                      |
| `notifications`  | `center`, `osNotifications`                                                                                                                                                                                                                                                              | `src/app/shell/notifications`                                                                                                        |
| `metrics`        | `webVitals`                                                                                                                                                                                                                                                                              | `src/app/metrics` ([Real-user metrics](performance.md#real-user-metrics))                                                            |
| `offline`        | `shellCache` (off)                                                                                                                                                                                                                                                                       | `src/platform/service-worker/shell-cache.ts`, `src/app/offline` ([Offline shell](performance.md#offline-shell))                      |
| `agents`         | `runs`, `assistants`, `spaces`, `knowledge`, `prompts`, `memory`, `connectors`, `tools`, `personalization`, `import`                                                                                                                                                                     | `src/features/agents` ([Agents feature](agents-documents-apps-plugins.md#agents-feature)) <!-- feature: agents -->                   |
| `lab`            | `compare`                                                                                                                                                                                                                                                                                | `src/features/lab` <!-- feature: lab -->                                                                                             |
| `apps`           | `code` (off), `inChat`, `publishing`                                                                                                                                                                                                                                                     | `packages/ui/src/Apps`, `src/app/apps` ([Apps](agents-documents-apps-plugins.md#apps))                                               |
| `integrations`   | `directory`                                                                                                                                                                                                                                                                              | `src/features/integrations` <!-- feature: integrations -->                                                                           |
| `plugins`        | `runtime`, `devMode`                                                                                                                                                                                                                                                                     | `src/app/plugins`, `packages/ui/src/Plugins` ([Developer platform](agents-documents-apps-plugins.md#developer-platform-and-plugins)) |
| `billing`        | `enabled`, `invoices`, `limits`                                                                                                                                                                                                                                                          | `src/app/billing` ([Platform and business](platform-and-business.md#platform-and-business))                                          |
| `i18n`           | `languagePicker`                                                                                                                                                                                                                                                                         | `src/copy/locale.ts`, `src/app/i18n` ([Platform and business](platform-and-business.md#platform-and-business))                       |
| `analytics`      | `events`                                                                                                                                                                                                                                                                                 | `src/app/analytics` ([Platform and business](platform-and-business.md#platform-and-business))                                        |
| `flags`          | `remote`                                                                                                                                                                                                                                                                                 | `src/app/flags`, `config/flags.ts` ([Platform and business](platform-and-business.md#platform-and-business))                         |
| `tours`          | `enabled`                                                                                                                                                                                                                                                                                | `src/app/tours` ([Platform and business](platform-and-business.md#platform-and-business))                                            |
| `media`          | `voiceMode`, `calls`, `screenShare`, `imageGeneration`, `imageEditing`, `videoPlayback`                                                                                                                                                                                                  | `src/features/chat/voice`, `calls`, `src/app/images` ([Media](#media))                                                               |

- **The contract:** with a switch off, its UI is absent (not disabled), its requests and subscriptions never
  start, and every gate stays green. Each switch has an off-state test (for example
  `tests/unit/shell/essentials-off.test.tsx`, `tests/unit/features/chat/capabilities-off.test.tsx`). Every switch's
  own off-state tests: [capabilities](../map/capabilities.md).
- **Folding:** code reads a switch exactly as `CAPABILITIES.<group>.<key>`. `tools/vite-plugin-capabilities`
  replaces each such read in `src/` with its literal in every build (web, Tauri, e2e, worker bundles), so a
  switched-off branch, the modules only it imports and the lazy chunks only it loads are dropped. Tests and the dev
  server read the real object, so tests can mock it. Copying a switch into another object, state or context
  defeats the fold.
- **Removed for good (L.11):** the groups of server mode (auth but the session, orgs, admin, the server admin's
  sections, security, privacy, the profile, developers, push, presence and paired terminals) are gone. Each one's
  recipe is `REMOVED_GROUPS` in `config/capabilities.ts` (what it deleted, where its kept pieces went, what it edited);
  `scripts/check-local-frontend.ts` keeps them out (its test plants each group's import and proves it refused).
- **Adding one:** [add-a-capability](../recipes/add-a-capability.md) (new groups go above the `// @gen:capabilities`
  anchor).

## Media

Voice, video and media (`CAPABILITIES.media`, [connect-media-backends](../recipes/connect-media-backends.md)). Every visual
is a library part (`packages/ui/src/Media`); the features hold the behaviour:

- **Voice mode** (`voiceMode`, `src/features/chat/voice`): the composer's voice button (assistant conversations and
  a new chat, where `Platform.voiceStream` exists) opens `VoiceMode`, lazy-loaded. A `VoiceSessionController`
  (an external store) drives the microphone in segments (`Platform.voiceStream`), the speech player
  (`Platform.audioOutput`) and the realtime `voice.*` traffic: push-to-talk, or hands-free through a voice activity
  detector (`vad.ts`); talking over a reply interrupts it (barge-in). When it ends, the turns the server saved join the
  timeline (`ChatRuntime.catchUp`, `state/catch-up.ts`, shared with messenger mode).
- **Calls** (`calls`, `screenShare`; messenger mode, `src/features/chat/calls`): one `CallController` per app
  (`getCallController`) over the call API, the realtime `call.*` events and a `CallTransport`: one peer connection
  to the backend's media server (`createSfuTransport`, negotiated over `call.signal`) or, in mock builds
  (`__API_MODE__`), local loopback streams (`createLoopbackTransport`). The chat manifest's overlay
  (`calls/CallOverlay.tsx`) shows the ringing call, the call (`CallStage`) and the minimised `CallDock` over every tab;
  the conversation header has the Call buttons, a call log line has Call back.
- **Image generation** (`imageGeneration`, `imageEditing`): `src/app/images` holds the shared behaviour (queries under
  `images`, the actions, `GenerationCard`, `ImageEditorDialog`), used by the chat's `image_generation` parts
  (`timeline/media-parts.tsx`, lazy) and the Images tab (Create and Gallery). The gallery is
  its own tab rather than part of Files: pictures have their own history (what each was made from) and actions, and
  Files stays removable on its own.
- **Media files** (`videoPlayback`): audio and video attachments play in place (`FilePlayer`: `AudioPlayer`,
  `VideoPlayer` with captions), from blob: URLs (`src/app/media/blob-urls.ts`).
