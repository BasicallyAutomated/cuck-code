# The project index

Every tracked text file of a code project, searchable by its words, its meaning and its symbols, scoped to the
project's **systems** (named parts such as `launchsite` or `cutcor`) and reranked. It replaces the transfer's capped
code base (2,000 files, 256 KB each) and the per-query scan of every passage. The contract is
`src/api/contract/knowledge-index.ts`; the engine side is `server/features/knowledge-bases` (the index and the
search), with the systems catalogue and the reranker filling seams this page names.

## What is indexed

Every code project with a folder gets a **project index base**: a `knowledge_bases` row with a
`knowledge_index_state` row naming the project. A transferred project reuses its "`<name> (code)`" base; any other
gets "`<name> (project index)`". The base is linked to its project (`knowledge_base_projects`), so the project's
sessions always search it, and people may link it elsewhere too.

Enumeration in a git checkout is `git ls-files -s -z` (mode, blob SHA, path) plus untracked files that are not
ignored (`git ls-files -o --exclude-standard`); files in the dirty set (`git status --porcelain=v2`) and untracked
ones are hashed with `git hash-object`. Outside git it is the import's walk (`planTree`) with `sha256:` hashes.
`.gitattributes`' `linguist-vendored` and `linguist-generated` are read with one `git check-attr`.

A link is **never followed**: a cloned repository can hold a link to `~/.ssh` or `~/.aws`, and following it would put
those files in the index and send them to the embedder. Every path is `lstat`ed; a symlink (tracked as mode 120000,
a tracked file turned into a link, or an untracked one) is listed under `symlink`, never read or hashed, and nothing
below a linked folder is the project's. A read opens the file with `O_NOFOLLOW` and refuses one whose real path is
outside the project. A file the app cannot read (a root-owned file a container wrote) is listed under `unreadable`
and never fails the run: it is never handed to `git hash-object` (which aborts a whole batch on one such file; a
failed batch is hashed again path by path anyway), and it is indexed by the first run after it becomes readable. A
file whose read or write fails during a run is listed under `unreadable` too (its sha marked `failed:`), so the
status' total always equals the enumeration, and it is tried again once it changes.

Each file gets a **kind** (`code | doc | config | test | data | generated | vendored | other`) and is classified by
the rules in `index/classify.ts`, in this order. Every rule's count is in the status (`skipped`), nothing is left
out silently:

| Rule         | Matches                                                                                                                                                                                                  | Result                     |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `app-data`   | the app's data folder, except `knowledge/claude/plans/`                                                                                                                                                  | skipped                    |
| `symlink`    | a symlink, tracked or not (never followed)                                                                                                                                                               | skipped                    |
| `submodule`  | gitlinks (mode 160000)                                                                                                                                                                                   | skipped (its own project)  |
| `unreadable` | a file the app cannot read, or whose read or write failed during a run                                                                                                                                   | skipped (tried again)      |
| `binary`     | a known binary extension, a NUL byte in the first 8 KB, or more than 1% invalid UTF-8                                                                                                                    | skipped                    |
| `lockfile`   | `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `Cargo.lock`, `poetry.lock`, `uv.lock`, `go.sum`, …                                                                                                  | skipped                    |
| `vendored`   | `node_modules/`, `vendor/`, `third_party/`, `bower_components/`, `.yarn/`, `linguist-vendored`                                                                                                           | skipped                    |
| `generated`  | `*.generated.*`, `*.gen.*`, `dist/`, `build/`, `out/`, `coverage/`, `*.min.js`, `*.map`, `src-tauri/gen/`, `linguist-generated`, or `@generated` / `DO NOT EDIT` / `auto-generated` in the first 5 lines | words only, never embedded |
| `data-large` | json/jsonl/csv/tsv/xml/yaml over 1 MB, any text over 4 MB                                                                                                                                                | words only                 |
| `minified`   | average line over 1,000 characters in the first 64 KB                                                                                                                                                    | words only                 |

A file over `MAX_FILE_BYTES_INDEXED` (64 MB) has its first 64 MB indexed and is listed in `truncatedPaths`.

## Jobs

Indexing never runs inside a request. Three jobs on the engine's queue (`server/core/jobs/queue.ts`):

- `knowledge-bases.reindex-all`: queued at every start (`afterMigrate`). It makes sure every code project has its
  base, queues `knowledge-bases.index` for each (changed files only), and moves legacy content (below) once.
- `knowledge-bases.index {baseId, mode}`: enumerates, compares `(path, blob_sha)` with `knowledge_files`, deletes
  what left, and (re)analyzes new or changed files, docs first (CLAUDE.md, AGENTS.md, README, other docs, then code,
  tests, config, data). A run stops after `INDEX_RUN_FILES` (400) files or `INDEX_RUN_MS` (20 s, counted after the
  enumeration, and never before one file) and queues the next, so a writer never holds the one SQLite connection
  long; each file's rows are one short transaction (its symbols, trigram names and edges in multi-row statements). An
  unchanged file is never read. A file of more than 50 chunks (a 64 MB log) is written a batch per transaction,
  marked pending until its last batch, so a crash midway is redone and the connection is never held for long. When
  the walk finishes, the state records `head_commit`, `dirty_hash`, the counts, and the embed and tag-systems jobs are
  queued.
- `knowledge-bases.embed {baseId, run}`: embeds chunks whose content hash has no vector for the base's model, 64
  texts a request, at most 2 in flight, 25 s a run, and queues the next run until none is missing. Vectors are keyed
  by content hash, so an unchanged chunk is never sent again (a renamed file is embedded again: its path is in the
  header). The header is made from the file's path and content only, never its systems, which the tagging lane sets
  after the first write: a header naming them re-embedded every tagged file at a full re-index (review 2026-11-25,
  `verify-embed-incremental.test.ts`). A chunk longer than the embedding model takes is cut to fit: the server's
  refusal names its limit (llama.cpp, OpenAI, TEI), the embedder learns it per server and model and asks again
  (`packages/memory/src/embed-fit.ts`), so its vector is of its opening; its words and symbols are still searched in
  full. Before 2026-11-26 one such chunk failed its whole batch at every run, and that base never got another vector.
  The words index
  answers before any vector exists. A run that failed comes back 1 minute later, doubling with each failure in a row
  up to an hour; a key the vendor refused, or an embedder that failed twice in a row, is paused for both the index
  and searches (`ai.ts`, as for the reranker).

## The embedder and the reranker

**One setting, really used.** Knowledge (indexing, search, a chat's knowledge, the eval) and memory (notes and recall)
make every vector with ONE embedder, and rerank with ONE reranker, chosen in Lab › Models › Chains by job: the
**Embedder** and **Reranker** rows (`ai_model_chains` roles `embedder` and `reranker`, one model each; a second is
refused). `ai.ts › knowledgeAI` resolves both through `picked-model.ts`:

- **Picked** (a chain row): its model, through the first account the person can bill that serves it
  (`accounts/vendor-key.ts › accountKeyForModel`: the same accounts, rules and statuses a chat uses; `serves`, else the
  model's vendor). Its calls are governed, paused and ledgered like the others (`knowledge.embed`, priced from the
  catalogue: the local Qwen3 Embedding 8B at $0, Fireworks' at $0.10 per million). A picked model that cannot run (no
  account serves it, its vendor no longer lists it) **stops** the job and says why: no embedder (search by words and
  symbols, memory by words), or no reranker (the fused order). It is never swapped for another model.
- **Not picked**: the environment's, in the key order below and in `knowledge-rerank.md`; the row lists that model as
  its default ("Default: the server's settings, else your Fireworks key").

The catalogue holds `fireworks/qwen3-embedding-8b`, `openai/qwen3-embedding-8b` (the local gateway, 4096 dimensions),
`fireworks/qwen3-reranker-8b` and `openai/qwen3-reranker-0.6b`; an OpenAI-compatible or local account names the ones it
serves (AI accounts › Models it serves). The row shows the model in use, where it runs, who pays, the vector size,
why it stopped, and a re-embed's progress (`embedder-change.ts › inUseLookup`). An embedding or rerank model
(`isServiceModel`) never answers a chat, a downgrade, a ladder entry or the router. Saving the Embedder
(`queueAfterEmbedderChange`) queues every index's embedding pass (the re-embed below) and memory's notes
(`memory/reembed.ts`: a note's vector is compared only with a query of the embedder that made it, so a note made by
another one, or none, is embedded again; queued at every start too).

**A local or OpenAI-compatible embedder** (`MEMORY_EMBEDDINGS_URL` at a server of this machine or its network, e.g.
buildbox's Qwen3-Embedding-8B gateway) takes 16 texts a request with a 60 s deadline, against a vendor's API 64 and 15 s
(`memory/engine.ts › embedLimits`; `MEMORY_EMBEDDINGS_BATCH` 1–256 and `MEMORY_EMBEDDINGS_TIMEOUT_MS` override both).
A 503 that says the model is loading (the gateway's cold start, about 6.5 s) is waited out, 1 s, 2 s, 4 s …; any
other 503 fails the batch. A server on loopback, a private or CGNAT address or a `.local`/`.lan` name costs nothing,
so the spend guard never waits for it. **Queries** to a Qwen3-Embedding model (by model id, Fireworks' included) are
sent as `Instruct: <task>\nQuery: <text>` (`@cuckcode/memory › embeddingQueryText`: knowledge search, the chat's
knowledge, memory recall, the eval); passages and notes are always embedded plain, so it needs no re-embed (+4–8% MRR
measured on 3,200 AutoHUB chunks).

**Re-embedding.** Vectors are keyed by `(content_hash, model, dims)`, where `model` is the embedder's id: the model
name at a known vendor's API, else `<host>/<model>` (`ai.ts › embedderIdOf`: `10.20.12.141/qwen3-embedding-8b`), so
two servers answering under one name never share vectors. A change of embedder therefore leaves every chunk without a
vector of the new one, and the next embedding runs make them: every start's `reindex-all` queues each project's index
pass, which queues the embedding. `noteEmbedder` (index/embed.ts) records the old embedder in
`reembed_from_model`/`_dims` (migration 0005) when the base had its vectors, and clears it when the last chunk is
embedded (or the old embedder comes back). Meanwhile search compares that base by words and symbols only
(`search/bases.ts`, `pipeline.ts`), and says so: a similarity query only ever reads one embedder's vectors, and a
half-made set is never ranked as a whole one. The status says `Re-embedding: N of M chunks with <new> (replacing
<old>)` and its progress bar counts the new vectors. `verify-reembed.test.ts`.

**The event loop gets a turn.** The SQLite driver (`node:sqlite`) is synchronous, so awaiting its queries never
lets a request, a socket or a timer in: a job working through thousands of rows freezes the server unless it yields.
Every index run, the tag job and the retirement below call `yieldToEventLoop` (`server/core/jobs/yield.ts`) between
transactions and files, and their long loops yield every 20 ms of work (`yielder`; the assignments are computed by
`systems/tag.ts › assignmentSteps`, a generator the job drives with `runStepsYielding` and the tests with
`runSteps`). Measured on AutoHUB (18,339 files, 245,000 calls), tagging held the loop for 20.8 s at a time before
(resolving edges) and its first FTS rewrite for about 68 s. After: the longest stall is 0.95 s while tagging, 1.1 s for a re-tag after one edit, and 1.4 s while indexing (one large file's parse and write, which cannot be split), with the same rows written; the tag's peak memory fell from 1.6 to 0.85 GB (edges are read a page at a time). `verify-event-loop.test.ts` fails when
any stall during indexing or tagging a generated project passes 1 s.

**Low priority, bounded.** The queue runs four jobs at once for the whole engine; the index takes at most
`INDEX_RUNS_AT_ONCE` (1) of them for index runs and `EMBED_BASES_AT_ONCE` (2) for embedding, whatever the number of
projects, so an upgrade that re-indexes every project never holds the queue. A job that finds no free slot, or its base
busy, comes back `WAIT_MS` (10 s) later, doubled for each wait in a row up to `WAIT_MAX_MS` (2 min); a start queues
its bases' runs `START_STAGGER_MS` (15 s) apart, and a fresh request for a base whose request already waits adds
nothing (a fixed 10 s wait made 59 bases 1,460 jobs in 13 minutes after a start, 2026-12-01). A run that changed no row
refreshes no counter. **A request never counts a base's rows:** the status reads the state's counters, which
`index/status.ts › refreshCounters` writes after a run, a document change and a tagging (or once, as
`knowledge-bases.count`, for a base never counted) in bounded slices with a turn between them (one `GET` of
AutoHUB's base counted for 159 s on 2026-12-01, the engine frozen throughout). **A job never queues its next step
under its own key:** the dedupe index
holds a running job's key, so that insert is dropped. Continuations name what they are
(`index:<base>:<mode>:pass:<started>:next:<left>`, `embed:<base>:run:<n>`) and waits alternate two keys (`…:wait:0`,
`…:wait:1`); a continuation's wait keeps its pass in its key, so it never merges with a fresh request for the base
(which would restart the pass). A pass reuses its enumeration for up to 30 minutes, whatever other projects' runs come
between its own. Before this, every embedding run
re-queued itself as `embed:<base>` and was dropped: a large project got one 25 s run of vectors per trigger.

**The upgrade from the capped transfer** needs nothing by hand. A project transferred before the index has a
"`<name> (code)`" base of at most 2,000 per-file documents and no index state. The next start's `reindex-all` gives the
base its state, and its first run is a whole pass, since no file is known yet. It is resumable (a stop leaves the
files already written, and the next run reads only what is missing) and idempotent (a second start reads nothing that
did not change). The per-file documents are deleted the moment that pass finishes, so the Knowledge page's count goes
from "2,000 documents" to the files the index holds. Progress is on the page (Agents › Knowledge: "Indexing: n of m
files") and in the Code tab's Knowledge panel. **Re-index** is on both: the panel offers changed files or everything,
the base's sheet changed files.

Queued also after a transfer, after a person presses Re-index, and when a search sees the checkout move (it
answers from the index with `stale: true`). Moving means HEAD changed **or the uncommitted state did**
(`index/freshness.ts`): each path `git status --porcelain=v2` names, with its size and mtime (the status alone would
miss a second edit of an already-dirty file), hashed and compared with the state's `dirty_hash`; outside git, every
walked file's. The app's data folder is left out of it (it churns on its own). An agent therefore finds its own
uncommitted edits after one run. A `failed` base is queued again at a search once its last attempt is
`FAILED_RETRY_MS` (10 min) old, so it never waits for a restart.

**The spend guard.** Before **every** embedding run, the job estimates the vectors still to make (tokens ≈
characters / 4; dollars when the embedder's price is known). Whatever a person's OK does not already cover — the
whole remainder, or what grew past the approved tokens — waits when it costs more than
`KNOWLEDGE_EMBED_APPROVE_OVER_USD` (config, $5), or, with an unknown price, when it is over `KNOWLEDGE_EMBED_UNPRICED_TOKENS`
(5M tokens, $5 at $1 per million); a price of 0 never waits. Waiting shows `vectors.state: 'waiting-approval'` with
the estimate (null dollars when the price is unknown, the note says so). `approveKnowledgeEmbedding` approves the
SERVER's stored estimate, never the number the client sends (one lower than the estimate is refused with
`conflict`); the OK covers that remainder only (cleared once nothing is left) and is void once the model changes.
Before each round of requests, a run also stops once the organisation's `knowledge.embed` spend for the UTC day
reached `KNOWLEDGE_EMBED_DAILY_USD` (config, $25; all of AutoHUB is about $4 at Fireworks' $0.10 per million): the
status says so and the job comes back after midnight UTC. Words and symbols never wait.

## Chunks

`index/analyzers.ts` is a registry: the first analyzer that accepts a file cuts it. `markdown` (heading sections with
their heading path, long sections split at paragraphs), `structured` (top-level keys of small JSON, YAML, TOML) and
`lines` (blank-line blocks up to ~1,500 non-whitespace characters, exact line ranges). The symbols lane puts its
tree-sitter analyzers first. Each chunk stores the raw slice (`display_text`, what the agent reads) and an
`index_text` with a deterministic header, which is what words and vectors index:

```
path: apps/server/src/core/services/CostTrackingService.ts · typescript · code
scope: CostTrackingService › stampCosts
imports: ./BaseService, @autohub/shared
```

## Storage

One migration, `knowledge-bases/migrations/0003_code_index.sql`, holds every table of the index, the systems and the
symbols. Words are **SQLite FTS5** (`knowledge_index_fts`: path, symbols, ident, heading, systems, body;
contentless with delete, `unicode61` with `_` as a token character, never stemmed). Identifiers are split
(`getUserName` → `get user name getusername`). Vectors are `knowledge_embeddings` rows: Float32 little-endian,
L2-normalized, plus their sign bits, keyed by `(content_hash, model, dims)`; vectors no chunk names any more are
swept at each start and after a pass that changed files. Symbol and path names have trigram tables for fuzzy lookup.
No native extension is needed.

Every row an FTS table indexes has an explicit `rowid_ integer primary key autoincrement` (chunks, files, symbols):
VACUUM or a dump keeps it and it is never reused, so a posting always points at its own row. Delete triggers remove
a chunk's, file's or symbol's FTS row whenever the row goes, cascades included (an org, a base or a document
deleted). A chunk stores `symbol_names`, every symbol it defines; the FTS columns are built by one function
(`index/write.ts › ftsColumnsOf`) for a fresh write and for the systems lane's rewrite, so a rewritten row is the row
a fresh write made. A system key's FTS token is lossless (`sys_` and the key, any character but `a`–`z` and `0`–`9`
written `_<hex>_`: `launch-site` → `sys_launch_2d_site`), so `a-b`, `a_b` and `a.b` never match each other.

## Search

`search/pipeline.ts › searchIndex` runs four candidate lists and fuses them by reciprocal rank (`k = 60`):

| List      | Source                                                                                  | Size  |
| --------- | --------------------------------------------------------------------------------------- | ----- |
| `lexical` | FTS5 `bm25` with column weights; a system scope is `systems:sys_<key>` inside the query | ≤ 150 |
| `vector`  | scoped: exact dot product over the scope's chunks; unscoped: the resident 1-bit index   | ≤ 150 |
| `symbol`  | exact, prefix, then trigram names                                                       | ≤ 50  |
| `path`    | file names and path fragments the query mentions                                        | ≤ 30  |

The **resident index** (`search/resident.ts`) holds each base's sign bits and int8 copies in memory (about 80 MB
for AutoHUB at 768 dimensions, 256 MB for all bases at most, evicted least recently used, keyed by `index_version`);
Hamming distance picks the top `OVERSAMPLE`, the int8 copies keep the best `EXACT_RESCORE` (600), and those are
rescored exactly from the stored vectors. It is loaded `LOAD_PAGE` (5,000) vectors per query, never in one result
set. When the version moved, an index under `SYNC_RELOAD_MAX` (20,000) vectors is reloaded before answering; a larger
one answers from what it has while one background reload runs, at most every `RELOAD_MIN_MS` (30 s), since every
embedding run bumps the version (a chunk it names that the store no longer holds drops out at the exact rescore). `OVERSAMPLE` is **4,000**, not the
1,000 first planned: on Gaussian clusters of 16k–80k vectors at 768 dimensions, the overlap with the exact top 150 was
0.80–0.95 at 1,000 and 0.957–1.0 at 4,000, and rescoring 4,000 stored vectors costs about 15 ms. A vector below a
cosine of 0.25 is noise and never listed. A query vector is compared only with vectors of **its own model**: a query
of unknown model is compared with nothing (dimensions say nothing: every provider defaults to 768), and a base whose
vectors are of another model is searched by its words, the report says so.

A **system scope is per base**: a base where the names resolved is scoped by its own keys (inside the words match)
and files (the other lists); a base searched with it where they did not resolve is searched whole, never dropped. Adjacent chunks of one file in the top are merged into one hit.
The top 50 go to the **rerank stage** (`rerank-stage.ts`); with no reranker, or a failed one, the fused order stands
and the report says why. The stage itself answers to the searched project's blocks; a candidate from a linked base
of ANOTHER project whose blocks (or the AI policy) refuse the reranker's vendor is never sent
(`search/readable.ts › vendorRefusalsByBase`): it keeps its fused order after the reranked hits, and the report says
how many were withheld and why. The cut keeps reranked hits scoring at least a quarter of the best (and 0.05), up to the
caller's limit and 12,000 characters.

The index routes run on the system handle (`db: 'system'`), never inside a request transaction: a search embeds and
reranks over the network, which must not hold the app's one SQLite connection. Git is always run with
`GIT_OPTIONAL_LOCKS=0`, so reading a checkout never writes its index file.

Every answer carries a report: what was searched, the scope (and what did not resolve), each list's count, whether
it was reranked and why not, whether vectors were on, the index's commit and staleness, and each stage's time.

`searchBases` (`repo.ts`) stays as the old passage interface for chats and `search_knowledge_bases`, built on the
same search, so uploaded documents and project files answer through one path; it takes the query vector WITH its
model, embedded by the embedder `ai.ts` picks (the one whose vectors the bases hold).

**Who may read a base.** A base holding a project's index answers to that project (`search/readable.ts`): one whose
project the person cannot see is left out of `listKnowledgeBases`, refused by `getKnowledgeBase` (`not_found`),
dropped from a project's linked bases and from a chat's. A chat's model is chosen per reply, after its context is
built, so a base whose project blocks an AI vendor of its own (a project-scope block) is withheld from the chat with
the reason, never sent. A document added to a project's base is embedded under that project's scope.

## Legacy content

`reindex-all` moves what came before, once: uploaded documents' passages are copied into the index (their JSON
vectors converted to Float32 blobs, never re-embedded, labelled with the environment's embedder when its dimensions
match: before the project index every upload was embedded by `embedderFromEnv`, so that is their only known
provenance; else `legacy:<dims>`, compared with nothing). An uploads-only base then gets an embedding run, which fills
in vectors for today's embedder where theirs are of another model; a transferred code base's per-file documents are replaced by
its project index. The old rows are deleted when its first pass finishes (`index/jobs.ts`), and again at each
start for any left over, 100 documents a transaction with a turn of the event loop between them (migration
`0004_knowledge_chunks_document.sql` indexes the old passages by document, so each deleted document's cascade is a
lookup, not a scan of every passage: apphost holds 9,600 such documents over 71,000 passages).
`claude_transfer_knowledge_files` is no longer written. `listKnowledgeBases` and
`getKnowledgeBase` count a project base's uploaded documents only, and add `index` (the files it holds, those still to
read, those a rule left out). `getKnowledgeBase` also adds `codeIndex`, the whole status. A chat offers a base when
it has a ready upload or an index holding files (`knowledgeBaseSearchable`, the contract's one rule), so a project's
code base, which has no uploads, can be switched on in a chat.

## Seams other lanes fill

| File                 | Today                          | Filled by                                                                 |
| -------------------- | ------------------------------ | ------------------------------------------------------------------------- |
| `ai.ts`              | the Embedder and Reranker jobs | `picked-model.ts`, else the environment's (the reranker lane's key order) |
| `rerank-stage.ts`    | no reranker                    | the reranker lane                                                         |
| `systems-hook.ts`    | no systems, every search whole | the systems lane: detection, tagging, scopes                              |
| `index/analyzers.ts` | markdown, structured, lines    | the systems lane adds tree-sitter analyzers first                         |

## Switches

`CAPABILITIES.knowledge`: `codeIndex` (no jobs, the endpoints `unavailable`, chats search uploads only), `systems`
and `rerank`.

## Removing it

Set the switches off, or for good: delete `knowledge-bases/index`, `knowledge-bases/search`, the seams above, the
routes and jobs in `knowledge-bases/module.ts`, `src/api/contract/knowledge-index.ts` and its http, mock and mocks
files, then this group in `config/capabilities.ts`. The tables stay until a migration drops them.
