# Write a plugin

A plugin is third-party code that plugs into the app through the extension points its **manifest** declares, and runs
only in the **apps sandbox** (the same opaque-origin frame as code apps). It talks to the app only through the plugin
bridge, which checks every request against the manifest's permissions. The runtime is `src/app/plugins`
(capability `plugins.runtime`); the frame and the bridge are the library's `PluginFrame`
(`packages/ui/src/Plugins/PluginFrame`). Two samples ship in the mock: "Word count" and "Quick note"
(`src/mocks/integrations.mock.ts`).

## 1. The manifest

A JSON object (`PluginManifest`, `src/api/contract/plugin-manifest.ts`):

```json
{
  "manifestVersion": 1,
  "id": "acme.word-count",
  "version": "1.0.0",
  "name": "Word count",
  "publisher": "Acme",
  "description": "Counts the words of any message.",
  "permissions": ["messages.read", "notify"],
  "contributes": {
    "messageActions": [{ "id": "count-words", "title": "Count words", "icon": "count" }]
  }
}
```

- **Permissions** (`PLUGIN_PERMISSIONS`): `storage` (its own key-value store), `notify` (a short notice),
  `messages.read` (the text of the message an action runs on, and message events), `conversations.read` (the open
  conversation's id and title), `composer.write` (add text to the composer; only the person sends). Ask for the least.
- **Extension points** (`contributes`): `commands` (⌘K palette), `panels` (a side panel it draws),
  `messageActions` (a message's More menu; `roles` to limit them), `settingsSections` (a section it draws in the
  settings dialog, in its `group`: one of `SETTINGS_GROUP_IDS`, Advanced when absent), `tools` (functions the assistant may call, with a JSON Schema `inputSchema`).
- **Events** (`events`): catalog events it handles (`src/api/contract/events.ts`, those with `plugins: true`), each
  also needing its `pluginPermission`.
- `icon` is one of `PLUGIN_ICONS`; ids are lowercase with hyphens; tool names snake_case.

Check it with `validatePluginManifest` (`src/api/contract/plugin-validate.ts`): the app and the server both run it,
and the dev-mode loader lists its problems with their paths.

## 2. The bundle

One script, run after the plugin runtime, which gives it `window.plugin`:

```js
plugin.onMessageAction('count-words', async ({ message }) => {
  const words = (message.text ?? '').trim().split(/\s+/u).filter(Boolean).length;
  await plugin.ui.notify(`${words} words`);
  return { words };
});
```

| API                                  | Needs                | Does                                                            |
| ------------------------------------ | -------------------- | --------------------------------------------------------------- |
| `plugin.onCommand(id, fn)`           | a declared command   | runs when the person picks it in the palette                    |
| `plugin.onMessageAction(id, fn)`     | a declared action    | `fn({ message: { id, role, text? } })`                          |
| `plugin.onTool(name, fn)`            | a declared tool      | `fn(input)`; return plain JSON                                  |
| `plugin.onEvent(type, fn)`           | a declared event     | `fn(envelope)`                                                  |
| `plugin.renderPanel(id, fn)`         | a declared panel     | `fn(root)`: draw into `root` (plain DOM)                        |
| `plugin.renderSettings(id, fn)`      | a declared section   | `fn(root)`                                                      |
| `plugin.storage.get/set/remove/keys` | `storage`            | its own store (`PLUGIN_STORAGE_QUOTAS`)                         |
| `plugin.ui.notify(text)`             | `notify`             | a toast naming the plugin (200 characters)                      |
| `plugin.ui.openPanel(id)`            | a declared panel     | opens it beside the page                                        |
| `plugin.composer.insert(text)`       | `composer.write`     | adds to the composer's draft; resolves false without a composer |
| `plugin.context.conversation()`      | `conversations.read` | `{ id, title }` or null                                         |

Every call returns a promise; a refusal rejects with `permission_denied`, `invalid`, `busy` or `failed` (never a
message). Results must be plain JSON under 20 kB; an invocation that takes longer than 10 s fails. Panels get the
brand's tokens as CSS custom properties (`--color-fg`, `--color-accent`, `--font-sans`, …) and the runtime's base
styles for text fields and buttons; use them so the panel looks like the app.

What a plugin can never do: reach the app's page, tokens, cookies or storage (opaque origin), make network requests
(`connect-src 'none'`), open windows or navigate the app. The proof is
`packages/ui/src/Plugins/PluginFrame/PluginFrame.browser.test.tsx`.

## 3. Try it in dev mode

On the dev server, open Integrations → Plugins, and under **Dev mode** choose both files (`manifest.json` and the
`.js` bundle). The manifest is validated; a valid plugin runs at once (its storage in memory, until reload). Dev mode
is `CAPABILITIES.plugins.devMode`, and only exists in dev and e2e builds (`__DEV_SURFACES__`).

## 4. Chat tools

A plugin's `tools` are listed in the extension registry (`usePluginExtensions().tools`, each with its
`qualifiedName`: `<plugin id>__<name>`). The backend's agent loop offers them to the model; when the model calls one,
the app runs it with `invokePlugin(pluginId, 'tool', name, input)` and sends the result back. The template does not
run that loop: wiring it is the backend's step ([connect-agent-backends](connect-agent-backends.md)).

## 5. Publish it

Plugins reach people through the integrations directory (the Integrations tab).

Publishing one there: [publish-an-integration](publish-an-integration.md). <!-- feature: integrations -->

## Tests to add

- A unit test of your manifest with `validatePluginManifest` (`tests/unit/plugins/manifest.test.ts` shows the cases).
- A browser test that runs your bundle in a `PluginFrame` and invokes its handlers (see
  `packages/ui/src/Plugins/PluginFrame/PluginFrame.browser.test.tsx`).

**Done when:** `pnpm verify` is green, and the plugin works in dev mode with only the permissions it declares.
