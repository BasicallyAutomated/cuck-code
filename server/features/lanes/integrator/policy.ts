/**
 * The integrator's conflict policy (A2b.9): for a conflicted merge on the queue's snapshot, read each file's diff3
 * hunks (./conflicts.ts) and write the file back resolved when EVERY hunk in it is trivial. The merge commits only
 * when every file resolved; otherwise the real hunks (and a file without markers, as one hunk naming it) go back to
 * the lane's agent. Nothing here moves a branch: the snapshot is the queue's, and the gate still runs on the result.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ConflictAttempt, ConflictPolicy } from '../queue.ts';
import { judge, readConflicts, type ConflictHunk, type TrivialRule } from './conflicts.ts';

/** A file the policy cannot read as text hunks (binary, deleted on one side): a hunk that only names it. */
const whole = (file: string): ConflictHunk => ({ file, index: 1, line: 1, main: [], base: [], lane: [] });

export class TrivialConflictPolicy implements ConflictPolicy {
  /** The judgement for one hunk (a mutant swaps it; the real one is ./conflicts.ts' `judge`). */
  protected judge: typeof judge = judge;

  async attempt(dir: string, files: readonly string[]): Promise<ConflictAttempt> {
    const rules: TrivialRule[] = [];
    const real: ConflictHunk[] = [];
    const writes: { readonly file: string; readonly text: string }[] = [];
    for (const file of files) {
      const full = path.resolve(dir, file);
      if (!full.startsWith(path.resolve(dir) + path.sep)) {
        real.push(whole(file));
        continue;
      }
      let text: string;
      try {
        text = await readFile(full, 'utf8');
      } catch {
        real.push(whole(file));
        continue;
      }
      const read = readConflicts(file, text, (hunk) => this.judge(hunk));
      if (read.hunks.length === 0) real.push(whole(file));
      else if (read.resolved === null) real.push(...read.real);
      else {
        rules.push(...read.rules);
        writes.push({ file: full, text: read.resolved });
      }
    }
    if (real.length > 0) return { resolved: false, hunks: real };
    for (const write of writes) await writeFile(write.file, write.text);
    return { resolved: true, rules };
  }
}
