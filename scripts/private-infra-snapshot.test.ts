import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { REPO_ROOT } from './lib/paths.ts';
import { NEVER_SHIP, TERMS_FILE } from './private-infra.ts';
import { buildSnapshot, withoutDeadLinks } from './private-infra-snapshot.ts';

// Planted values are assembled at run time, so this file never holds what the scans look for.
const machine = 'bramble01';
const lanIp = ['192', '168', '7', '20'].join('.');
const pemHeader = `${'-'.repeat(5)}BEGIN OPENSSH PRIVATE KEY${'-'.repeat(5)}`;

const dirs: string[] = [];
const temp = (prefix: string): string => {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' });

/** A small repository holding every NEVER_SHIP kind of file (each naming the owner's machine) and clean files. */
function privateRepo(extra: Record<string, string> = {}): string {
  const root = temp('snapshot-src-');
  const files: Record<string, string> = {
    'README.md': '# An app\n',
    'src/a.ts': 'export const a = 1;\n',
    'LEDGER.md': `- done on ${machine} (${lanIp})\n`,
    'docs/design/DESIGN.md': `The owner's deployment runs on ${machine}.\n`,
    'docs/w0/measure.md': `measured on ${machine}\n`,
    [TERMS_FILE]: JSON.stringify({ terms: [{ term: machine, kind: 'machine' }] }),
    'scripts/flaky-quarantine.json': JSON.stringify({
      $comment: 'The rules.',
      entries: [{ id: 'x', evidence: [{ failed: `rq run on ${machine}` }] }],
    }),
    ...extra,
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'fixture');
  return root;
}

describe('the public snapshot', () => {
  it('leaves out every NEVER_SHIP file, writes the replacement, and copies the private files', () => {
    const root = privateRepo();
    const out = path.join(temp('snapshot-out-'), 'public');
    const privateOut = path.join(temp('snapshot-private-'), 'private');
    const result = buildSnapshot({ root, out, privateOut });
    expect(result.leftOut).toEqual([
      'LEDGER.md',
      'docs/design/DESIGN.md',
      'docs/w0/measure.md',
      'scripts/flaky-quarantine.json',
      TERMS_FILE,
    ]);
    for (const file of result.leftOut.filter((f) => f !== 'scripts/flaky-quarantine.json'))
      expect(existsSync(path.join(out, file)), file).toBe(false);
    expect(existsSync(path.join(out, 'docs/design'))).toBe(false);
    expect(JSON.parse(readFileSync(path.join(out, 'scripts/flaky-quarantine.json'), 'utf8'))).toEqual({
      $comment: 'The rules.',
      entries: [],
    });
    expect(result.shipped).toEqual(['README.md', 'scripts/flaky-quarantine.json', 'src/a.ts']);
    expect(result.infra).toEqual([]);
    expect(result.secrets).toEqual([]);
    expect(result.leaked).toEqual([]);
    for (const file of result.leftOut) expect(existsSync(path.join(privateOut, file)), file).toBe(true);
    expect(existsSync(path.join(privateOut, 'README.md'))).toBe(false);
  });

  it('a planted private file outside the list fails the scan (mutant)', () => {
    const root = privateRepo({ 'docs/notes.md': `The runner lives on ${machine}.\n` });
    const result = buildSnapshot({ root, out: path.join(temp('snapshot-out-'), 'public') });
    expect(result.infra).toEqual([{ file: 'docs/notes.md', line: 1, kind: 'machine', rule: 'owner-term-1' }]);
  });

  it('a planted secret fails the scan (mutant)', () => {
    const root = privateRepo({ 'src/key.ts': `const key = '${pemHeader}';\n` });
    const result = buildSnapshot({ root, out: path.join(temp('snapshot-out-'), 'public') });
    expect(result.secrets.map((finding) => [finding.file, finding.rule])).toEqual([['src/key.ts', 'private-key']]);
  });

  it('takes out who decided a thing and the ids of private chats, and stops at an id left in code', () => {
    // In parts, so this file holds neither mark itself.
    const decided = ['owner', '2026-12-11, 22:45'].join(' ');
    const chat = ['session', '28c03541'].join(' ');
    const root = privateRepo({
      'src/b.ts': `// Kept (${decided}): ${chat} waited.\nexport const title = 'One way in (${decided})';\n`,
      'src/c.ts': `export const said = '${chat}';\n`,
    });
    const out = path.join(temp('snapshot-out-'), 'public');
    const result = buildSnapshot({ root, out });
    expect(readFileSync(path.join(out, 'src/b.ts'), 'utf8')).toBe(
      "// Kept (2026-12-11): one session waited.\nexport const title = 'One way in (2026-12-11)';\n",
    );
    expect(result.records).toEqual(['src/c.ts:1']);
  });

  it('a replacement that still names the machine fails the scan (the replaced content is scanned too)', () => {
    const root = privateRepo({
      'scripts/flaky-quarantine.json': JSON.stringify({ $comment: `rules from ${machine}`, entries: [] }),
    });
    const result = buildSnapshot({ root, out: path.join(temp('snapshot-out-'), 'public') });
    expect(result.infra.map((finding) => finding.file)).toEqual(['scripts/flaky-quarantine.json']);
  });

  it('a link to a page that does not ship becomes its words; every other link stays', () => {
    const leftOut = (target: string): boolean => target === 'docs/design/PLAN.md';
    const text =
      'See [the plan](../design/PLAN.md#why), [the map](map.md), [the site](https://example.com/design/PLAN.md).';
    expect(withoutDeadLinks('docs/architecture/a.md', text, leftOut)).toBe(
      'See the plan, [the map](map.md), [the site](https://example.com/design/PLAN.md).',
    );
  });

  it('ships only committed work, and refuses an existing output folder', () => {
    const root = privateRepo();
    writeFileSync(path.join(root, 'src/wip.ts'), 'uncommitted\n');
    const out = path.join(temp('snapshot-out-'), 'public');
    expect(buildSnapshot({ root, out }).shipped).not.toContain('src/wip.ts');
    expect(() => buildSnapshot({ root, out })).toThrow(/exists/);
  });

  // A snapshot is cut from a commit: a tree with no history (a check-generators copy) has none to cut.
  it.skipIf(!existsSync(path.join(REPO_ROOT, '.git')))(
    "the real repository's HEAD: a dry run leaves out every listed path and finds nothing",
    () => {
      const cli = path.join(REPO_ROOT, 'scripts/private-infra-snapshot.ts');
      const run = spawnSync(process.execPath, [cli], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
      expect(run.stderr).toBe('');
      expect(run.status).toBe(0);
      expect(run.stdout).toContain(`left out (${NEVER_SHIP.join(', ')})`);
      expect(run.stdout).toContain('dry run, folder removed');
    },
    120_000,
  );
});
