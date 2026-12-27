/**
 * verify-memory-retrieval (A1b.7, A1b.8): a fixed question set run against every store, with and without vectors,
 * through a DETERMINISTIC test embedder (no vendor key, no GPU). It proves that
 *   - the right note is found in the top 3 for every question WITH vectors, and that vectors beat words on the
 *     paraphrased questions (they share no word with their note);
 *   - with the embedder down, retrieval degrades to words: it still answers the word questions, flags itself, never throws;
 *   - a superseded fact is never returned, and a duplicate is merged to one.
 *
 *   node scripts/verify/memory-retrieval.ts
 */
import {
  correctMemory,
  createMemory,
  mergeDuplicates,
  retrieve,
  TestEmbedder,
  runEmbedJob,
  type EngineDeps,
} from '@cuckcode/memory';
import { tokenize } from '@cuckcode/memory';
import { CONCEPTS, NOTES, QUESTIONS } from './lib/memory-corpus.ts';
import { caller, storeFactories, type Env } from './lib/memory-env.ts';

const alice = caller('alice');
const anchor = { kind: 'organization', id: 'org-1' } as const;
const actor = { kind: 'person', personId: 'alice' } as const;

async function load(deps: EngineDeps): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const note of NOTES) {
    const m = await createMemory(
      deps.host,
      alice,
      {
        anchor,
        kind: 'fact',
        categoryId: null,
        text: note.text,
        provenance: { personId: 'alice', sourceId: 's', sourceKind: 'person', confidence: 1 },
        toolName: null,
      },
      actor,
    );
    ids.set(note.key, m.id);
    await runEmbedJob(deps, m.id);
  }
  return ids;
}

async function recallAt(
  deps: EngineDeps,
  ids: Map<string, string>,
  k: number,
  filter: (q: (typeof QUESTIONS)[number]) => boolean,
): Promise<{ hit: number; total: number; misses: string[] }> {
  let hit = 0;
  let total = 0;
  const misses: string[] = [];
  for (const q of QUESTIONS.filter(filter)) {
    total += 1;
    const r = await retrieve(deps, { caller: alice, message: q.ask, limit: k, recordUsage: false });
    if (r.memories.slice(0, k).some((m) => m.memory.id === ids.get(q.expect))) hit += 1;
    else misses.push(q.ask);
  }
  return { hit, total, misses };
}

const state = { failed: false };
const say = (line: string) => process.stdout.write(`${line}\n`);
const must = (ok: boolean, line: string) => {
  say(`${ok ? 'ok  ' : 'FAIL'} ${line}`);
  if (!ok) state.failed = true;
};

// The paraphrased questions must truly share no word (after stemming) with their note, or "vectors beat words" is a bluff.
for (const q of QUESTIONS.filter((x) => x.paraphrase)) {
  const note = NOTES.find((n) => n.key === q.expect);
  const shared = tokenize(q.ask).filter((t) => tokenize(note?.text ?? '').includes(t));
  must(
    shared.length === 0,
    `paraphrase "${q.ask}" shares no word with its note${shared.length > 0 ? ` (shares: ${shared.join(', ')})` : ''}`,
  );
}

for (const factory of await storeFactories()) {
  say(`\n== ${factory.name}`);
  const embedder = new TestEmbedder({ dimensions: 768, concepts: CONCEPTS });
  const env: Env = await factory.make();
  try {
    const deps = env.engine({ embedder });
    const ids = await load(deps);

    const withVectors = await recallAt(deps, ids, 3, () => true);
    must(
      withVectors.hit === withVectors.total,
      `with vectors: ${String(withVectors.hit)}/${String(withVectors.total)} questions find their note in the top 3${withVectors.misses.length > 0 ? ` (missed: ${withVectors.misses.join('; ')})` : ''}`,
    );

    const wordsEnv = env.engine({ embedder: null });
    const wordsOnly = await recallAt(wordsEnv, ids, 3, () => true);
    const paraVec = await recallAt(deps, ids, 3, (q) => q.paraphrase);
    const paraWords = await recallAt(wordsEnv, ids, 3, (q) => q.paraphrase);
    must(
      paraWords.hit === 0 && paraVec.hit === paraVec.total,
      `vectors answer the paraphrased questions words cannot: ${String(paraVec.hit)}/${String(paraVec.total)} vs ${String(paraWords.hit)}/${String(paraWords.total)}`,
    );
    const wordQs = await recallAt(wordsEnv, ids, 3, (q) => !q.paraphrase);
    must(
      wordQs.hit === wordQs.total,
      `without vectors the word questions still answer: ${String(wordQs.hit)}/${String(wordQs.total)} (all-question recall ${String(wordsOnly.hit)}/${String(wordsOnly.total)})`,
    );

    embedder.down = true;
    const down = await retrieve(deps, {
      caller: alice,
      message: 'who has to sign off an invoice',
      limit: 3,
      recordUsage: false,
    });
    must(
      down.degraded === 'embedder-down' && down.memories.some((m) => m.memory.id === ids.get('invoice-approval')),
      'embedder down: retrieval flags itself degraded and still finds the word match, no throw',
    );
    embedder.down = false;

    const old = await createMemory(
      deps.host,
      alice,
      {
        anchor,
        kind: 'fact',
        categoryId: null,
        text: 'The ferry leaves from pier nine.',
        provenance: { personId: 'alice', sourceId: 's', sourceKind: 'person', confidence: 1 },
        toolName: null,
      },
      actor,
    );
    await runEmbedJob(deps, old.id);
    const fresh = await correctMemory(deps.host, alice, old.id, 'The ferry leaves from pier twelve.', actor);
    await runEmbedJob(deps, fresh.id);
    const ferry = await retrieve(deps, {
      caller: alice,
      message: 'where does the ferry leave from',
      limit: 5,
      recordUsage: false,
    });
    must(
      ferry.memories.length === 1 && ferry.memories[0]?.memory.id === fresh.id,
      'a superseded fact is not returned; only its replacement',
    );

    for (const text of [
      'The shop closes at five on Fridays.',
      'The shop closes at five on Fridays!',
      'the shop closes at five on fridays',
    ]) {
      const d = await createMemory(
        deps.host,
        alice,
        {
          anchor,
          kind: 'fact',
          categoryId: null,
          text,
          provenance: { personId: 'alice', sourceId: 's', sourceKind: 'person', confidence: 1 },
          toolName: null,
        },
        actor,
      );
      await runEmbedJob(deps, d.id);
    }
    const before = await retrieve(deps, {
      caller: alice,
      message: 'when does the shop close on friday',
      limit: 5,
      recordUsage: false,
    });
    must(
      before.memories.filter((m) => m.memory.text.toLowerCase().includes('shop closes')).length === 1,
      'duplicates collapse to one in the result',
    );
    must((await mergeDuplicates(deps, anchor)) === 2, 'the consolidate job folds the two stored duplicates');
  } finally {
    await env.dispose();
  }
}

say(state.failed ? '\nverify-memory-retrieval: FAILED' : '\nverify-memory-retrieval: all checks passed');
process.exit(state.failed ? 1 : 0);
