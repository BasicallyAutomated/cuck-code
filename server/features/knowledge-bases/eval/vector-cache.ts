/**
 * The eval's embedding cache (A5.65): a paid embedder's vectors kept on disk by `(model, dims, sha256(text))`, so a
 * repository is embedded ONCE and every later run of the eval (a tagging change, another configuration) reuses them.
 * A chunk's text is what the index embeds (its `index_text`); tagging rewrites only the words index, never that
 * text, so a re-tagged index asks for exactly the vectors the first run paid for.
 *
 * Eval-only: the app keys its own vectors by content hash already (../index/embed.ts). The file lives under the
 * eval's `--out` (never in a repository) and holds vectors only, no text.
 */
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { EmbedderPort } from '@cuckcode/memory';

export interface VectorCache {
  /** The cached embedder: answers what the file holds, asks `inner` for the rest and stores what it answers. */
  wrap(inner: EmbedderPort): EmbedderPort;
  /** Hits and misses since the cache was opened. */
  readonly stats: { hits: number; misses: number };
  /** What filling the cache cost, per repository, across runs (the run that paid writes it). */
  recordPaid(repo: string, model: string, usd: number, tokens: number): void;
  paid(repo: string, model: string): { readonly usd: number; readonly tokens: number } | null;
  close(): void;
}

const keyOf = (model: string, dims: number, text: string): string =>
  createHash('sha256')
    .update(`${model}\u0000${String(dims)}\u0000${text}`)
    .digest('hex');

export function openVectorCache(file: string): VectorCache {
  const db = new DatabaseSync(file);
  // Two runs (two repositories) may share the file: a writer waits for the other rather than failing.
  db.exec(`pragma journal_mode = wal; pragma busy_timeout = 60000;
    create table if not exists vectors (key text primary key, vec blob not null);
    create table if not exists paid (repo text not null, model text not null, usd real not null, tokens integer not null,
      primary key (repo, model));`);
  const get = db.prepare('select vec from vectors where key = ?');
  const put = db.prepare('insert or ignore into vectors (key, vec) values (?, ?)');
  const stats = { hits: 0, misses: 0 };
  return {
    stats,
    wrap(inner) {
      return {
        model: inner.model,
        dimensions: inner.dimensions,
        async embed(texts, signal) {
          const keys = texts.map((text) => keyOf(inner.model, inner.dimensions, text));
          const out: (readonly number[] | undefined)[] = keys.map((key) => {
            const row = get.get(key) as { vec: Uint8Array } | undefined;
            if (row === undefined) return undefined;
            const floats = new Float32Array(row.vec.buffer, row.vec.byteOffset, row.vec.byteLength / 4);
            return [...floats];
          });
          const missing = out.flatMap((vector, index) => (vector === undefined ? [index] : []));
          stats.hits += texts.length - missing.length;
          stats.misses += missing.length;
          if (missing.length > 0) {
            const answered = await inner.embed(
              missing.map((index) => texts[index] ?? ''),
              signal,
            );
            if (answered.length !== missing.length)
              throw new Error(`the embedder answered ${String(answered.length)} of ${String(missing.length)} texts`);
            for (const [i, index] of missing.entries()) {
              const vector = answered[i] ?? [];
              out[index] = vector;
              const bytes = new Uint8Array(Float32Array.from(vector).buffer);
              put.run(keys[index] ?? '', bytes);
            }
          }
          return out.map((vector) => vector ?? []);
        },
      };
    },
    recordPaid(repo, model, usd, tokens) {
      db.prepare(
        `insert into paid (repo, model, usd, tokens) values (?, ?, ?, ?)
         on conflict (repo, model) do update set usd = usd + excluded.usd, tokens = tokens + excluded.tokens`,
      ).run(repo, model, usd, tokens);
    },
    paid(repo, model) {
      const row = db.prepare('select usd, tokens from paid where repo = ? and model = ?').get(repo, model) as
        { usd: number; tokens: number | bigint } | undefined;
      return row === undefined ? null : { usd: row.usd, tokens: Number(row.tokens) };
    },
    close() {
      db.close();
    },
  };
}
