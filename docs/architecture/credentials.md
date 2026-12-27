# Credentials: used by name, never seen

2026-11-24 ask: a store for API keys, logins and other credentials, so that an agent that needs one uses a
**placeholder** that is swapped for the value at the tool boundary. The agent never sees a value, and none ever lands in
a chat, a transcript, the journal or a log for a threat actor to grab. A person who uses AutoHUB with this app can link
the credentials they keep there.

## What a credential is

A credential is its **person's own** (`credentials.user_id`). It has a name, the one agents write (`GITHUB_TOKEN`:
upper case, digits and `_`, never `CC_…`), a kind, its values, and its rules.

| Kind      | Fields                            | A command's environment                       | HTTP placeholders                           |
| --------- | --------------------------------- | --------------------------------------------- | ------------------------------------------- |
| `api_key` | value                             | `NAME`                                        | `{{cred:NAME}}`, `{{cred:NAME.value}}`      |
| `secret`  | value                             | `NAME`                                        | the same                                    |
| `login`   | password, username, totp (a seed) | `NAME_PASSWORD`, `NAME_USERNAME`, `NAME_TOTP` | `{{cred:NAME}}` (the password), `.username` |
| `ssh_key` | privateKey, passphrase            | `NAME` (the key), `NAME_PASSPHRASE`           | `.privateKey`, `.passphrase`                |
| `env_set` | any number of `VAR = value`       | each `VAR` as given                           | `{{cred:NAME.VAR}}`                         |

A login's TOTP seed is never delivered: the server turns it into the current six-digit code
(`src/lib/totp.ts`). An OAuth refresh token is not a kind yet (nothing in the accounts code made it cheap).

**Rules**, read at the moment of use: the projects it may be used in (`null`: every project), the tools that may use
it (`exec`, `http`, `browser`), the hosts an HTTP request may send it to, `fillAnywhere` (off: a placeholder goes in a header's value only; on: the
address and the body too) and `trusted` (a use is not asked about). **Write-only**: a value goes in by create or replace and no route, answer, mock or log returns it.
A read answers each field's key, whether it is set, a long secret's last four characters, a username, and a
**fingerprint** (an HMAC under this install's key, 12 hex: it recognises a value here and tells nothing outside it;
never a plain hash, which would let a password be guessed offline).

## Where it lives

- **Store**: `server/features/credentials/` (module `credentials`, both its tables in
  `migrations/0001_credentials.sql`; the app's one SQLite dialect since L.13). Every value of a credential is ONE
  sealed JSON object (AES-256-GCM, `server/core/secrets/seal.ts`) under the app secret's own `credential-store` key
  (`server/core/secrets/app-keys.ts`), the row's id as the AAD. `./service.ts` is the only reader and writer;
  `openStored` is called by the broker alone.
- **Why not `project_secrets`**: that store is a project's (and an organisation's) environment variables, one value
  each, with no kinds, rules, masks or usage log, and its check constraints tie every row to a project or an
  organisation. Credentials reuse its pieces instead: the sealing, `SecretRegistry`, `StreamRedactor`,
  `redactingToolHost`, and the idea of a value delivered at the boundary by name.
- **Contract**: `src/api/contract/credentials.ts` (`/v1/credentials`, `/v1/credentials/:id`, `…/value`, `…/uses`,
  `/v1/credentials/hub`), zod in `src/api/worker/http/credentials.ts`, mock in `src/mocks/credentials.mock.ts`.
- **Screen**: Settings › Connections › Credentials (`src/features/code/views/credentials/`): the list, add, rules,
  replace value, delete, the usage log, and the linked AutoHUB's shared credentials with Link. Copy
  `src/copy/{en,es,pt}/credentials.ts`.

## How an agent uses one (`packages/agent-runtime/src/tools/credentials`)

- `list_credentials`: names, kinds, placeholders, environment variables and rules. Never a value.
- `run_with_credentials { command, credentials: [names] }`: ONE command with those credentials in its
  **environment**. The command is written with `$NAME`; its text, the tool input, the transcript and the journal hold
  only that. **A command is trusted code**: it holds the real value, and the scrubber is only a net for known forms
  (see "What this does not hold back"), so the person reads and approves every command (below). Not lent to Claude
  Code runs.
- `http_request { method, url, headers, body }`: `{{cred:NAME}}` / `{{cred:NAME.field}}` in a header's value,
  filled in on the server just before the request is sent; in the address or the body only for a credential whose
  `fillAnywhere` rule is on (a value in a body can be posted somewhere public by the request itself, an issue or a
  gist; one in an address is written to access logs).

The **broker** (`server/features/credentials/broker.ts`) is where a value meets a call, and nowhere else:

1. **Rules** at that moment: the person's credential, the tool allowed, the session's project allowed, and for HTTP
   the request's host in its hosts (`host` or `host:port`, exactly; a placeholder in the scheme, user or host is
   refused, the filled-in address must still be the checked host, redirects are not followed, https only except to
   loopback). Every refusal is in the usage log (`credential_uses`: who, which tool, which host, which session; never
   a value).
2. **A use asks the person**, a card whatever the session's mode (Bypass, Auto and rules never answer it). For HTTP
   the card names the credential and the host; for a command it shows the **exact command** and folder (scrubbed;
   a command too long to read is refused): the tool context's `askPerson`
   (`packages/agent-runtime/src/tools/types.ts`, wired in `loop/tool-step.ts` to the same `io.askPerson` the gate uses),
   which no Bypass, Auto reviewer or allow rule answers. "Allow for this session" is remembered per ROOT session, so a
   crew member or a parent's worker inherits it, within the same rules, never wider, and covers only what was shown:
   that credential for that host (HTTP), or for that exact command in that folder (exec), never every use. A trusted
   credential skips the card; nothing else does. The usage log holds the scrubbed command.
3. **Exec delivery**: the tool's `cmd.run` carries a one-time ticket (`CC_EXEC_SLOT`), never a value. This machine's
   process runner (`credentialProcesses`, wrapped around local mode's sandbox wrapper in
   `server/features/sessions/hosting.ts`) redeems it just before the spawn: the values join the child's
   environment, the ticket variable is removed, and the child's stdout and stderr are scrubbed as they stream
   (`StreamRedactor`: a value split across chunks is still caught). A ticket is single use, two minutes, bound to its
   project. A session whose commands run elsewhere (a worker lease, an SSH machine) never redeems it, and the tool says
   the command ran WITHOUT the credentials.
4. **Scrub**: every tool result, whichever tool made it (web pages, ssh, MCP, hub tools, http answers, not only the
   tool host's), passes through the person's full `credentialRedaction` registry at the loop's result boundary
   (`RuntimePorts.scrubResult`, `loop/tool-step.ts`), and the tool host's own results through `redactingToolHost`, so a value a command wrote to a file comes back as `[secret:NAME]` from
   `read_file`, `cat`, a diff or a grep. The forms (`encodedForms`, `server/core/secrets/redact.ts`): plain,
   URL- and form-encoded, JSON-escaped, hex in both cases, base64 and base64url at each of the three byte offsets a
   value can sit at inside a longer encoded text; a multi-line key line by line. Every value opened is also registered
   with `HELD_SECRETS`, the server's log censoring.

**What this does not hold back**: a command holds the real value, so **a command that is told to can show it to the
agent**: print it in pieces (`echo ${T:0:6}; echo ${T:6}`), reversed, folded, as `od -c`, or read a credentialed
child's `/proc/<pid>/environ` from a second command. The scrubber knows forms, not intent, and cannot catch these. That
is why every command is a card the person reads, why the tool says so to the model, and why http_request is the
supported way to call an API. A command cannot be host-limited. Under local mode's sandbox (on by default) a
command given a credential has no network, whatever the session's command mode gives its other commands (Sandbox +
network, the default, or Free): it runs in the sandbox without the network and not behind the project's proxy
(`credentialProcesses`' own runner, `server/features/sessions/hosting.ts`), so a credential reaches a network only
through `http_request` and its hosts; with `LOCAL_SANDBOX=off` (or no bubblewrap) a command that has a credential can
send it anywhere. A transform the scrubber does not know (a
value reversed, gzip, base64 wrapped at 76 columns with a line break inside the value) is not caught. Screen and
browser sign-in: `browser` is a rule, but no browser fill tool exists yet.

## Claude Code runs

Claude Code's own tools (Read, Grep, Bash) work on the same project and machine and are never scrubbed by this app, so a
credentialed COMMAND could leave its value in a file (`env > x`, a tool's own `~/.config/gh/hosts.yml`, a debug log)
that Claude Code's Read then returns into its transcript (Anthropic, `~/.claude/projects/*.jsonl`). So a Claude Code
run is **not lent `run_with_credentials`** (`NOT_LENT_TOOLS`, `server/features/sessions/engine-run-tools.ts`). It is lent
`list_credentials` and `http_request` only: an http request writes nothing to disk, and every result is scrubbed at the
loop's result boundary. A credential is never an environment variable of the `claude` process itself. The screen says
so.

## AutoHUB (hub API 2.6, `hubCredentials`)

`packages/sdk/src/hub/app-link/hub-credentials.ts`: the app lists what the owner shared with this install in AutoHUB
(`POST /app/credentials/list`: names, kinds, masks) and, at the moment of use, asks for ONE credential's fields
(`POST /app/credentials/reveal`, naming the use: tool, host, the app's project and session as labels). Signed by the
link's device key, answered for the link's owner. A linked credential is a row here with `source = 'hub'` and no
value; its rules are the app's (the hub may refuse a use by its own). The value is held in memory for that call, and
as the scrubber's patterns in this process; never written. App half: `server/features/credentials/hub.ts`; offered in
`APP_LINK_OFFERED`. The hub's half (the plugin's routes, which credentials the person shares) is AutoHUB's: a shared credential
defaults to `http` only; a website sign-in is never given to a command (the sign-in's own sites are enforced for HTTP
only, so a command could send it anywhere), and the hub answers the current TOTP code, never the seed.

**Whose it is**: the link belongs to the install, and the hub answers every signed call for the link's owner, so the
hub's credentials are usable only by the app user who made the link (`app_links.linked_by_user_id`, migration
`0006`), checked when listing, linking and at every reveal; a link with no recorded person is refused until it is
made again. An answer is held to the kind's fields and to the minimum secret length, and registered with the log
censor like a stored value.

## Proof

- `server/features/credentials/broker.test.ts` and `hub.test.ts`: every rule has a test that fails when the rule is
  stubbed out (project, tool, deny, approval scope, trusted, card text, host and host:port, ticket expiry, where a
  placeholder may go, hub answers and ownership, the lent tools, the result scrub).

- `server/features/credentials/substitution.test.ts`: every encoding, a value split at every position, substitution,
  the exec runner (environment, the command text unchanged, the ticket stripped and single use, split output).
- `server/features/credentials/verify-credentials.test.ts`: the real local engine with a stand-in model that echoes,
  prints the environment, base64s and hexes the value, writes it to a file and reads it back, sends it to the allowed
  host and to another one, and curls it out; the data folder and every log are grepped for every form. Mutants
  (`testing/engine-child.ts`): the value in the command text, the session's scrub skipped, the host rule skipped.
