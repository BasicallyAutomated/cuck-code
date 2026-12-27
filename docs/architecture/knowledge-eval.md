# The knowledge eval

How the project index is measured (ledger A5.40). It asks 65 questions with known answers, then measures recall,
MRR, symbol hits and latency for each search configuration, with the results before (today) and after. The design is
in the knowledge program's DESIGN.md (§ 12). [The knowledge reranker](knowledge-rerank.md) is the stage it judges
first.

## The pieces (`server/features/knowledge-bases/eval/`)

| File                           | What it does                                                                                                                                                                                                                                             |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gold/{autohub,sampleshop}.json` | The gold set: 43 AutoHUB items at `6b16932b4` and 22 Sampleshop items at `9cf8c6b4d`. Each item has a question, its gold files and symbols, the system scope a person would name and, for 20 items, an identifier-free paraphrase. S06 has a hard negative |
| `verify-gold.ts`               | Checks every item at its commit (the path exists, the symbol is a word in it: `git cat-file`, `git grep -w`) and refuses a stale one. `--write-doc-items` generates A37–A43 from CLAUDE.md sentences, with the path replaced by "this file"              |
| `git-tree.ts`                  | Reads a repository at a commit (`ls-tree`, `cat-file --batch`), never the working tree, so runs are reproducible                                                                                                                                         |
| `baseline.ts`                  | Today's search frozen verbatim (`passagesOf`, `rankPassages` and the transfer's file selection at 135dc5bd) for B0 and B1                                                                                                                                |
| `metrics.ts`                   | recall@10, coverage@10, MRR, symbol@10 (the gold file holding the symbol as a word), recall@20, the hard negative and p50/p95                                                                                                                            |
| `harness.ts`                   | Each configuration as a searcher; the oracle ceiling and the noise control; the spend meter, capped at $10 across all runs (`spend.json`)                                                                                                                |
| `pipeline-types.ts`            | The request and answer of the index rows (L, V, F, F+S, F+R, F+S+R, F+S+R(lines), CONTROL-shuffle)                                                                                                                                                       |
| `pipeline.ts`                  | The index rows' engine: a scratch local-mode index of a clean clone at the commit, built by the real index runs, tagging and embedding, asked through the real `searchIndex`; a checkout that is not clean at the commit is refused                      |
| `run-eval.ts`, `report.ts`     | The CLI, which writes `report.json` and `report.md` per repository                                                                                                                                                                                       |
| `probe-determinism.ts`         | The live Fireworks probe (DESIGN § 10.6), with the scores' spread over eight identical requests                                                                                                                                                          |
| `vector-cache.ts`              | `--ai app`'s vectors on disk by content, so a repository is paid for once                                                                                                                                                                                |

Run it gated, and only read-only on the repositories:
`HEAVY_LEAD=1 heavy --mem 14 --name 'knowledge-eval' -- node server/features/knowledge-bases/eval/run-eval.ts --repo <path> --set autohub|sampleshop`.
The reranker's key comes from the environment and is never printed. The index rows also need `--checkout <clone>`
(`git clone --shared --no-checkout <repo> <dir>` then `git -C <dir> checkout --detach <commit>`: nothing is written
to the repository), an embedder (`--embedder-url <OpenAI-compatible base> --embedder-model <m> --embedder-dims <n>`)
and, for the `+R` rows, a reranker (the environment's key, or `--rerank-url <a Fireworks-shaped base> --rerank-model
<m>`). Set `TMPDIR` to a roomy folder: the scratch database is 0.9–1.3 GB.

**The production pair, through the app's own pools:** `--ai app` (with `FIREWORKS_API_KEY` in the environment) builds
the scratch engine with that key and asks `knowledgeAI` and `rerankStageFor` for the embedder and the reranker, in the
app's one key order. It gets Fireworks `qwen3-embedding-8b` at 768 dimensions and `qwen3-reranker-8b`, governed and
ledgered as in production (the daily rerank cap is raised to $100 for the eval). Vectors go through
`<out>/vector-cache.sqlite` (`vector-cache.ts`, keyed by model, dimensions and the text's SHA-256), so each repository
is embedded once and a later run (a tagging change) pays only for its queries and reranks. Run the repositories one
after the other: two embedding at once share Fireworks' rate limit and one starves. The report adds the rerank calls'
latency (calls the score cache answered none of) and the ledger's tokens and dollars.

## The configurations

- **B0:** today's search. Docs come first, then source, text files of at most 256 KB, the first 2,000.
- **B1:** today's algorithm with no file cap.
- **B1+R:** B1's top 50 reranked by the real reranker.
- **B1+R(ceiling):** the same 50 ordered by an oracle that knows the gold. This is the headroom a reranker has over
  today's candidates, not a reranker.
- **CONTROL-noise:** the same 50 under seeded random scores. It must lose to B1.
- **L, V, F, F+S, F+R, F+S+R, F+S+R(lines):** the project index (`pipeline.ts`): words, vectors, both fused (with
  the symbol and path lists), the question's system scope, the reranker. F+S+R(lines) needs a second index built with
  the lines chunker and is not run.
- **CONTROL-shuffle:** F+S+R with each scoped question asked under a system it does NOT name (`wrongScopes`: a seeded
  pick among the other items' systems). Its recall@10 must fall below F+S+R's; a shuffle that does not drop is
  reported as a fail.

## First numbers, 2026-11-23 (buildbox, gated, words only)

These came before the merge. B0 and B1 rank by words only, because the vectors in these rows come from lane A's
index. The real reranker row did not run, because Fireworks refused the account (below).

| AutoHUB @ 6b16932b4 (58 questions)                      | recall@10 | MRR   | symbol@10 | recall@20 | p50 / p95     |
| ------------------------------------------------------- | --------- | ----- | --------- | --------- | ------------- |
| B0 (today: 2,000 of 17,655 text files, 17,682 passages) | 0.155     | 0.072 | 0.053     | 0.172     | 1.30 / 1.53 s |
| B1 (all 17,655 files, 77,778 passages)                  | 0.569     | 0.321 | 0.316     | 0.707     | 5.62 / 6.52 s |
| B1+R(ceiling)                                           | 0.793     | 0.793 | 0.500     | 0.793     | (B1's)        |
| CONTROL-noise                                           | 0.155     | 0.074 | 0.053     | 0.500     | (B1's)        |

| Sampleshop @ 9cf8c6b4d (27 questions)             | recall@10 | MRR   | symbol@10 | recall@20 | p50 / p95     |
| ----------------------------------------------- | --------- | ----- | --------- | --------- | ------------- |
| B0 (2,000 of 6,206 text files, 19,927 passages) | 0.148     | 0.121 | 0.063     | 0.185     | 1.66 / 1.80 s |
| B1 (all 6,206 files, 56,951 passages)           | 0.370     | 0.227 | 0.250     | 0.556     | 4.52 / 5.08 s |
| B1+R(ceiling)                                   | 0.667     | 0.667 | 0.438     | 0.667     | (B1's)        |
| CONTROL-noise                                   | 0.296     | 0.096 | 0.188     | 0.407     | (B1's)        |

What the numbers say:

- **The 2,000-file cap alone** costs AutoHUB 0.41 of recall@10 (0.155 against 0.569) and Sampleshop 0.22. Today, 15,655
  of AutoHUB's text files are never searched.
- **Today's search does not find a paraphrased question** in AutoHUB: 0.000 at B0 and 0.200 at B1. Words alone cannot
  carry a question asked without the identifiers.
- **A reranker has room.** Over today's uncapped top 50, a perfect reranker reaches MRR 0.793 for AutoHUB against
  B1's 0.321, and 0.667 for Sampleshop against 0.227. The real reranker's share of that gap is the B1+R row.
- **The control behaves:** random scores lose (MRR 0.074 against 0.321, and 0.096 against 0.227). Sampleshop's hard
  negative (S06) is 0 in every row: the gold `cutcor/api/server.py` never reaches the top 20 by words. That is a
  case for the system scope.
- **Uncapped search is too slow today:** 5–6 s a query by words alone, before any vector. The design's indexes target
  at most 300 ms.

Reports: `$CLAUDE_SCRATCH/knowledge-eval/<repo>-<commit>/report.{json,md}`, with every question's score and its top
five files.

## Every row, at the integration gate (2026-11-23, buildbox, gated)

The merged tree (cc/knowledge at 383f8cdc) on clones at the pinned commits, every row from one index per repository.
Fireworks still refused the account (`412`), so two stand-ins ran on buildbox's GPU (Ollama 0.34, RTX 5090), shared with
other work:

- **embedder:** `qwen3-embedding:0.6b` at 768 dimensions, through the app's own `ApiEmbedder` (an OpenAI-compatible
  URL). Production's default is Fireworks `qwen3-embedding-8b`.
- **reranker:** Qwen3-Reranker-**4B** (Q4_K_M GGUF), scored as the Qwen3 reranker scores (P("yes") for the query, the
  passage and the instruction), behind a server with Fireworks' `/rerank` request and answer, called through
  `FireworksReranker`. Production's default is the 8B on Fireworks: its quality should be at least this, and its
  latency was not measured.

| AutoHUB @ 6b16932b4 (58 questions; 15 paraphrases) | recall@10     | MRR           | paraphrase recall@10 / MRR | p50 / p95      |
| -------------------------------------------------- | ------------- | ------------- | -------------------------- | -------------- |
| B0 (today)                                         | 0.155         | 0.072         | 0.000 / 0.000              | 1.36 / 1.64 s  |
| B1 (today, no cap)                                 | 0.569         | 0.321         | 0.200 / 0.117              | 5.85 / 7.34 s  |
| B1+R                                               | 0.741         | 0.448         | 0.333 / 0.244              | (stand-in)     |
| L (FTS5)                                           | 0.517         | 0.261         | 0.200 / 0.057              | 91 / 706 ms    |
| V (vectors)                                        | 0.431         | 0.235         | 0.133 / 0.067              | 122 / 1,068 ms |
| F (fused)                                          | 0.569         | 0.307         | 0.200 / 0.142              | 111 / 753 ms   |
| F+S (scoped)                                       | 0.586         | 0.267         | 0.200 / 0.040              | 306 / 997 ms   |
| F+R                                                | **0.759**     | 0.488         | 0.333 / 0.300              | (stand-in)     |
| F+S+R (the target)                                 | 0.655         | 0.449         | 0.333 / 0.283              | (stand-in)     |
| CONTROL-noise / CONTROL-shuffle                    | 0.155 / 0.293 | 0.074 / 0.159 | –                          | –              |

| Sampleshop @ 9cf8c6b4d (27 questions; 5 paraphrases) | recall@10     | MRR           | paraphrase recall@10 / MRR | p50 / p95     |
| -------------------------------------------------- | ------------- | ------------- | -------------------------- | ------------- |
| B0 (today)                                         | 0.148         | 0.121         | 0.200 / 0.200              | 1.73 / 1.93 s |
| B1 (today, no cap)                                 | 0.370         | 0.227         | 0.200 / 0.100              | 4.89 / 5.43 s |
| B1+R                                               | 0.519         | 0.284         | 0.200 / 0.050              | (stand-in)    |
| L (FTS5)                                           | 0.444         | 0.207         | 0.200 / 0.025              | 73 / 228 ms   |
| V (vectors)                                        | 0.481         | 0.215         | 0.200 / 0.033              | 100 / 299 ms  |
| F (fused)                                          | 0.556         | 0.291         | 0.200 / 0.050              | 93 / 245 ms   |
| F+S (scoped)                                       | 0.593         | 0.400         | 0.400 / 0.267              | 488 / 645 ms  |
| F+R                                                | 0.704         | 0.360         | 0.200 / 0.100              | (stand-in)    |
| F+S+R (the target)                                 | **0.704**     | **0.476**     | 0.400 / 0.300              | (stand-in)    |
| CONTROL-noise / CONTROL-shuffle                    | 0.296 / 0.111 | 0.096 / 0.056 | –                          | –             |

The index, whole repository, no cap:

|          |  files | chunks (embeddable) | symbols | systems | index / tag / embed    | database (words, vectors) |    RSS |
| -------- | -----: | ------------------: | ------: | ------: | ---------------------- | ------------------------- | -----: |
| AutoHUB  | 18,339 |     96,744 (91,172) | 136,279 |     182 | 278 s / 103 s / 51 min | 1,323 MB (95 MB, 276 MB)  | 1.0 GB |
| Sampleshop |  6,444 |     63,419 (62,563) |  84,901 |      31 | 198 s / 54 s / 40 min  | 889 MB (71 MB, 189 MB)    | 0.9 GB |

The embedding time is the local 0.6B on a shared GPU, two repositories at once (about 25 chunks a second each). The
longest write transaction was 1.6 s. A query's embedding took p50 28–32 ms. All five checks pass on both
repositories: F+S+R ≥ B0 + 0.25, F+R beats F on MRR, B1+R beats B1, the noise loses to B1, and the wrong scope drops
recall. Every scoped question's systems resolved, except AutoHUB's A19 (`delivery`, offered `delivery-routes`, so it
was searched whole).

What the numbers say:

- **Indexing everything is the largest win.** B0 → F is +0.41 recall@10 on AutoHUB and +0.41 on Sampleshop. The words
  index answers in about 0.1 s, where today's uncapped search took 5–6 s.
- **The reranker is the next largest:** +0.19 recall@10 and +0.18 MRR on AutoHUB (F → F+R), and +0.15 / +0.07 on
  Sampleshop, even with the 4B stand-in. On today's own candidates (B1 → B1+R) it adds +0.17 and +0.15 recall@10.
- **The system scope helps Sampleshop and hurts AutoHUB.** On Sampleshop, F+S+R has the best MRR (0.476 against F+R's
  0.360). On AutoHUB, F+S+R loses 0.10 recall@10 to F+R. Six questions (eight with their paraphrases) lose their answer under the scope, and in
  each one the answer is a shared file outside the module's folder that the module's systems never claimed:
  `HomeScreenLayoutService.ts` for `home-screen`, `file-access/place.ts` and `plugins/lib/chunkedUploadRoutes.ts`
  for `files`, `plugins/lib/sseStream.ts` for `llmchat`, `utils/cardFeed.ts` for `cardfeed` and
  `project-types/effects.ts` for `launchsite`. AutoHUB reaches services through a DI container, so no import ties
  `core/services/*` to a module. The module's own CLAUDE.md names those files (by path suffix or by class), but the
  tagger reads a doc's mentions as the DOC touching a system, never as the doc's system claiming the files it names.
  That is the next fix (a system's own docs claim the paths and symbols they name), and the scope stays opt-in until
  it lands.
- **The scope costs latency:** p50 +195 ms on AutoHUB and +395 ms on Sampleshop over F, with buildbox shared and loaded.
- **Paraphrases are still weak:** at most 0.40 recall@10. The 0.6B embedder is small, and the production 8B should do
  better here.
- **The rerank latency was not measured.** The 2–4 s in those rows is the local 4B on a shared GPU.

Reports: `report.{json,md}` per repository under the eval's `--out`, with every question's score and top five files.

## The production pair (2026-11-24, buildbox, gated, Fireworks)

The same clones and gold sets, the index rows with `--ai app`: Fireworks `qwen3-embedding-8b` (768 dimensions) and
`qwen3-reranker-8b`, picked, governed and ledgered by the app itself. **r1** is the tree before the systems fix (the
merged cc/knowledge), **r3** after it: a system's own docs claim the files they name, and a claim ranks first in the
touch cap (`systems/claims.ts`, ledger A5.65). The B rows do not depend on the index and ran once, in r1.

| AutoHUB (58; 15 paraphrases) | recall@10        | MRR               | paraphrase recall@10 / MRR | p50 / p95 (search, rerank incl.) |
| ---------------------------- | ---------------- | ----------------- | -------------------------- | -------------------------------- |
| B0 (today)                   | 0.155            | 0.072             | 0.000 / 0.000              | 1.32 / 1.69 s                    |
| B1 (today, no cap)           | 0.569            | 0.321             | 0.200 / 0.117              | 5.50 / 6.41 s                    |
| B1+R                         | 0.724            | 0.421             | 0.333 / 0.195              | 6.28 / 7.31 s                    |
| L / V                        | 0.517 / 0.724    | 0.261 / 0.383     | 0.200 / 0.467 (recall)     | 86 / 106 ms p50                  |
| F                            | 0.655            | 0.344             | 0.267 / 0.119              | 113 ms / 1.11 s                  |
| F+S r1 → r3                  | 0.621 → 0.707    | 0.312 → 0.386     | 0.267 → 0.400 (recall)     | 323 ms / 994 ms (r3)             |
| F+R (r1, r3)                 | **0.879**, 0.862 | 0.531, 0.531      | 0.667 / 0.336–0.369        | 999 ms / 2.34 s (r3)             |
| F+S+R r1 → r3                | 0.724 → 0.845    | 0.502 → **0.559** | 0.533 → 0.667 / 0.442      | 913 ms / 2.08 s (r3)             |
| CONTROL-noise / -shuffle     | 0.155 / 0.345    | 0.074 / 0.211     | –                          | –                                |

| Sampleshop (27; 5 paraphrases) | recall@10     | MRR              | paraphrase recall@10 / MRR | p50 / p95 (search, rerank incl.) |
| ---------------------------- | ------------- | ---------------- | -------------------------- | -------------------------------- |
| B0 (today)                   | 0.148         | 0.121            | 0.200 / 0.200              | 1.66 / 1.83 s                    |
| B1 (today, no cap)           | 0.370         | 0.227            | 0.200 / 0.100              | 4.60 / 5.21 s                    |
| B1+R                         | 0.519         | 0.306            | 0.200 / 0.200              | 5.47 / 6.05 s                    |
| L / V                        | 0.444 / 0.778 | 0.207 / 0.302    | 0.200 / 0.800 (recall)     | 65 / 82 ms p50                   |
| F                            | 0.704         | 0.307            | 0.400 / 0.117              | 105 / 394 ms                     |
| F+S (r1, r3)                 | 0.704         | 0.346, 0.355     | 0.600 / 0.200              | 570 / 740 ms (r3)                |
| F+R (r1, r3)                 | **0.852**     | 0.512, 0.487     | 0.800 / 0.540              | 999 ms / 1.69 s (r3)             |
| F+S+R (r1, r3)               | 0.778         | 0.571, **0.574** | 0.800 / 0.550–0.567        | 781 ms / 1.23 s (r3)             |
| CONTROL-noise / -shuffle     | 0.296 / 0.111 | 0.096 / 0.093    | –                          | –                                |

A rerank call the score cache answered none of took p50 750–890 ms and p95 1.0–2.2 s (AutoHUB 82 calls, Sampleshop
28 per run). A query's embedding took p50 136–215 ms and p95 1.1–1.3 s, apart from the rows above. Every check passes
on both repositories, in every run.

| Index build | files found | indexed (words only) | skipped by rule                                                  |           chunks (vectors) | index / tag   | embed    | embedding cost                   |
| ----------- | ----------: | -------------------: | ---------------------------------------------------------------- | -------------------------: | ------------- | -------- | -------------------------------- |
| AutoHUB     |      18,339 |          17,910 (70) | 429: binary 425, lockfile 4                                      |            96,744 (91,172) | 268 s / 102 s | 26.6 min | $3.56 (35.6M tokens)             |
| Sampleshop    |       6,444 |            5,708 (9) | 736: vendored 675, binary 55, lockfile 3, submodule 2, symlink 1 |            63,419 (62,559) | 195 s / 52 s  | ≈ 18 min | ≈ $2.7 (≈ 27M tokens)            |
| Cuck Code   |       7,982 |           7,609 (57) | 373: binary 371, lockfile 2                                      | 36,472 (35,353 embeddable) | 178 s / 41 s  | not run  | ≈ $1.4 (≈ 14M tokens, estimated) |

"Words only" files are indexed by their words and never embedded (generated, large data, minified). Sampleshop's first
embedding run shared Fireworks' rate limit with AutoHUB's and starved: it stopped after 49,466 vectors, which the cache
kept. Its cost and time above are scaled from the 13,093 vectors its second run paid for ($0.56, 5.6M tokens). Each
eval run's reranking cost $0.57 (AutoHUB) and $0.28 (Sampleshop). The whole day, every run included, cost about $10.

What the numbers say:

- **The cap was the problem, and the index fixes it.** B0 → F+R is +0.72 recall@10 on AutoHUB (0.155 → 0.879) and
  +0.70 on Sampleshop. Today's capped search left 15,655 of AutoHUB's text files out.
- **The production embedder is much better than the stand-in.** V alone is 0.724 (AutoHUB) and 0.778 (Sampleshop),
  against 0.431 and 0.481 with the 0.6B. Paraphrases improve the most: V 0.467 and 0.800.
- **Fusion now costs recall to the vectors.** F is below V on both repositories (0.655 against 0.724, and 0.704 against
  0.778), because the words list pulls in identifier matches. The reranker recovers it: F+R is the best recall row on
  both. Weighting the lists is a follow-up (the reranker sees the top 50 either way).
- **The systems fix works, and the scope stays opt-in.** On AutoHUB the fix takes F+S+R from 0.724 to 0.845 recall@10
  and gives it the best MRR (0.559, against F+R's 0.531), and paraphrases reach F+R's recall. It still finds a little
  less than F+R (0.845 against 0.862–0.879). Three answers are still lost under the scope, and only the root CLAUDE.md
  names them: `plugins/lib/chunkedUploadRoutes.ts` (files), `utils/cardFeed.ts` (cardfeed, twice). On Sampleshop the fix
  changes nothing (0.778, with no shared service named only in a doc). A scope a person names stays a narrowing they
  ask for.
- **The reranker is not bit-for-bit repeatable.** F+R's recall moved from 0.879 to 0.862 between two runs of the same
  index, and Sampleshop's MRR moved from 0.512 to 0.487. The probe (below) shows why.

**The determinism probe** (`probe-determinism.ts`, 2026-11-24, $0.006) fails its exact checks. Eight identical
requests gave one document scores up to 0.0195 apart (bfloat16 steps: Fireworks batches requests on the GPU), and a
reversed order moved one score by 0.0117. The best document was the same in all eight, but the top-five set changed.
The canary ranked last (12th of 12) every time, a 100-document request was scored, and no score looked like another
request's answer. That is arithmetic noise, not the cross-request leak § 10.6 guards against, so Fireworks stays the
default. The probe still exits 1 on exactness, on purpose, and its `stability` block records the spread.

## What is not measured yet, and why

- **F+S+R(lines):** it needs a second index built with the lines chunker, and was not run.
- **Cuck Code's own gold set:** it does not exist yet. Its index was built (words only) to count its files.

## Proof

`pipeline.test.ts` (3) builds the eval index of a fixture git repo through the real runs. It answers by words,
fused, under a system scope and reranked, and refuses a dirty or moved checkout. Dropping the scope makes it fail.
`eval.test.ts` (14) covers the following:

- The frozen copies rank exactly as today's `indexing.ts` does on generated corpora.
- Today's file selection.
- Each metric, with word boundaries and the hard negative.
- A fixture git repo, where a true item passes and two stale items are refused (the negative controls).
- The doc-statement generation, with the path hidden.
- The corpus read at the commit, not from an edited working tree.
- The ceiling and identity rerankers, and deterministic noise.
- The shared B1 search, which is asked once.
- An account refusal stopping a configuration.
- The spend cap.
- The checks, and CONTROL-shuffle: its wrong scopes never name the item's own system, and a shuffle row that does
  not drop below F+S+R is a fail.
