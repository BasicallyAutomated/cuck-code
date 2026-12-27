/**
 * The hub source (P.14, the app's half; docs/architecture/legacy-import.md): files the linked hub staged for this app
 * (a Network Drive folder the person chose at the hub) fetched DOWN over the link into the import's work folder, from
 * where it is the ordinary import (the walk, the budget, the limit, the secret scan, ...).
 *
 *  - the manifest names each file (path, size, SHA-256) once the hub has staged it; a hub still staging is asked again
 *    until `stagingWaitMs`, one that failed or already delivered is `source_unavailable`;
 *  - each file arrives in pieces of at most 8 MiB, resumable by index; a piece that fails or comes back the wrong
 *    length is asked for again (`pieceTries`), a refusal that cannot change (the hub says the owner may no longer read
 *    it) ends the import at once, and every finished file is checked against its SHA-256: a wrong checksum refuses the
 *    import and the file is not kept;
 *  - paths are checked like a folder upload's (relative, inside the folder, each once) and the budget (files, bytes)
 *    is checked against the manifest before the first piece.
 *
 * Accounts phase 4b: the files are fetched from the hub that staged them, through ITS link (the source's `linkId`; a
 * source made before 4b names none: the primary link's, as then). A link that is gone fetches from no other hub.
 */
import { createHash } from 'node:crypto';
import { mkdir, open, rm } from 'node:fs/promises';
import path from 'node:path';
import { AppLinkError, type AppLinkImportManifest } from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppServices } from '../../core/module.ts';
import { moveClientOf } from '../app-link/transfers/client.ts';
import { transferSeams } from '../app-link/transfers/seams.ts';
import { safeRelative } from './paths.ts';
import { ImportRefusal } from './refusal.ts';

const delay = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });

/** A hub answer that retrying cannot change. */
const final = (error: AppLinkError): boolean =>
  error.status >= 400 && error.status < 500 && error.status !== 429 && error.status !== 408 && error.status !== 409;

async function readyManifest(
  moves: NonNullable<Awaited<ReturnType<typeof moveClientOf>>>,
  importId: string,
  signal: AbortSignal,
): Promise<AppLinkImportManifest> {
  const deadline = Date.now() + transferSeams.stagingWaitMs();
  for (;;) {
    signal.throwIfAborted();
    const manifest = await moves.manifest(importId).catch((error: unknown) => {
      if (error instanceof AppLinkError && final(error))
        throw new ImportRefusal('source_unavailable', `The hub would not give this import (${error.code}).`);
      throw error;
    });
    if (manifest.state === 'ready') return manifest;
    if (manifest.state === 'failed' || manifest.state === 'delivered') {
      throw new ImportRefusal(
        'source_unavailable',
        manifest.state === 'failed'
          ? `The hub could not stage the files: ${manifest.reason ?? 'unknown'}.`
          : 'The hub already delivered this import.',
      );
    }
    if (Date.now() > deadline)
      throw new ImportRefusal('source_unavailable', 'The hub is still staging the files; try again later.');
    await delay(500, signal);
  }
}

/** Fetches the hub's staged import into `dest` (a fresh folder), within the budget. */
export async function pullHubFiles(
  services: AppServices,
  source: { readonly importId: string; readonly linkId?: string },
  dest: string,
  budget: { readonly maxFiles: number; readonly maxBytes: number },
  signal: AbortSignal,
): Promise<{ readonly skipped: number; readonly files: number }> {
  const { importId } = source;
  const moves = await moveClientOf(services, source.linkId);
  if (moves === null) throw new ImportRefusal('source_unavailable', 'This app is not linked to a hub.');
  const manifest = await readyManifest(moves, importId, signal);
  if (manifest.files.length > budget.maxFiles || manifest.files.reduce((n, f) => n + f.size, 0) > budget.maxBytes) {
    throw new ImportRefusal('over_budget', "The hub folder is over this import's budget.");
  }
  const seen = new Set<string>();
  const targets = manifest.files.map((file) => {
    const relative = safeRelative(file.path);
    if (relative === null)
      throw new ImportRefusal(
        'unsafe_archive',
        `The file "${file.path.slice(0, 200)}" would land outside the project folder.`,
      );
    if (seen.has(relative.toLowerCase()))
      throw new ImportRefusal('unsafe_archive', `The folder names "${relative}" twice.`);
    seen.add(relative.toLowerCase());
    if (file.sha256 === null)
      throw new ImportRefusal('source_unavailable', `The hub gave no checksum for "${relative}".`);
    return { file, relative, sha256: file.sha256 };
  });
  await mkdir(dest, { recursive: true, mode: 0o700 });
  for (const { file, relative, sha256 } of targets) {
    signal.throwIfAborted();
    const target = path.join(dest, relative);
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    const handle = await open(target, 'w', 0o600);
    const hash = createHash('sha256');
    try {
      for (let piece = 0; piece < file.pieces; piece += 1) {
        const expected = Math.max(0, Math.min(manifest.pieceBytes, file.size - piece * manifest.pieceBytes));
        let bytes: Uint8Array | null = null;
        for (let attempt = 1; bytes === null; attempt += 1) {
          try {
            const got = await moves.piece(importId, file.index, piece);
            if (got.byteLength !== expected)
              throw new Error(`piece ${String(piece)} is ${String(got.byteLength)} bytes, not ${String(expected)}`);
            bytes = got;
          } catch (error) {
            if (error instanceof AppLinkError && final(error)) {
              throw new ImportRefusal(
                error.code === 'no-longer-readable' ? 'source_refused' : 'source_unavailable',
                error.code === 'no-longer-readable'
                  ? 'The hub says you may no longer read that file.'
                  : `The hub refused a piece (${error.code}).`,
              );
            }
            if (attempt >= transferSeams.pieceTries()) {
              throw new ImportRefusal(
                'source_unavailable',
                `A piece of "${relative}" could not be fetched after ${String(attempt)} tries.`,
              );
            }
            await delay(transferSeams.pieceRetryDelayMs(), signal);
          }
        }
        await handle.write(bytes, 0, bytes.byteLength, piece * manifest.pieceBytes);
        hash.update(bytes);
      }
    } finally {
      await handle.close();
    }
    const digest = hash.digest();
    const matches = sha256 === digest.toString('base64url') || sha256.toLowerCase() === digest.toString('hex');
    if (transferSeams.checkFileDigests() && !matches) {
      await rm(target, { force: true });
      throw new ImportRefusal(
        'source_unavailable',
        `"${relative}" arrived different from what the hub staged (checksum).`,
      );
    }
  }
  return { skipped: 0, files: targets.length };
}
