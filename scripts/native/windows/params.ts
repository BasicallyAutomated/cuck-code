/**
 * params.json for the Windows verification harness (scripts/native/windows/*.ps1): every brand-derived name the
 * PowerShell side needs, so no script there holds an app name, identifier or label literal.
 *
 *   node scripts/native/windows/params.ts <session>      → JSON on stdout (remote.sh writes it to params.json)
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { en } from '../../../src/copy/en/index.ts';
import { e2eIdentity } from '../../../tests/native/e2e-identity.ts';
import { brandNames } from '../../lib/brand-names.ts';
import { loadBrand } from '../../lib/load-brand.ts';

export interface HarnessParams {
  readonly appName: string;
  readonly identifier: string;
  readonly e2eIdentifier: string;
  /** The Windows binary (`<mainBinaryName>.exe`), installed and E2E alike. */
  readonly binary: string;
  /** NSIS writes `HKCU\Software\<publisher>\<productName>`. */
  readonly publisher: string;
  /** Scheduled tasks of this session start with it (cleanup removes exactly those). */
  readonly taskPrefix: string;
  /** Accessible names the smoke's Tab walk expects (the copy catalog's). */
  readonly composerLabel: string;
  readonly attachLabel: string;
  readonly modelLabel: string;
}

export async function harnessParams(session: string): Promise<HarnessParams> {
  const names = brandNames((await loadBrand()).brand);
  const conf = JSON.parse(
    readFileSync(path.resolve(import.meta.dirname, '../../../src-tauri/tauri.conf.json'), 'utf8'),
  ) as { bundle: { publisher: string } };
  return {
    appName: names.appName,
    identifier: names.identifier,
    e2eIdentifier: e2eIdentity(names.identifier, names.appName).identifier,
    binary: names.artifacts.binaryWindows,
    publisher: conf.bundle.publisher,
    taskPrefix: `${session}-`,
    composerLabel: en.chat.composer.label,
    attachLabel: en.chat.composer.attach,
    modelLabel: en.chat.composer.model,
  };
}

if (import.meta.main) {
  const session = process.argv[2];
  if (session === undefined || session === '') throw new Error('usage: params.ts <session>');
  process.stdout.write(`${JSON.stringify(await harnessParams(session), null, 2)}\n`);
}
