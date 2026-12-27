/**
 * The two big moves' rules as one replaceable table (like ../seams.ts): the code calls `transferSeams.<rule>` and never
 * inlines it, so verify-app-link-transfers can weaken ONE rule (a mutant) and prove its check catches it. Production
 * never changes them; `resetTransferSeams()` puts the real ones back.
 */
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../../core/db/database.ts';
import type { BuildRunner, InstallRunner } from './build.ts';
import { runBuildCommand, runInstall } from './build.ts';

export interface TransferSeams {
  /** P.14: whether every fetched file's SHA-256 is checked against the manifest (always). */
  checkFileDigests(): boolean;
  /** P.14: how many times one broken or failed piece is asked for again before the file is given up. */
  pieceTries(): number;
  /** P.14: the pause between those tries, in ms. */
  pieceRetryDelayMs(): number;
  /** P.9: whether root-absolute asset paths in the built pages are made relative (always). */
  relativeAssetBase(): boolean;
  /** P.9: whether a failed build is reported to the hub (always; off, the hub only sees the request expire). */
  reportBuildFailure(): boolean;
  /** P.9, P.14: the database the outcomes are kept in (the app's own; a mutant gives one that a relaunch loses). */
  outcomeDb(db: Kysely<CoreTables>): Kysely<CoreTables>;
  /** P.9: whether the build zip is read whole into memory before it is sent (never: it streams; true is the mutant). */
  bufferWholeZip(): boolean;
  /** P.9: how the project is built (a test gives it a scripted build). */
  readonly build: BuildRunner;
  /** P.9: how a network build's dependency install runs (a test gives it a scripted one). */
  readonly install: InstallRunner;
  /**
   * P.9: whether the install's network is the person's choice for THIS publish (always: `requested` is their opt-in;
   * `() => true` is the proof's mutant, a publish that installs without having been asked to).
   */
  networkOptIn(requested: boolean): boolean;
  /** P.9, P.14: whether a project that arrives from a hub import sends the project set once it lands (always). */
  kickOnImport(): boolean;
  /** P.14: how long a staging import is waited for before the app gives up, in ms. */
  stagingWaitMs(): number;
}

function realSeams(): TransferSeams {
  return {
    checkFileDigests: () => true,
    pieceTries: () => 4,
    pieceRetryDelayMs: () => 250,
    relativeAssetBase: () => true,
    reportBuildFailure: () => true,
    outcomeDb: (db) => db,
    bufferWholeZip: () => false,
    // Called through, never captured: ./build.ts imports this file too, so whichever of the two loads first, the
    // runners are read when used (a captured binding read before build.ts ran is a TDZ error at boot).
    build: (...args) => runBuildCommand(...args),
    install: (...args) => runInstall(...args),
    networkOptIn: (requested) => requested,
    kickOnImport: () => true,
    stagingWaitMs: () => 10 * 60_000,
  };
}

export const transferSeams: TransferSeams = realSeams();

export function resetTransferSeams(): void {
  Object.assign(transferSeams, realSeams());
}
