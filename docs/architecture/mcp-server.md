# The MCP server

The server has its own MCP server (ledger A4e.1, A4e.2, A4e.3, A4e.7, A4e.10; design § Claude Code and the server
talking to each other, 1 and 1b). A person links Claude Code, or another MCP client, in **Settings › Claude Code
connections**; the client then calls `POST /mcp` with that connection's token and gets the tools its scopes cover,
acting as the person. It is standalone (B.7): it does not extend any other product's connector. Code:
`server/features/mcp/`.

The settings section: `src/features/developers/connections/`. <!-- feature: developers -->

## A connection

A connection is the person's own record (`mcp_connections`):

| Field         | Rule                                                                                                            |
| ------------- | --------------------------------------------------------------------------------------------------------------- |
| token         | Answered once, at create; the server keeps its SHA-256 (like the auth module's tokens). Revoke ends it at once  |
| client        | `claude-code`, `claude-ai` or `other`, as the person says. A `claude-ai` connection is read-only for good       |
| organisations | One to twenty of the person's own. It acts in no other, even one the person belongs to                          |
| projects      | Empty: the organisation projects of those organisations. Otherwise only these; a personal project only if named |
| write scopes  | Empty at create. Widening needs a fresh step-up (`reauth_required`); narrowing never needs anything             |

An organisation can **forbid write scopes** (`mcp_org_policies`, `org.manage`): every connection that reaches it is
then offered reads only, at once, and no grant that reaches it is accepted. The client's own name at `initialize` is
untrusted, so it can only narrow: a client calling itself claude.ai is offered reads only whatever its record says.

## Scopes and the two gates

`code.read` is every connection's. The write scopes are each their own opt-in, and the riskiest are kept apart:

| Scope                 | What it offers today                                        |
| --------------------- | ----------------------------------------------------------- |
| `code.projects.write` | `rename_project`; `set_project_test_command` (asks first)   |
| `code.sessions`       | Nothing yet: start and steer agent sessions (kept apart)    |
| `code.machines`       | Nothing yet: Direct and Full access on workers (kept apart) |

Every write passes two gates. The connection's scopes decide whether the tool is offered at all (the tool list never
names it, and a call to it answers "unknown tool"); the person's own permissions decide whether this call may run,
because the tool calls the same service the app's route calls, as the person (`acting.ts`). The principal a
connection acts with has **no server-level rights** (never a server admin, never `code.mode.*`) and **never a recent
sign-in**, so no step-up-guarded action and no high-risk approval can be reached through MCP.

## The registry's boot assertion

`registry.ts` refuses to start on a catalogue where a write does not declare its scope (and the organisation it acts
in), where a read declares one, where an approval-needing write cannot describe its approval, or where any tool is an
operator tool (`operator: true`, or a name in `OPERATOR_TOOL_NAMES`: SQL, procedures, fleet shells, impersonation,
sign-in and session procedures). Operator tools are never offered through MCP.

## Writes that ask first

An approval-needing write does nothing until the person says yes (`writes.ts`):

1. **Inside the client**, when it offered elicitation at `initialize`: the call is answered as an event stream,
   the server sends `elicitation/create`, and the client's answer (a later POST of the same session) decides.
2. **In the app** otherwise: the call files an approval request through the approvals module (trust policies,
   routing, the execute-once token, sealed in `mcp_pending_writes`) and answers its `approvalId`. `check_approval`
   reads its state; calling the tool again with `approvalId` claims it, runs exactly the approved arguments once, and
   completes it. A second call is refused.

Every write that ran is audited in the organisation it acted in as `mcp.write`, naming the connection.

## The tools

| Tool                       | Kind  | What it does                                                                               |
| -------------------------- | ----- | ------------------------------------------------------------------------------------------ |
| `whoami`                   | read  | The connection, its workspaces, projects and scopes                                        |
| `list_projects`            | read  | The projects it reaches, newest change first                                               |
| `get_project`              | read  | One project it reaches                                                                     |
| `get_ai_accounts`          | read  | The AI accounts the person may use, the pools, a project's "Billed to"; never any of a key |
| `check_approval`           | read  | The state of an approval this connection asked for                                         |
| `recall_memory`            | read  | Shared notes and a project's documents that answer a query, from what it may see           |
| `ask_human`                | ask   | Asks the person (elicitation, else their attention inbox) and returns the answer           |
| `rename_project`           | write | `code.projects.write`, runs at once                                                        |
| `set_project_test_command` | write | `code.projects.write`, asks first                                                          |

`ask_human` has two legs. With elicitation the client asks the person itself. Without it, the question goes to the
person's attention inbox (and their phone) as a one-question, blocking batch from the connection (source
`connection`; `server/features/attention/ask-human.ts`), and the call waits: the answer given there comes back, a
dismissed ask answers null, and a call that outwaits its time answers `waiting` with an `askId` the agent passes to
wait on (it is never asked twice, and only that connection can read it). Proof: ask-inbox
(mutant `ask-ignores-dismissal`; archived with server mode, `archive/server-mode`).

### In local mode (L.5)

The local app serves the same endpoint on loopback (`server/features/mcp/local.ts`). A client that presents the
launch token (`LOCAL_TOKEN`; `cuck mcp` forwards it from stdio) acts as the local person through the app's own
connection: every project, every write scope, and an approval-needing write still asks (inside the client, or as a card
in the app), which is local mode's step-up. A connection made in Settings keeps its own token, reaches only the
projects it names (Settings › Claude Code connections offers projects, not organisations, and needs at least one),
and answers only on a loopback Host. `whoami` names the local user. Proof:
`server/features/memory/verify-local-memory.test.ts`.

## The endpoint

Streamable HTTP, JSON-RPC 2.0, protocol revisions `2025-06-18` and `2025-03-26`. `GET /mcp` answers 405 (the server
opens no stream of its own); `DELETE /mcp` ends a session. Sessions live in the process (a client re-initializes
after a restart). Without a token the answer is 401 with `WWW-Authenticate: Bearer resource_metadata=…`, and
`/.well-known/oauth-protected-resource/mcp` names the resource and its scopes. A browser `Origin` must be the
server's own or in `CORS_ORIGINS` (the transport's DNS-rebinding rule). Calls are limited per connection.

## Proof

verify-mcp-write-scopes and mcp.test (each check on the real code and under its mutant from `seams.ts`) ran on
PostgreSQL and are archived with server mode; the engine's own is `server/features/mcp/mcp-local.test.ts`.
