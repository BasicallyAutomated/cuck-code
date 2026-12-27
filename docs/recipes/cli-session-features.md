# Use more folders, output styles, a status line and side questions in the terminal

What the terminal session offers beyond the basics (parity line A5.15; the rows are in `docs/design/PARITY.md`).
Everything here is local: nothing is sent anywhere that the session did not already talk to.

## More folders: `--add-dir`, `/add-dir`, `/cd`

The agent's tool host is confined to one folder, and that stays true. Every folder you add gets its own host with the
same confinement, protected paths, command deny list, permission mode and questions. The agent reaches an added
folder by its absolute path (the session tells it which folders it may use); a call whose paths are in two folders is
refused.

- `--add-dir <folder>` at start (repeat for more). A path that is not a folder stops the start with exit 2.
- `/add-dir` lists the folders; `/add-dir <folder>` adds one.
- `/cd <folder>` moves the working directory into a folder inside one of the session's folders; relative paths and
  commands then start there. `/cd` alone shows it.

## Output styles and appended text

An output style changes tone and shape, never what the agent may do. Built in: `default`, `concise`, `explanatory`,
`learning`. Your own are Markdown files in the `output-styles` folder of the config folder (yours) or of the project's
data folder (the project's wins a name); an optional `name:` and `description:` front matter, then the text.

- `--output-style <name>` or the `outputStyle` setting (`config set outputStyle concise`); `/output-style` lists and switches.
- `--append-system-prompt "<text>"` or `--append-system-prompt-file <file>` adds your own text.

The server's system prompt is the server's, so the CLI sends the style, the appended text, the added folders and the
working directory as one marked block at the top of the session's first message, and again whenever they change.
It is not part of the transcript the CLI saves.

## A custom status line

`config set statusLine "<command>"` (global or this project in your own settings; never the project's shared file,
because it runs a command). The CLI runs the command in the project folder with a JSON object on its standard input
(`session_id`, `model.id`, `permission_mode`, `workspace.project_dir` and `current_dir`, `cost.total_cost_usd`,
`tokens.input` and `tokens.output`, `version`) and shows the first line it prints, colours kept. Two seconds is the
limit; a command that fails or prints nothing leaves the built-in line.

## Side questions and queued messages

- `/btw <question>` asks on the side. It runs in its own session with no tools, is told the last of the conversation,
  and leaves the main conversation untouched. It also works while a turn is running.
- Anything else you type while a turn runs waits in line (20 at most) and is sent when the turn ends. Ctrl+C stops the
  turn and drops the line.

## Feedback and release notes

- `/feedback <text>` writes a file in the state folder's `feedback` folder (private, with the version and the system;
  anything shaped like a key is blanked; no conversation, no project path) and prints where it is. Nothing is sent.
- `/release-notes` shows the newest sections of the CHANGELOG.md that ships with the build.

## Environment variables

`<command> env` lists every variable the CLI reads and whether each is set (never the value). The list is in
`packages/cli/src/features/envref.ts`; a test fails when the code reads a variable the list lacks.

| Variable                                    | What it does                                                                                   |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `{PREFIX}_SERVER`, `{PREFIX}_MODEL`         | The engine (`local`, the default: this machine's) and the model; the settings are the fallback |
| `{PREFIX}_CONFIG_DIR`, `{PREFIX}_STATE_DIR` | Where settings, sessions, the audit log and saved feedback live                                |
| `{PREFIX}_APP_DIR`, `{PREFIX}_ENGINE_ROOT`  | The local engine's data folder and the server tree it starts from                              |
| `{PREFIX}_ANTHROPIC_API_KEY`                | The vendor key for local mode (`ANTHROPIC_API_KEY` is the fallback)                            |
| `NO_COLOR`, `FORCE_COLOR`                   | Colours off, or forced on                                                                      |
| `{PREFIX}_ASCII`                            | `1`: plain ASCII signs instead of the brand glyphs; `0`: the glyphs (default: the locale)      |

`{PREFIX}` is the brand's (`CUCK_CODE` for the default brand). The full list is what `env` prints.

## Tests to add

- More folders: `packages/cli/test/features/directories.test.ts`.
- Output styles and appended text: `packages/cli/test/features/standing.test.ts`.
- The status line: `packages/cli/test/features/statusline.test.ts`.
- Side questions, the queue, feedback, release notes and the environment reference:
  `packages/cli/test/features/misc.test.ts`; the commands themselves: `packages/cli/test/features/cli.test.ts`.

**Done when:** the feature's test above covers the new behaviour and `pnpm verify` is green.
