/**
 * The serve image (docker/serve/Dockerfile) runs the engine, and the engine shells out: New project is `git init`
 * (the shakeout's "Internal error", `spawn git ENOENT`), checkpoints and lanes are git, SSH targets are ssh/scp, a
 * terminal's TTY is script(1). The runtime stage must install them before it drops root, and check them at build time.
 * And Claude Code (a project with a Claude account runs its sessions on it): pinned by version and integrity, taken
 * from Anthropic's own package with no install script, on PATH, and run by the server's user at build time.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const DOCKERFILE = readFileSync(path.join(ROOT, 'docker/serve/Dockerfile'), 'utf8');

/** The runtime stage's instructions, continuation lines joined, before its `USER`. */
function runtimeBeforeUser(dockerfile: string): string {
  const stage = dockerfile.split(/^FROM /m).find((part) => / AS runtime\b/.test(part.split('\n')[0] ?? ''));
  if (stage === undefined) throw new Error('no runtime stage');
  const joined = stage.replace(/\\\n/g, ' ');
  const user = joined.search(/^USER /m);
  return user < 0 ? joined : joined.slice(0, user);
}

const installed = (stage: string): readonly string[] =>
  [...stage.matchAll(/apt-get install ([^&]+)/g)].flatMap((match) =>
    (match[1] ?? '').split(/\s+/).filter((word) => word !== '' && !word.startsWith('-')),
  );

describe('the serve image carries the tools the engine runs', () => {
  it('installs git, openssh-client and ca-certificates as root, and checks git, ssh and script at build time', () => {
    const stage = runtimeBeforeUser(DOCKERFILE);
    expect(installed(stage)).toEqual(expect.arrayContaining(['git', 'openssh-client', 'ca-certificates']));
    expect(stage).toMatch(/git --version/);
    expect(stage).toMatch(/ssh -V/);
    expect(stage).toMatch(/command -v script/);
  });

  it('puts the git shim (docker/serve/git-shim.sh) ahead of /usr/bin/git, and checks it is the git on PATH', () => {
    const stage = runtimeBeforeUser(DOCKERFILE);
    expect(stage).toMatch(/COPY docker\/serve\/git-shim\.sh \/usr\/local\/bin\/git\n/);
    expect(stage).toMatch(/"\$\(command -v git\)" = \/usr\/local\/bin\/git/);
  });

  it('the check sees a runtime stage without them (the negative control)', () => {
    const stripped = DOCKERFILE.replace(/RUN apt-get update[^]*?command -v script[^\n]*\n/, '');
    expect(installed(runtimeBeforeUser(stripped))).not.toContain('git');
    const noShim = DOCKERFILE.replace(/COPY docker\/serve\/git-shim\.sh [^\n]*\n/, '');
    expect(runtimeBeforeUser(noShim)).not.toMatch(/git-shim\.sh \/usr\/local\/bin\/git/);
  });
});

/** The `claude` stage's instructions, continuation lines joined. */
function claudeStage(dockerfile: string): string {
  const stage = dockerfile.split(/^FROM /m).find((part) => / AS claude\b/.test(part.split('\n')[0] ?? ''));
  return stage === undefined ? '' : stage.replace(/\\\n/g, ' ');
}

/** When a version was published, from the registry's record (kept here: the image's build checks the integrity). */
const PUBLISHED: Readonly<Record<string, string>> = { '2.1.339': '2026-12-07T19:45:34.669Z' };

describe('the serve image carries the official Claude Code, pinned', () => {
  it('takes the platform package at a pinned version and sha512 integrity, checked before unpacking, no scripts', () => {
    const stage = claudeStage(DOCKERFILE);
    const version = /ARG CLAUDE_CODE_VERSION=(\d+\.\d+\.\d+)\n/.exec(stage)?.[1];
    expect(version).toBeDefined();
    expect(stage).toMatch(/ARG CLAUDE_CODE_INTEGRITY=sha512-[A-Za-z0-9+/]{86}==\n/);
    expect(stage).toMatch(/npm pack --silent "@anthropic-ai\/claude-code-linux-x64@\$\{CLAUDE_CODE_VERSION\}"/);
    // The integrity is compared before tar runs, and nothing runs an install script.
    expect(stage.indexOf('CLAUDE_CODE_INTEGRITY" ]')).toBeGreaterThan(0);
    expect(stage.indexOf('CLAUDE_CODE_INTEGRITY" ]')).toBeLessThan(stage.indexOf('tar -xzf'));
    expect(stage).not.toMatch(/npm (install|i) /);
    // At least two weeks old when it was pinned (2026-12-22 UTC: 2.1.339, for Fable 5.2; 2026-12-21).
    const published = PUBLISHED[version ?? ''];
    expect(published).toBeDefined();
    expect(Date.parse('2026-12-22T00:00:00Z') - Date.parse(published ?? '')).toBeGreaterThan(14 * 24 * 3600 * 1000);
  });

  it('puts it on PATH as root and runs `claude --version` as the server’s user', () => {
    const stage = runtimeBeforeUser(DOCKERFILE);
    expect(stage).toMatch(/COPY --from=claude \/opt\/claude-code\/ \/opt\/claude-code\//);
    expect(stage).toMatch(/ln -s \/opt\/claude-code\/claude \/usr\/local\/bin\/claude/);
    const afterUser = DOCKERFILE.slice(DOCKERFILE.indexOf('USER 10001:10001'));
    expect(afterUser).toMatch(/^RUN [^\n]*claude --version/m);
  });

  it('the check sees an image without it, or an unpinned one (the negative control)', () => {
    const noStage = DOCKERFILE.replace(/FROM [^\n]* AS claude\n[^]*?(?=\n# ---- runtime)/, '');
    expect(claudeStage(noStage)).toBe('');
    const unpinned = DOCKERFILE.replace(/ARG CLAUDE_CODE_INTEGRITY=[^\n]*\n/, '');
    expect(claudeStage(unpinned)).not.toMatch(/ARG CLAUDE_CODE_INTEGRITY=sha512-/);
  });
});

/** The `codex` stage's instructions, continuation lines joined. */
function codexStage(dockerfile: string): string {
  const stage = dockerfile.split(/^FROM /m).find((part) => / AS codex\b/.test(part.split('\n')[0] ?? ''));
  return stage === undefined ? '' : stage.replace(/\\\n/g, ' ');
}

/** When a Codex build was published (`npm view @openai/codex time`), kept here: the build checks the integrity. */
const CODEX_PUBLISHED: Readonly<Record<string, string>> = { '0.169.0': '2026-11-13T08:47:01.305Z' };

describe('the serve image carries the official Codex, pinned', () => {
  it('takes the linux-x64 build at a pinned version and sha512 integrity, checked before unpacking, no scripts', () => {
    const stage = codexStage(DOCKERFILE);
    const version = /ARG CODEX_VERSION=(\d+\.\d+\.\d+)\n/.exec(stage)?.[1];
    expect(version).toBeDefined();
    expect(stage).toMatch(/ARG CODEX_INTEGRITY=sha512-[A-Za-z0-9+/]{86}==\n/);
    expect(stage).toMatch(/npm pack --silent "@openai\/codex@\$\{CODEX_VERSION\}-linux-x64"/);
    expect(stage.indexOf('CODEX_INTEGRITY" ]')).toBeGreaterThan(0);
    expect(stage.indexOf('CODEX_INTEGRITY" ]')).toBeLessThan(stage.indexOf('tar -xzf'));
    expect(stage).not.toMatch(/npm (install|i) /);
    // Its voice add-on (LGPL libraries among them) stays out.
    expect(stage).toMatch(/--exclude='\*\/codex-resources\/voice'/);
    // At least two weeks old when it was pinned (2026-11-29).
    const published = CODEX_PUBLISHED[version ?? ''];
    expect(published).toBeDefined();
    expect(Date.parse('2026-11-29T00:00:00Z') - Date.parse(published ?? '')).toBeGreaterThan(14 * 24 * 3600 * 1000);
  });

  it('puts it on PATH as root and runs `codex --version` as the server’s user', () => {
    const stage = runtimeBeforeUser(DOCKERFILE);
    expect(stage).toMatch(/COPY --from=codex \/opt\/codex\/ \/opt\/codex\//);
    expect(stage).toMatch(/ln -s \/opt\/codex\/bin\/codex \/usr\/local\/bin\/codex/);
    const afterUser = DOCKERFILE.slice(DOCKERFILE.indexOf('USER 10001:10001'));
    expect(afterUser).toMatch(/^RUN [^\n]*codex --version/m);
  });

  it('the check sees an image without it, or an unpinned one (the negative control)', () => {
    const noStage = DOCKERFILE.replace(/FROM [^\n]* AS codex\n[^]*?(?=\n# ---- runtime)/, '');
    expect(codexStage(noStage)).toBe('');
    const unpinned = DOCKERFILE.replace(/ARG CODEX_INTEGRITY=[^\n]*\n/, '');
    expect(codexStage(unpinned)).not.toMatch(/ARG CODEX_INTEGRITY=sha512-/);
  });
});
