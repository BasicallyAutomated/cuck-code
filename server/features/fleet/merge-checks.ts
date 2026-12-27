/**
 * The fleet board's Merge checks (A3.31; src/api/contract/merge-checks.ts, docs/architecture/build-tooling.md):
 * `GET /v1/fleet/merge-checks` answers, per gated merge, the checks it was owed or spared and why, exactly as the gate
 * recorded them. scripts/t2.sh writes `affected --explain`'s selection beside its plan
 * (`<T3_ROOT>/<commit>/t2-plan/full/explain.json`, scripts/lib/affected/explain.ts); this route reads those files
 * under MERGE_CHECKS_ROOT and nothing else. It never runs git or the selection itself: what the board shows is what
 * the gate decided.
 *
 *   no MERGE_CHECKS_ROOT, a root that is not there, or one holding no record   `not_found` ("not recorded"): the panel
 *                                                                              says this server records none
 *   a record that does not parse                                                left out (and logged), never guessed
 *
 * Who may read it is the board's rule: the signed-in person (the app's one person).
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import * as z from 'zod';
import type { MergeCheckRecord, MergeChecksData } from '../../../src/api/contract/index.ts';
import { mergeChecksDataSchema } from '../../../src/api/worker/http/merge-checks.ts';
import { timestamp } from '../../../src/api/worker/schemas.ts';
import { HttpError } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';

/** Where t2.sh keeps a merge's explanation, under its run folder. */
export const EXPLAIN_FILE = path.join('t2-plan', 'full', 'explain.json');
/** The newest merges the board shows. */
export const MERGE_CHECKS_SHOWN = 50;

/** The message of the "not recorded" answer (a `not_found`; the panel shows its own words for it). */
export const NOT_RECORDED = 'Merge checks are not recorded on this server.';

const text = z.string().max(500);
/** What `affected --explain --json` writes (scripts/lib/affected/explain.ts › MergeExplanation), checked as read. */
const explanationSchema = z.object({
  base: z.string().min(4).max(64),
  rev: z.string().min(4).max(64),
  changed: z.array(z.string()),
  checks: z
    .array(
      z.object({
        name: z.string().min(1).max(80),
        selected: z.boolean(),
        reasons: z.array(text).max(200),
        scope: z.string().max(200).nullable(),
      }),
    )
    .max(100),
  waveOnly: z.array(z.string().max(80)).max(50),
  outsideGate: z.array(z.string().max(80)).max(50),
  /** Written by a later t2.sh; absent: the range stands in. */
  title: text.optional(),
  /** Written by a later t2.sh; absent: when the file was written. */
  at: timestamp.optional(),
});

/** One recorded explanation as the board's record. */
export function recordOf(raw: unknown, writtenAt: Date): MergeCheckRecord | null {
  const parsed = explanationSchema.safeParse(raw);
  if (!parsed.success) return null;
  const explanation = parsed.data;
  return {
    rev: explanation.rev,
    base: explanation.base,
    title: explanation.title ?? `${explanation.base.slice(0, 8)}..${explanation.rev.slice(0, 8)}`,
    at: explanation.at ?? writtenAt.toISOString(),
    changedFiles: explanation.changed.length,
    checks: explanation.checks.map(({ name, selected, reasons, scope }) => ({ name, selected, reasons, scope })),
    waveOnly: explanation.waveOnly,
    outsideGate: explanation.outsideGate,
  };
}

/**
 * Every merge recorded under `root`, newest first (at most MERGE_CHECKS_SHOWN), or null when nothing is recorded
 * there. `onBad` hears of a record that does not parse.
 */
export async function readMergeChecks(
  root: string,
  onBad: (file: string, why: string) => void = () => undefined,
): Promise<MergeChecksData | null> {
  let runs: string[];
  try {
    runs = await readdir(root);
  } catch {
    return null;
  }
  const merges: MergeCheckRecord[] = [];
  for (const run of runs) {
    const file = path.join(root, run, EXPLAIN_FILE);
    let content: string;
    let writtenAt: Date;
    try {
      [content, writtenAt] = await Promise.all([readFile(file, 'utf8'), stat(file).then((info) => info.mtime)]);
    } catch {
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(content);
    } catch {
      onBad(file, 'not JSON');
      continue;
    }
    const record = recordOf(raw, writtenAt);
    if (record === null) onBad(file, 'not an explanation');
    else merges.push(record);
  }
  if (merges.length === 0) return null;
  merges.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.rev.localeCompare(b.rev)));
  return { merges: merges.slice(0, MERGE_CHECKS_SHOWN) };
}

/** `GET /v1/fleet/merge-checks` (the fleet module registers it). */
export function addMergeCheckRoutes(routes: Routes, app: AppServices): void {
  routes.add('getMergeChecks', { db: 'system', response: mergeChecksDataSchema }, async ({ ctx }) => {
    signedIn(ctx);
    const root = app.config.MERGE_CHECKS_ROOT;
    const recorded =
      root === undefined
        ? null
        : await readMergeChecks(root, (file, why) => {
            app.log.warn({ file, why }, 'merge checks: a record was left out');
          });
    if (recorded === null) throw new HttpError('not_found', NOT_RECORDED);
    return recorded;
  });
}
