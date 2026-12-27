# The agent's built-in tools (W2, CC11)

The tool folders under `packages/agent-runtime/src/tools/`, what each one is made of, and what it refuses. The shape
and the registration rule are in [agent-runtime.md](agent-runtime.md); this page is the catalogue.

| Folder         | Tools                                                                                                                   | Runs through                                                    | Tier |
| -------------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ---- |
| `files/`       | `read_file`, `write_file`, `edit_file`, `glob`, `grep`                                                                  | the tool host (`fs.*`), host-gated                              | 1    |
| `shell/`       | `run_command` (foreground or `background`), `read_process_output`, `wait_for_process`, `kill_process`, `list_processes` | the tool host (`cmd.run`, `proc.*`), host-gated                 | 1    |
| `images/`      | `read_image`                                                                                                            | the tool host (`fs.readImage`)                                  | 1    |
| `notebooks/`   | `read_notebook`, `edit_notebook`                                                                                        | the tool host (`fs.read`, `fs.write`)                           | 1    |
| `todo/`        | `todo_write`, `todo_read`                                                                                               | the session's own turns                                         | 1    |
| `ask/`         | `ask_user`                                                                                                              | parks the turn                                                  | 1    |
| `web/`         | `web_search`, `read_web_page`                                                                                           | a `WebAccess` the host supplies                                 | 1    |
| `installs/`    | `install_packages`, `list_toolbox_images`                                                                               | an `InstallAccess` the host supplies                            | 2    |
| `written/`     | `write_tool`, and every tool the agent writes                                                                           | the tool host, only on a sandbox host                           | 4    |
| `memory/`      | the four `@cuckcode/memory` tools; `createTurnRetrieval`, `createFixedBlock`                                            | `@cuckcode/memory`                                              | 1    |
| `sessions/`    | `get_session` (CC9: a summary of one of the person's own sessions)                                                      | the session store (the caller's own only)                       | 1    |
| `screenshots/` | `screenshot_page` (one look at a page; `screen: true`: a leased worker's screen)                                        | the tool host (`cmd.run` of a helper), only on a sandbox host   | 4    |
| `browser/`     | `browser_open`, `browser_act`, `browser_close`: a page kept open and used                                               | the tool host (`proc.spawn`, `cmd.run`), only on a sandbox host | 4    |

The reference server's `WebAccess`: `server/core/net/web-search.ts` (wired in `server/features/tools/`).

`instructions/` and `shared/` are not tool folders: instruction-file loading, the `#` quick-add and per-session model
and effort (`instructions/`), and the input-schema builder, the host-call helper and the allow/deny rules (`shared/`).

## Rules that are silent when broken

- **A file edit is exact.** `edit_file` replaces `old_string` only when it occurs once; an ambiguous or missing match is
  refused by the host and nothing changes. The etag is read inside the tool, so a file changed since is refused too.
- **A background process belongs to the host, not the turn.** `run_command { background: true }` returns a process id; a
  later turn (or another client) reads it with `read_process_output` by byte offset: pass the last `nextOffset` and
  nothing repeats or is missed, and `dropped` says how much the output ring let go. `wait_for_process` (`proc.wait`)
  blocks until it exits, a line matches `until`, or its timeout (at most 5 minutes): the host wakes it on the process's
  own output and exit, so nothing sleep-polls. `kill_process` stops the whole tree.
  `tree: false` is not offered: a host kills the tree.
- **A question parks the turn.** `ask_user` ends the turn with the session `parked`; the answer is the next turn's input.
- **Rules.** `RuntimeOptions.rules` takes `{ allow, deny }` in the CLI's `TOOL_GROUPS` grammar (a tool, a group, a
  family such as `fs.*`, or `tool(pattern)`); a denial always wins, an allow only skips the person's prompt, never
  `plan` mode, and an unknown name is refused when the runtime is built.
- **Web results are untrusted.** Every search result and page arrives inside an `<untrusted>` frame the text cannot close;
  every request, each hop of a redirect included, is on the egress trail; a private address, the hub itself and a
  redirect to either are refused where they land.
- **The agent has a real browser, and uses it like a person** (2026-11-29). `browser_open` starts ONE headless Chromium
  per agent session (a background process of the tool host, `browser/helper.ts` › daemon, behind a Unix socket in the
  session tree's run folder) and opens a loopback URL or a project file; it can start the agent's dev server beside
  itself (`server`, `server_port`), which shares its loopback, as a separately started command in a sandbox without
  the internet does not. `browser_act` does one action (click by selector, text or x,y; type; press, key_down, key_up
  and hold keys for games; scroll; wait, wait_for; viewport; evaluate; screenshot; frames, a burst in one picture;
  reload; back; console) and answers with a screenshot as an image part and what the page said since the last call.
  It closes after 10 minutes unused, with the turn (the host's background processes end then), or with
  `browser_close`, and a later call says so. Each call is host calls the host's gate decides. Both browser tool sets
  are offered in every project session, whatever modules run: a model never offered them says it has no browser.
- **A page reaches the internet only through the project's egress proxy** (`PageNetworkPort`, the server's
  `sessions/page-network.ts`): the page-asset hosts by GET and HEAD, what the project's Internet settings allow, every
  request in its log, any other host refused and named in the answer's `console` (or `pageProblems`). Without the
  proxy (a worker's lease) nothing but loopback loads. [sandbox-egress.md](sandbox-egress.md) has the rules; the proof
  is `server/features/sandbox-egress/verify-browser-egress.test.ts`.
- **A written tool never runs in the hub.** It runs through the session's tool host and only when `isSandboxHost` says the
  host is a sandbox or a leased machine, checked at every write and every run.
- **The app's own folder comes from the host, never the runtime.** Written tools are saved in `<app folder>/tools/` and
  rules files are read from `.claude/rules/` then `<app folder>/rules/`, where the app folder is what the host passes
  (`WrittenToolOptions.appFolder`, `loadInstructions(source, { appFolder })`; the CLI's is `appFolderOf` of the brand,
  `APP_FOLDER` in `packages/cli/src/brand.ts`). The default brand keeps the folder it always had, and a rebrand gets
  its own. The runtime's own identifiers (the mode keys, `SCHEMA_VENDOR`) never come from the brand.
- **`/model`, `/effort` and `#`.** The Code tab's composer and the CLI set the model and the effort of every later message
  (`SendCodeMessageRequest.modelId` / `.effort`, handed to the loop as the session's `modelChoice`); a `#` line is never
  sent: `quickAdd` writes it to CLAUDE.md, else AGENTS.md, else a new CLAUDE.md (`#local`: CLAUDE.local.md; `#user`: the
  person's own file, the CLI only), against the etag it read. The CLI reads the instruction files from its folder plus
  the person's own (`<config dir>/CLAUDE.md`, else Claude Code's `~/.claude/CLAUDE.md`, read only) and names them
  before the first prompt.

- **On the server, a written tool runs only on the code workspace's host** (`CODE_HOST_NAME`: its commands run in the
  project's runner sandbox). The registry is one per server process (`server/features/tools/session.ts`), so a tool
  written in one turn is offered in the next. Proof: `node scripts/verify/written-tools.ts` (the real runner; an
  in-process host refused; an always-yes gate caught). The server's app folder is `APP_FOLDER` (default: from
  `APP_NAME`, `server/core/config.ts`).
- **The server reads the instruction files every turn:** the root's `AGENTS.md` and `CLAUDE.md`, the unconditional
  rules files, the nested files of each folder down to the session's focus (`agent_sessions.focus_path`) and
  `CLAUDE.local.md`, one starting-context section each, each starting with its path (`loadInstructionSet`,
  `server/features/sessions/instructions.ts`). A hub-hosted session reads the project's folder
  (`SessionHosting.instructions`), so a turn that needs no tool starts no sandbox; a client-hosted, worker-lease or SSH
  session reads them through its tool host (`hostInstructionSource`), from the checkout its tools act on.
- **Nested files load when the work reaches them** (Claude Code parity): at each step boundary, beside the tripwires,
  the `AGENTS.md` / `CLAUDE.md` of every folder from a touched path up to the root, and every rules file whose `paths:`
  frontmatter matches it, once per session, read live (`createLazyInstructions`). Files are capped (root 160k, others
  60k characters) and share a budget of 15% of the model's context window; a file that does not fit is listed by path.
  Proof: `tests/node/agent-runtime/tools/instructions/verify-nested.test.ts` (an AutoHUB-shaped checkout; negative
  control `NO_LAZY=1`). <!-- feature: code -->
- **A file over its share is indexed, never cut at its start only** (D15, `fitInstruction`,
  `packages/agent-runtime/src/tools/instructions/fit.ts`): its always sections in full (`<!-- always -->` on the
  heading line, or frontmatter `always: [heading, …]`), then its start up to what is left, then an index of every level
  1–3 heading (`- ## Heading (line N, size chars)`, `above` when its text is given), then
  `[cut: kept N of M characters; load any section in the index with read_instructions {"path": …, "section": "<heading>"}]`
  (the item is flagged `truncated`). A root file's always sections, up to its cap, are set aside before the start budget
  is shared fairly. A file with no heading keeps the start-only cut and its `read the rest with the file tool` marker.
  `read_instructions {path, section?}` (read-only, `createInstructionToolSet`, wired per turn by
  `server/features/sessions/instructions.ts`) answers the index without a section, or the section matched by heading
  text, slug or `line N` (over 60k characters: its start and its subsections), through the loader's own source; a path
  that is not an instruction file (`AGENTS.md`, `CLAUDE.md`, `CLAUDE.local.md`, `.claude/rules/**`,
  `<app folder>/rules/**`) is refused. A Claude Code engine run's appended prompt and the takeover's rules view fit the
  same way (the engine's marker names its file tool and the index's line). Proof:
  `tests/node/agent-runtime/tools/instructions/verify-oversized.test.ts` (a 320k-character AutoHUB-shaped root file,
  200k- and 1M-token windows; negative control: the loader's old `cutTo`). <!-- feature: code -->

- **Images are seen, not read as text.** `read_image`'s picture reaches the model as an image block beside the result,
  with the base64 left out of the result text. The Rust host scales (A2.15, the `image` crate): `maxEdge` scales the
  longest edge down, never up, keeping the aspect ratio (PNG stays PNG, JPEG stays JPEG at quality 85, GIF and WebP become
  PNG) and answers `scaled: true` with the new size; an image over the read limit is scaled to fit instead of refused;
  a header claiming over 100 million pixels is refused before any decoding. The Node host does not scale yet
  (`scaled: false`, over-limit refused): sharp's libvips binaries are LGPL-3.0 and the licence gate refuses them.

## Not done in W2 (blocked, not forgotten)

- Installs and toolbox-image layer builds that need a download: the egress proxy and blocks are A4b.3/A4b.4 (wave 4).
  Until then they are refused with that reason, and the sandbox's network is never opened to pass a proof.
- The web search tool is offered only where a host configures a provider; recording on the data trail uses
  `EgressTrailPort`, whose table is A4b.4's.
