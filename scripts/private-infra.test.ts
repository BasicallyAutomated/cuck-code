import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { REPO_ROOT } from './lib/paths.ts';
import {
  checkPrivateInfra,
  formatFindings,
  isNeverShip,
  listFiles,
  NEVER_SHIP,
  ownerRules,
  parseTerms,
  readTerms,
  scanText,
  SNAPSHOT_REPLACEMENTS,
  TERMS_FILE,
  type InfraKind,
} from './private-infra.ts';
import { RIG_DEFAULTS, rigs, shellAssignments } from './private-infra-rigs.ts';

// Planted values are assembled at run time, so this file never holds what the check looks for.
const plant = {
  lanIp: ['192', '168', '7', '20'].join('.'),
  home: ['', 'home', 'jdoe', 'work', 'app'].join('/'),
  tailnet: ['build', 'tail1234', 'ts', 'net'].join('.'),
  email: ['ops', 'realcompany.io'].join('@'),
  sshKey: ['ssh-ed25519', `AAAAC3NzaC1lZDI1NTE5AAAAI${'x'.repeat(40)}`].join(' '),
  // The owner's kind of terms, made up here: a machine name, a host, a NAS path.
  machine: 'bramble01',
  host: 'gate.my-home.casa',
  nas: '/mnt/bignas/projects',
};
const fakeTerms = JSON.stringify({
  terms: [
    { term: plant.machine, kind: 'machine' },
    { term: plant.host, kind: 'hostname', word: false },
    { term: '/mnt/bignas', kind: 'path', word: false },
  ],
  rigs: { RIG_SCRATCH: 'bramble-scratch' },
});

const dirs: string[] = [];
const fixture = (files: Record<string, string>): string => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'private-infra-'));
  dirs.push(root);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return root;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const CLEAN = {
  'README.md': '# An app\n\nRun it at http://localhost:1420 or on 127.0.0.1. Mail ada@example.com.\n',
  'src/a.ts': "export const host = 'app.example.com'; // runs on any Linux build host\n",
  'docs/x.md': 'Docker reaches 10.0.0.0/8 and the image `cc-sandbox-node:24`; see icons/128x128@2x.png.\n',
  'src/c.test.ts': "judge('/home/p/work/out.txt'); judge('/home/someone/.ssh');\n",
};

const kindsIn = (root: string, terms?: string): InfraKind[] =>
  checkPrivateInfra(root, terms === undefined ? {} : { termsFile: terms })
    .findings.map((finding) => finding.kind)
    .sort();

describe('check:private-infra', () => {
  it('passes the real tree (NEVER_SHIP left out), with the owner terms when they are there', () => {
    const result = checkPrivateInfra(REPO_ROOT);
    expect(formatFindings(result.findings)).toEqual([]);
    expect(result.scanned).toBeGreaterThan(1000);
    if (existsSync(path.join(REPO_ROOT, TERMS_FILE))) expect(result.ownerTerms).toBeGreaterThan(0);
  }, 60_000);

  it('passes a clean fixture', () => {
    expect(kindsIn(fixture(CLEAN))).toEqual([]);
  });

  it.each([
    ['a LAN address', `ssh admin@${plant.lanIp}`, 'lan-ip'],
    ['a home path', `cd ${plant.home}`, 'home-path'],
    ['a tailnet host', `https://${plant.tailnet}/`, 'tailnet-host'],
    ['an email address', `write to ${plant.email}`, 'email'],
    ['an SSH public key', plant.sshKey, 'ssh-public-key'],
  ] as const)('a planted %s fails the generic rules (mutant)', (_name, text, kind) => {
    expect(kindsIn(fixture({ ...CLEAN, 'docs/notes.md': `${text}\n` }))).toEqual([kind]);
  });

  it.each([
    ['machine name', `measured on ${plant.machine}`, 'machine'],
    ['hostname', `served at https://${plant.host}/`, 'hostname'],
    ['NAS path', `uploads live in ${plant.nas}`, 'path'],
  ] as const)("a planted owner %s fails through the owner's terms file (mutant)", (_name, text, kind) => {
    const root = fixture({ ...CLEAN, [TERMS_FILE]: fakeTerms, 'src/b.ts': `// ${text}\n` });
    expect(kindsIn(root)).toEqual([kind]);
    // A public checkout has no terms file: the generic rules alone do not know the owner's names.
    rmSync(path.join(root, TERMS_FILE));
    expect(kindsIn(root)).toEqual([]);
  });

  it('finds every one of the real owner terms when planted (the terms file is complete and well-formed)', () => {
    const terms = readTerms(REPO_ROOT).terms;
    for (const term of terms) {
      const found = scanText('x.md', `see ${term.term} here`, ownerRules([term]));
      expect(
        found.map((finding) => finding.kind),
        term.kind,
      ).toEqual([term.kind]);
    }
  });

  it('keeps whole words: a term inside a longer word is not a finding', () => {
    const rules = ownerRules([{ term: 'box', kind: 'machine' }]);
    expect(scanText('a', 'Boxer boxes sandbox box1', rules)).toEqual([]);
    expect(scanText('a', 'on box, then box-1 and BOX', rules)).toHaveLength(1);
    expect(scanText('a', 'id: note-box-cpu', rules)).toHaveLength(1);
  });

  it('reads a path name too (a file named after a machine ships its name)', () => {
    const root = fixture({ ...CLEAN, [TERMS_FILE]: fakeTerms, [`docs/${plant.machine}.md`]: 'clean\n' });
    expect(checkPrivateInfra(root).findings).toEqual([
      { file: `docs/${plant.machine}.md`, line: 0, kind: 'machine', rule: 'owner-term-1' },
    ]);
  });

  it('skips only NEVER_SHIP files, and third-party notices and tests only for email', () => {
    const root = fixture({
      ...CLEAN,
      [TERMS_FILE]: fakeTerms,
      'LEDGER.md': `ran on ${plant.machine} at ${plant.lanIp}\n`,
      'docs/design/DESIGN.md': `${plant.nas}\n`,
      'scripts/flaky-quarantine.json': `{"entries":[{"evidence":"${plant.machine}"}]}\n`,
      'licenses/THIRD-PARTY-NOTICES.txt': `Copyright Someone <${plant.email}>\n`,
      'tests/a.test.ts': `expect(valid('${plant.email}'))\n`,
    });
    expect(kindsIn(root)).toEqual([]);
    writeFileSync(path.join(root, 'tests/a.test.ts'), `ran on ${plant.machine}\n`);
    expect(kindsIn(root)).toEqual(['machine']);
  });

  it('reports file, line and kind, never the matched text', () => {
    const root = fixture({ ...CLEAN, [TERMS_FILE]: fakeTerms, 'docs/n.md': `x\n${plant.machine} ${plant.lanIp}\n` });
    const lines = formatFindings(checkPrivateInfra(root).findings);
    expect(lines).toEqual(['  docs/n.md:2  lan-ip', '  docs/n.md:2  machine']);
    expect(lines.join('\n')).not.toContain(plant.machine);
    expect(lines.join('\n')).not.toContain(plant.lanIp);
  });

  it('the CLI exits 1 on a finding and 0 on a clean tree', () => {
    const cli = path.join(REPO_ROOT, 'scripts/private-infra.ts');
    const bad = fixture({ ...CLEAN, 'docs/n.md': `${plant.lanIp}\n` });
    const failed = spawnSync(process.execPath, [cli, '--root', bad], { encoding: 'utf8' });
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain('docs/n.md:1  lan-ip');
    expect(failed.stderr).not.toContain(plant.lanIp);
    const good = spawnSync(process.execPath, [cli, '--root', fixture(CLEAN)], { encoding: 'utf8' });
    expect(good.status, good.stderr).toBe(0);
  });

  it('refuses a malformed terms file', () => {
    expect(() => parseTerms('[]', 't')).toThrow(/object/);
    expect(() => parseTerms('{"terms":[{"term":"x","kind":"machine"}]}', 't')).toThrow(/2 or more/);
    expect(() => parseTerms('{"terms":[{"term":"xy","kind":"planet"}]}', 't')).toThrow(/kind/);
    expect(() => parseTerms('{"terms":[],"rigs":{"lower":"x"}}', 't')).toThrow(/UPPER_SNAKE/);
  });
});

describe('a tree with no .git (a check-generators copy)', () => {
  it('skips what the root .gitignore ignores: build output, caches, node_modules', () => {
    const root = fixture({
      ...CLEAN,
      '.gitignore':
        'node_modules/\ndist/\n*.tsbuildinfo\n.vscode/*\n!.vscode/extensions.json\ntests/**/__screenshots__/\n',
      'dist/web/licenses.txt': `Copyright ${plant.email}\n`,
      'node_modules/.vitest-cache/x': `${plant.lanIp}\n`,
      'packages/a/node_modules/b/c.js': `${plant.lanIp}\n`,
      'a.tsbuildinfo': `${plant.lanIp}\n`,
      '.vscode/settings.json': `${plant.lanIp}\n`,
      '.vscode/extensions.json': '{}\n',
      'tests/e2e/__screenshots__/x.txt': `${plant.lanIp}\n`,
    });
    expect(existsSync(path.join(root, '.git'))).toBe(false);
    const files = listFiles(root);
    expect(files).toContain('.vscode/extensions.json');
    expect(
      files.filter((file) =>
        /^(dist|node_modules)\/|node_modules|tsbuildinfo|settings\.json|__screenshots__/.test(file),
      ),
    ).toEqual([]);
    expect(kindsIn(root)).toEqual([]);
    // Negative control: the same file outside an ignored folder is a finding.
    writeFileSync(path.join(root, 'src/leak.ts'), `// ${plant.lanIp}\n`);
    expect(kindsIn(root)).toEqual(['lan-ip']);
  });
});

describe('NEVER_SHIP and docs/release.md', () => {
  it('matches folders by prefix and files exactly', () => {
    expect(isNeverShip('LEDGER.md')).toBe(true);
    expect(isNeverShip('docs/design/DESIGN.md')).toBe(true);
    expect(isNeverShip('docs/designs.md')).toBe(false);
    expect(isNeverShip('LEDGER.md.bak')).toBe(false);
  });

  it('docs/release.md lists exactly NEVER_SHIP and the replacements', () => {
    const doc = readFileSync(path.join(REPO_ROOT, 'docs/release.md'), 'utf8');
    const block = /<!-- never-ship:start -->([\s\S]*?)<!-- never-ship:end -->/.exec(doc)?.[1] ?? '';
    const listed = [...block.matchAll(/^- `([^`]+)`/gm)].map((match) => match[1]);
    expect(listed).toEqual([...NEVER_SHIP]);
    const replaced = [...block.matchAll(/^- `([^`]+)`.*replaced/gm)].map((match) => match[1]);
    expect(replaced).toEqual(Object.keys(SNAPSHOT_REPLACEMENTS));
  });

  it('the quarantine replacement keeps the rules and drops every entry', () => {
    const original = readFileSync(path.join(REPO_ROOT, 'scripts/flaky-quarantine.json'), 'utf8');
    const replace = SNAPSHOT_REPLACEMENTS['scripts/flaky-quarantine.json'];
    const out = JSON.parse(replace?.(original) ?? '{}') as { $comment?: string; entries?: unknown[] };
    expect(out.entries).toEqual([]);
    expect(out.$comment).toBe((JSON.parse(original) as { $comment: string }).$comment);
  });
});

describe('rig roles (scripts/private-infra-rigs.ts)', () => {
  it('takes the environment first, then the owner file, then the neutral default', () => {
    const root = fixture({ [TERMS_FILE]: fakeTerms });
    expect(rigs(root, {}).RIG_SCRATCH).toBe('bramble-scratch');
    expect(rigs(root, { RIG_SCRATCH: 'from-env' }).RIG_SCRATCH).toBe('from-env');
    expect(rigs(root, {}).RIG_HYPERVISOR).toBe(RIG_DEFAULTS.RIG_HYPERVISOR);
    expect(rigs(fixture({}), {}).RIG_SCRATCH).toBe(RIG_DEFAULTS.RIG_SCRATCH);
  });

  it('the neutral defaults name nobody (they pass the scan with the real owner terms)', () => {
    const text = Object.values(RIG_DEFAULTS).join('\n');
    expect(scanText('x', text, ownerRules(readTerms(REPO_ROOT).terms))).toEqual([]);
  });

  it('prints shell assignments a shell evaluates back to the same values', () => {
    const values = { ...rigs(fixture({}), {}), RIG_LEAD_DIR: "/tmp/it's here" };
    const out = spawnSync('bash', ['-c', `${shellAssignments(values)}\nprintf '%s' "$RIG_LEAD_DIR"`], {
      encoding: 'utf8',
    });
    expect(out.stdout).toBe("/tmp/it's here");
  });
});
