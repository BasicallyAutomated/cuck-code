/**
 * The Windows Credential Manager adapter on real Windows (L.2 remains), with no dependency but Node: run it as
 * `node server/core/secrets/testing/verify-windows-credentials.ts` on a Windows machine (Node strips the types).
 *
 * What it proves without touching the signed-in person's credentials:
 *  1. every script the adapter runs (read, write, delete) parses in this machine's PowerShell (the parser only;
 *     nothing is executed);
 *  2. the `AppCred` type compiles under `Add-Type` (the prelude runs, no `Cred*` call is made);
 *  3. negative control: the same prelude with one C# error fails, so (2) is a real compile.
 *
 * The real round trip (write, read, the one-time move from "app", remove) runs only with `CC_WIN_CRED_REAL=1`, on a
 * Windows account that is a CI user's own, never a person's: it writes throwaway targets under a random service.
 * Exit 0 when every check holds; 1 otherwise; 2 off Windows.
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { credentialPrelude, credentialScript, powershellArgs, WindowsCredential } from '../windows-credentials.ts';

const run = (script: string): Promise<{ code: number; out: string }> =>
  new Promise((resolve) => {
    execFile(
      'powershell.exe',
      powershellArgs(script),
      { encoding: 'utf8', timeout: 120_000, windowsHide: true },
      (error, stdout, stderr) => {
        const raw = error === null ? 0 : (error as { code?: unknown }).code;
        resolve({ code: typeof raw === 'number' ? raw : 127, out: `${stdout}${stderr}`.trim() });
      },
    );
  });

/** A script that parses `text` with PowerShell's own parser and prints the number of errors (it runs nothing). */
const parseCheck = (text: string): string => {
  const quoted = text.replace(/'/g, "''");
  return [
    '$errs = $null; $tokens = $null',
    `[void][System.Management.Automation.Language.Parser]::ParseInput('${quoted}', [ref]$tokens, [ref]$errs)`,
    '[Console]::Out.Write($errs.Count); exit 0',
  ].join('\n');
};

const checks: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = ''): void => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail === '' ? '' : ` (${detail})`}`);
};

if (process.platform !== 'win32') {
  console.log('verify-windows-credentials: Windows only');
  process.exit(2);
}

const target = `cc-probe-${randomBytes(6).toString('hex')}:app-secret/0123456789abcdef`;
for (const op of ['read', 'write', 'delete'] as const) {
  const result = await run(parseCheck(credentialScript(op, target)));
  check(
    `the ${op} script parses`,
    result.code === 0 && result.out === '0',
    `exit ${String(result.code)}, errors ${result.out}`,
  );
}

const compiled = await run(`${credentialPrelude()}exit 0\n`);
check('the AppCred type compiles under Add-Type', compiled.code === 0, `exit ${String(compiled.code)}`);

const broken = await run(
  `${credentialPrelude().replace('public static void Delete', 'public static void Delete(')}exit 0\n`,
);
check('negative control: a C# error in the prelude fails', broken.code !== 0, `exit ${String(broken.code)}`);

if (process.env['CC_WIN_CRED_REAL'] === '1') {
  const service = `cc-probe-${randomBytes(6).toString('hex')}`;
  const entry = new WindowsCredential(`${service}:app-secret/0123456789abcdef`);
  const value = randomBytes(32).toString('base64url');
  try {
    check('a missing credential reads as none', (await entry.read()) === null);
    await entry.write(value);
    check('a written credential reads back', (await entry.read()) === value);
    await entry.remove();
    check('a removed credential reads as none', (await entry.read()) === null);
    await entry.remove();
    check('removing a missing credential is not an error', true);
  } catch (error) {
    check('the Credential Manager round trip', false, error instanceof Error ? error.message : 'error');
  } finally {
    await entry.remove().catch(() => undefined);
  }
} else {
  console.log("skip the real round trip (CC_WIN_CRED_REAL is not 1: this account is not a CI user's own)");
}

const failed = checks.filter((entry) => !entry.ok);
console.log(`verify-windows-credentials: ${String(checks.length - failed.length)}/${String(checks.length)} ok`);
process.exit(failed.length === 0 ? 0 : 1);
