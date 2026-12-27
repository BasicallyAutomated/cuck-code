import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { REPO_ROOT } from './lib/paths.ts';

// scripts/ci-supply-chain.sh run for real against stub tools: pnpm, docker, curl, sha256sum, tar, nproc and uname
// are shell stubs, and PATH holds only them and the system directories, so no scanner on the host is used and
// nothing is downloaded. The docker stub records each call's arguments, one call per line.
const SCRIPT = path.join(REPO_ROOT, 'scripts', 'ci-supply-chain.sh');
const SEP = '\u001f';

const STUBS: Record<string, string> = {
  pnpm: 'exit 0',
  docker: `printf '%s\\037' "$@" >>"$DOCKER_LOG"; printf '\\n' >>"$DOCKER_LOG"`,
  // Writes an empty file wherever `-o` points (the cargo-deny tarball).
  curl: 'while [ $# -gt 0 ]; do if [ "$1" = -o ]; then : >"$2"; shift; fi; shift; done',
  sha256sum: 'cat >/dev/null; exit 0',
  // Leaves a cargo-deny binary in the `-C` directory, as the real extraction does.
  tar: 'while [ $# -gt 0 ]; do if [ "$1" = -C ]; then : >"$2/cargo-deny"; shift; fi; shift; done',
  nproc: 'echo "$STUB_NPROC"',
  uname: 'echo x86_64',
};

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function run(env: Record<string, string>): string[][] {
  const root = mkdtempSync(path.join(os.tmpdir(), 'supply-chain-'));
  dirs.push(root);
  const bin = path.join(root, 'bin');
  mkdirSync(bin);
  for (const [name, body] of Object.entries(STUBS)) {
    const file = path.join(bin, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
  }
  const log = path.join(root, 'docker.log');
  writeFileSync(log, '');
  const result = spawnSync('/bin/bash', [SCRIPT], {
    encoding: 'utf8',
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      HOME: root,
      APP_BUILDERS_CACHE: path.join(root, 'cache'),
      DOCKER_LOG: log,
      STUB_NPROC: '12',
      ...env,
    },
  });
  expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
  return readFileSync(log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split(SEP).filter(Boolean));
}

/** The value after `flag` in one docker call, or undefined when the flag is absent. */
function flag(call: string[], name: string): string | undefined {
  const at = call.indexOf(name);
  return at === -1 ? undefined : call[at + 1];
}

describe('ci-supply-chain.sh scanner containers', () => {
  it('starts both scanner containers (OSV-Scanner and cargo-deny) with the default ceiling', () => {
    const calls = run({});
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call[0]).toBe('run');
      expect(flag(call, '--cpus')).toBe('8');
      expect(flag(call, '--memory')).toBe('8g');
      expect(flag(call, '--memory-swap')).toBe('8g');
    }
  });

  it('caps the CPUs at the cores there are when fewer than 8', () => {
    for (const call of run({ STUB_NPROC: '4' })) expect(flag(call, '--cpus')).toBe('4');
  });

  it('takes SCAN_CPUS and SCAN_MEMORY', () => {
    for (const call of run({ SCAN_CPUS: '2', SCAN_MEMORY: '3g' })) {
      expect(flag(call, '--cpus')).toBe('2');
      expect(flag(call, '--memory')).toBe('3g');
      expect(flag(call, '--memory-swap')).toBe('3g');
    }
  });

  it('removes a ceiling set to 0', () => {
    const calls = run({ SCAN_CPUS: '0', SCAN_MEMORY: '0' });
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call).not.toContain('--cpus');
      expect(call).not.toContain('--memory');
      expect(call).not.toContain('--memory-swap');
    }
  });

  it('removes only the ceiling set to 0', () => {
    for (const call of run({ SCAN_CPUS: '0' })) {
      expect(call).not.toContain('--cpus');
      expect(flag(call, '--memory')).toBe('8g');
    }
  });
});

// Every container a script in scripts/ or docker/ starts carries a CPU and memory ceiling: Docker runs it outside the
// caller's cgroup, so a memory gate such as heavy cannot bound it. A `docker run` statement (its continuation lines
// included) names the three flags itself, or the script's ceiling array, which adds them unless set to 0.
const CEILING_ARRAYS = ['limit_flags', 'pw_limits', 'CONTAINER_LIMITS'];

function dockerRunStatements(source: string): string[] {
  const lines = source.split('\n');
  const statements: string[] = [];
  lines.forEach((line, at) => {
    const code = line.replace(/(^|\s)#.*$/, '');
    if (!/\bdocker run\b/.test(code)) return;
    let statement = code;
    for (let next = at; lines[next]?.trimEnd().endsWith('\\') && next + 1 < lines.length; next++)
      statement += `\n${lines[next + 1] ?? ''}`;
    statements.push(statement);
  });
  return statements;
}

// A walk of the tree, not `git ls-files`: check:generators runs the unit tests in a copy that is not a repository.
function shellScripts(): string[] {
  return ['scripts', 'docker']
    .flatMap((root) =>
      readdirSync(path.join(REPO_ROOT, root), { recursive: true, encoding: 'utf8' }).map((rel) => `${root}/${rel}`),
    )
    .filter((file) => file.endsWith('.sh') && !file.split('/').includes('node_modules'))
    .sort();
}

describe('docker run ceilings in scripts/ and docker/', () => {
  it('finds the docker run statements it guards (the scan is not vacuous)', () => {
    const files = shellScripts().filter(
      (file) => dockerRunStatements(readFileSync(path.join(REPO_ROOT, file), 'utf8')).length > 0,
    );
    expect(files).toEqual(
      expect.arrayContaining([
        'docker/playwright/run.sh',
        'docker/run.sh',
        'scripts/ci-supply-chain.sh',
        'scripts/t3.sh',
      ]),
    );
  });

  it('caps every one', () => {
    const uncapped: string[] = [];
    for (const file of shellScripts()) {
      for (const statement of dockerRunStatements(readFileSync(path.join(REPO_ROOT, file), 'utf8'))) {
        const literal = ['--cpus', '--memory', '--memory-swap'].every((name) => statement.includes(`${name} `));
        const array = CEILING_ARRAYS.some((name) => statement.includes(`"\${${name}[@]}"`));
        if (!literal && !array) uncapped.push(`${file}: ${statement.split('\n')[0]?.trim() ?? ''}`);
      }
    }
    expect(uncapped).toEqual([]);
  });
});
