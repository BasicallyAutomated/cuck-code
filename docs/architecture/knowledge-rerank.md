# The knowledge reranker

The project index's last search stage (ledger A5.40). Words, vectors, symbols and paths find candidates quickly.
Lane A's pipeline fuses them with RRF and sends the top R, 50 by default and at most 150, to a **cross-encoder**,
which reads the query beside each passage and scores it. A reranker ranks better than any one retrieval list and
better than their fusion. Anthropic's Contextual Retrieval measured it as the largest single gain on hybrid search.
The design is in the knowledge program's DESIGN.md (§ 10), and [the evaluation](knowledge-eval.md) measures it.

## The pieces

| Piece                                                   | What it does                                                                                                                                                                                                    |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/memory/src/rerank.ts`                         | `RerankerPort` beside `EmbedderPort`, and four adapters: `FireworksReranker` (default), `CohereCompatibleReranker` (Cohere v2, vLLM, TEI), `VoyageReranker` and `TestReranker` (oracle, seeded noise, identity) |
| `server/features/knowledge-bases/ai.ts`                 | `knowledgeAI(services, scope)` / `rerankerChoice`: the ONE place that picks the embedder and the reranker and their keys (one key order), names their destinations by host and wraps the embedder               |
| `server/features/accounts/vendor-key.ts`                | `vendorKeyFor`: a vendor's key from the AI accounts the person can use (vault-saved first, then the environment's account)                                                                                      |
| `server/features/governance/gates.ts`                   | `knowledgeRefusalFor`, `governedEmbedder` / `governedReranker`: the blocks, the AI policy and the monthly ceiling before every call, a trail row (surface `knowledge`) after it                                 |
| `server/features/knowledge-bases/rerank/governed.ts`    | `rerankCandidates`: governance, cache, pauses, daily cap, batched calls under one deadline, ledger per batch, merge; never throws                                                                               |
| `server/features/knowledge-bases/rerank/cooldown.ts`    | the pauses, keyed by the key's fingerprint: 10 minutes after the vendor refuses the account (reranker and embedder alike), a minute after repeated timeouts or 5xx                                              |
| `server/features/knowledge-bases/rerank/{cache,key}.ts` | the score cache (`knowledge_rerank_cache`, 14 days) and its key                                                                                                                                                 |
| `server/features/knowledge-bases/rerank/spend.ts`       | ledger rows (`knowledge.rerank`, `knowledge.embed`), today's spend, the embedding spend guard                                                                                                                   |
| `server/features/knowledge-bases/rerank-stage.ts`       | `rerankStageFor(services, scope)`: what lane A's pipeline calls (`rerank({ query, candidates, signal })` → `{ ok, results, cached }` or `{ ok: false, note }`)                                                  |
| `packages/model-routing/src/catalogue.ts`               | `SERVICE_PRICES`: priced-only entries (never routed, so no chain or picker sees a reranker): qwen3-reranker-8b at $0.20/M, qwen3-embedding-8b at $0.10/M (the vendor's model pages, read 2026-11-23)            |

## Choosing the provider and the key

`rerankerChoice` takes the first of these that applies:

0. **The Reranker job in Lab › Models** (`ai_model_chains` role `reranker`, one model): its model, through an account
   the person can bill that serves it (`picked-model.ts`). A picked reranker that cannot run (no account serves it, its
   vendor no longer lists it) stops reranking and says so; none of the steps below is tried in its place. The local
   `openai/qwen3-reranker-0.6b` goes to its account's base URL `/rerank`, Fireworks' to Fireworks'.
1. `KNOWLEDGE_RERANK_PROVIDER`: `fireworks`, `voyage`, `cohere`, `openai-compatible` or `none`, with
   `KNOWLEDGE_RERANK_MODEL`, `KNOWLEDGE_RERANK_URL` and `KNOWLEDGE_RERANK_KEY`. `openai-compatible` needs the URL, and
   a server on this machine needs no key. With a URL, the destination governance names is the URL's host
   (`vendorOfUrl`: Fireworks', OpenAI's, Voyage's and Cohere's API hosts are those vendors, loopback is `local`, and
   any other host is itself, so a vendor allowlist refuses it), whatever the provider is called.
2. **The Fireworks AI account the person can use**: a key saved in the vault, else the environment's account (the
   in-memory e002). **No new key is needed** on an install that already chats or embeds through Fireworks.
3. `FIREWORKS_API_KEY`, only when it points at Fireworks' own API.
4. `VOYAGE_API_KEY` (`rerank-2.5`, the model Voyage's docs recommend; DESIGN said `rerank-3`, which Voyage does not
   list), else `COHERE_API_KEY` (`rerank-v5.0-pro`).
5. None. Search keeps its fused order and the report says `no reranker: add a Fireworks key …`.

The embedder takes the same order, after the Embedder job's picked model (the same rule: it runs, or embedding
stops; [the project index › The embedder and the reranker](knowledge-index.md#the-embedder-and-the-reranker)):
`MEMORY_EMBEDDINGS_URL` when set, then a Fireworks key the person SAVED (the
vault), then the environment as memory's `embedderChoice` reads it (`OPENAI_API_KEY`, then `FIREWORKS_API_KEY`), then
the environment's Fireworks account. A key saved only in the vault gives vectors (DESIGN § 1.4.2), and a saved key
wins over a suspended environment one. Its destination is named by its base URL's host, like the reranker's. As with
`embedderChoice`, a test process never infers a provider from a key in the shell.

Work for no person (a background index job, `userId: null`) is governed and ledgered under the base's owner, else the
project's owner or creator, else the one person of this machine. Work for no organisation (the boot's look at the
model) gets an embedder that names its model and size and refuses to embed.

## The Fireworks call

`POST https://api.fireworks.ai/inference/v1/rerank` with `model`, `query`, `documents`, `top_n`,
`return_documents: false` and the instruction in `task`. The API refuses undeclared fields, so nothing else is sent.
The answer is read from `data[]`, as `index` and `relevance_score`, and `usage.prompt_tokens` gives the tokens.

- At most 50 documents go in one request, and more are batched; the batches go out together. A cross-encoder scores
  each document on its own, so scores from different batches can be compared.
- Each document is the chunk's header plus its display text, cut to 4,000 characters (about 1k tokens), so the model
  sees the path, the scope and the systems.
- Each request times out after 4 s. A timeout, a 429 or a 5xx is retried once with jitter. A 400 is never retried.
- An answer that skips, repeats or invents a document is refused, as is one with a non-numeric score.

Qwen3's scores are not calibrated, so the pipeline's cut is relative: it keeps scores at or above
`max(0.05, 0.25 × top)` (DESIGN § 5.4).

## One governed rerank

`rerankCandidates(deps, query, candidates)`, with candidates of the form `{ contentHash, text }`, on the caller's
handle (`scope.db`: a route's transaction when called inside one, so SQLite's one connection never waits on itself):

1. **Bounds.** More than 150 candidates are refused in words, never cut silently. Work with no organisation is
   refused: nothing would govern or pay for it.
2. **Governance first.** `knowledgeRefusalFor` reads the blocks on the vendor (the project's and the
   organisation's), the AI policy (its vendors, its models: the reranker is `fireworks/qwen3-reranker-8b`, tier
   `fast`) and the monthly ceiling. A refusal sends nothing, serves no cached score, writes a `blocked` trail row and
   gives the note `reranking is off here: <the sentence>`.
3. **Cache.** Passages this query already scored in this organisation are not sent again. The key is the reranker
   id, the sha256 of the organisation and the instruction, the folded query's sha256 and the sha256 of the passage
   AS SENT (so a renamed chunk whose header changed is scored anew). Folding trims the query and collapses
   whitespace; case is kept.
4. **Pauses** (`cooldown.ts`, by the key's fingerprint, never by organisation): a key whose account the vendor
   refused is not used for 10 minutes; a reranker that timed out or answered 429/5xx twice in a row is skipped for a
   minute. Saving a new key starts with no pause.
5. **Daily cap.** Once the organisation's `knowledge.rerank` spend for the UTC day reaches
   `KNOWLEDGE_RERANK_DAILY_USD` (default $25), nothing more is sent that day. An unpriced vendor's answered tokens
   count at $1/M for the cap (above every price we know; the ledger keeps its cost empty and names the gap). A search
   costs about $0.005–0.01 (the eval: $0.57 for 58 questions × 2 rerank configurations), so $25 is some 2,500
   searches a day. The default was $2 until 2026-11-24, which a few agent sessions spent: past the cap, results keep
   their fused order, and AutoHUB's recall@10 fell from 0.862 (F+R) to 0.655 (F). The owner's call is quality before
   cost. Once the cap is reached, the reranker's status line in the Knowledge panel says so (`ai.ts`), not only the
   search's note.
6. **The calls.** One batch per 50 passages, all at once, under one deadline for the stage (2.5 s). Each batch
   writes its own trail row (`sent` or `failed`, with the bytes) and its own **ledger row** (`knowledge.rerank`, role
   `embedder`, tier `fast`), priced from `SERVICE_PRICES`; a vendor that reports no tokens is estimated at four
   characters a token and the row's `cost_gap` says so. A batch that answered is paid for and cached even when
   another failed; the stage then answers `ok: false`.
7. **Merge.** Cached and new scores are combined and the candidates come back best first.

The function **never throws**. A refusal, a timeout, an HTTP error or a malformed answer gives `{ ok: false, note }`,
and lane A's pipeline keeps RRF order with the note in its report.

On 2026-11-23 the owner's Fireworks account answered 412, "suspended". It answers again since 2026-11-24, and
[the evaluation](knowledge-eval.md) measured the production pair. With the pauses, a refusal costs one failed call per
10 minutes, not one per search or per index batch.

## Spend for indexing

`index/embed.ts` guards every embedding run (DESIGN § 10.5; [the index](knowledge-index.md) › Jobs):

- What a person's OK does not cover waits when it is estimated over `KNOWLEDGE_EMBED_APPROVE_OVER_USD` ($5), until a
  person approves the server's own estimate (`approveKnowledgeEmbedding`).
- Before each round of requests, the run stops once the organisation's `knowledge.embed` spend for the UTC day
  reached `KNOWLEDGE_EMBED_DAILY_USD` ($25; `spend.ts › embedDayCapNote`), and the job comes back after midnight
  UTC.
- Words and symbols never wait.

`knowledgeAI`'s embedder is governed and ledgered (`knowledge.embed`) with the tokens the API reports
(`ApiEmbedder`'s new `onUsage`), and `knowledgeAI` returns its price per million tokens for the estimate
(`embedUsdPerMillionTokens`). A paused key gives no embedder (`embedderNote` says why), so an index job stops instead
of failing every batch.

## Merging

Lane C carries lane A's contract commit A0 (ceffd4f3), so its seams are A0's: `knowledgeAI(services, scope)` returns
`{ embedder, embedderNote, rerankerId, rerankerNote, embedUsdPerMillionTokens }`, `rerankStageFor(services, scope)`
returns A0's `RerankStage`, and the score cache is A0's `knowledge_rerank_cache`. The surface `knowledge` and its
`data_trail` rebuild are A0's governance 0004. Lane A's embed job should treat a null embedder with a pause note as
"stop until the next run", not retry every minute.

## Proof

- `tests/unit/memory/rerank.test.ts` (11): the adapters against recorded answers in each vendor's shape.
- `server/features/knowledge-bases/rerank/verify-knowledge-rerank.test.ts` (14), on SQLite with the real modules:
  fail-open; an org block and a project block with a fetch spy (no cached score while blocked); the AI policy's model
  list and monthly ceiling; one ledger row per batch with a partial failure paid for and cached; the cache (renamed
  passages, per organisation); the cap, unpriced vendors included; the golden passage from #30 to the top 4; a
  vault-saved key giving both the reranker and a governed, ledgered embedder; background work ledgered under the
  owner and tripping the embed cap; the key pause shared by reranker and embedder, the stage deadline and the
  transient pause; destinations named by host; the stage inside a transaction; more than 150 candidates refused.
- `verify-knowledge-rerank-mutants.sh` catches all 22 mutants (listed at its top).
- The live determinism probe (DESIGN § 10.6) is in [the evaluation](knowledge-eval.md). It ran on 2026-11-24. The
  scores are not bit-for-bit repeatable, but the probe saw no other request's answer (see the evaluation).
