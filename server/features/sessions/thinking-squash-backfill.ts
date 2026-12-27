/**
 * The one-time backfill of finished turns' reasoning deltas (./thinking-squash-batches.ts does the work), a
 * maintenance command run by hand beside the live app, never by it:
 *
 *   node server/features/sessions/thinking-squash-backfill.ts --db <app.db>            dry run: what it would remove
 *   node server/features/sessions/thinking-squash-backfill.ts --db <app.db> --apply    the squash
 *        [--batch 5000] [--pause-ms 50] [--after <run_key>] [--runs <n>] [--vacuum incremental|full]
 *
 * In the serve container the server tree is /app/engine/server (docker/serve/Dockerfile), the database /data/cuck.db.
 * A dry run opens the file READ-ONLY, so it cannot write. The report (JSON on stdout) ends with `lastRunKey`: a run
 * stopped part way resumes with `--after` it (or from the start: a squashed run is skipped).
 *
 * The space: SQLite keeps freed pages in the file and reuses them for new rows. `--vacuum incremental` returns them
 * when the database was made with `auto_vacuum = incremental`, a few thousand pages per step; `--vacuum full` rewrites
 * the file (VACUUM): it holds the write lock until it is done (minutes for gigabytes) and needs about twice the
 * database's size free, so stop the app first. Neither runs without `--apply`.
 */
import { statfsSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { backfill, mb, pagesOf } from './thinking-squash-batches.ts';

export type VacuumMode = 'none' | 'incremental' | 'full';

/** Gives the freed pages back to the disk (`mode`), or says why it cannot; `file`: the database, for its free space. */
export async function giveSpaceBack(
  db: DatabaseSync,
  file: string,
  mode: VacuumMode,
  pause: () => Promise<void>,
  log: (line: string) => void,
): Promise<void> {
  if (mode === 'incremental') {
    const auto = (db.prepare('pragma auto_vacuum').get() as { auto_vacuum: number }).auto_vacuum;
    if (auto !== 2) {
      log(
        `this database has auto_vacuum ${String(auto)} (not incremental): its ${String(pagesOf(db).free)} free pages ` +
          'stay in the file for SQLite to reuse; --vacuum full (app stopped) gives them back',
      );
      return;
    }
    while (pagesOf(db).free > 0) {
      db.exec('pragma incremental_vacuum(4000)');
      await pause();
    }
  } else if (mode === 'full') {
    const pageSize = (db.prepare('pragma page_size').get() as { page_size: number }).page_size;
    const used = pagesOf(db);
    const needed = 2 * (used.total - used.free) * pageSize;
    const disk = statfsSync(path.dirname(file));
    const free = disk.bavail * disk.bsize;
    if (free < needed)
      throw new Error(`VACUUM needs about ${mb(needed)} free beside the database; there is ${mb(free)}`);
    log('VACUUM: rewriting the whole file (the write lock is held until it is done)');
    db.exec('vacuum');
    db.exec('pragma wal_checkpoint(truncate)');
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      db: { type: 'string' },
      apply: { type: 'boolean', default: false },
      batch: { type: 'string', default: '5000' },
      'pause-ms': { type: 'string', default: '50' },
      after: { type: 'string' },
      runs: { type: 'string' },
      vacuum: { type: 'string', default: 'none' },
    },
  });
  const file = values.db;
  if (file === undefined || file === '') throw new Error('name the database: --db <file> (dry run unless --apply)');
  const vacuum = values.vacuum;
  if (vacuum !== 'none' && vacuum !== 'incremental' && vacuum !== 'full')
    throw new Error('--vacuum is incremental or full');
  if (vacuum !== 'none' && !values.apply) throw new Error('--vacuum gives space back, so it needs --apply');
  const batchRows = Number(values.batch);
  const pauseMs = Number(values['pause-ms']);
  if (!Number.isInteger(batchRows) || batchRows < 1) throw new Error('--batch is a whole number of rows');
  if (!Number.isFinite(pauseMs) || pauseMs < 0) throw new Error('--pause-ms is a number of ms');
  // A dry run cannot write: the file is opened read-only. The busy timeout is the app's writer's (5 s).
  const db = new DatabaseSync(file, { readOnly: !values.apply, timeout: 5_000 });
  const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, pauseMs));
  const log = (line: string): void => {
    process.stderr.write(`${line}\n`);
  };
  try {
    const report = await backfill(db, {
      apply: values.apply,
      batchRows,
      after: values.after ?? null,
      pause,
      log,
      ...(values.runs === undefined ? {} : { stopAfterRuns: Number(values.runs) }),
    });
    await giveSpaceBack(db, file, vacuum, pause, log);
    const vacuumed = vacuum === 'none' ? {} : { afterVacuum: pagesOf(db) };
    process.stdout.write(`${JSON.stringify({ ...report, ...vacuumed }, null, 2)}\n`);
    process.stderr.write(
      `${report.apply ? 'removed' : 'would remove'} ${String(report.rowsRemoved)} rows, about ${mb(report.rowBytesRemoved)} ` +
        `(${mb(report.eventBytesRemoved)} of event text), from ${String(report.runsSquashed)} of ${String(report.runsScanned)} runs\n`,
    );
  } finally {
    db.close();
  }
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    process.stderr.write(`thinking-squash-backfill: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
