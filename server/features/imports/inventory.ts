/**
 * The inventory (A2d.5; DESIGN.md § Legacy project import, pipeline step 4): what a project IS, read from its files with
 * no AI involved, so the AI steps after it (A2d.6) start from facts instead of guesses.
 *
 *   languages and frameworks   from file extensions and the manifests (package.json, pyproject, Cargo, go.mod, …)
 *   build, test and run        the manifests' scripts, Makefile targets, the language's standard commands
 *   entry points and size      manifest entries and the usual file names; files, bytes and lines
 *   git                        commits, first and last commit, branches, contributors (names and counts only)
 *   CI and Docker              their files
 *   environment variables      NAMES from `.env.example` files only: a value is never read into the inventory
 *   the licence                its file(s), recognised by their text, and the manifests' declared licence
 *   other tools' files         CLAUDE.md, .claude/, AGENTS.md, opencode.json, .opencode/, Cursor, Copilot, Windsurf,
 *                              Aider and Serena files, recorded for the AI steps
 *
 * Every list is sorted, so the same tree always gives the same inventory (the verify compares it to a golden file).
 * Git runs on the imported repository with every door shut that a hostile `.git/config` could open (fsmonitor, pager,
 * hooks, system and global config).
 */
import { execFile } from 'node:child_process';
import { readdir, readFile, lstat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { CodeImportInventory } from '../../../src/api/contract/index.ts';
import { languageOf, manifestFacts, licenceOf, type Facts } from './inventory-rules.ts';

const run = promisify(execFile);

const LINE_LIMIT_BYTES = 1024 * 1024;

/** Other agents' and tools' files: the path pattern, and the tool it belongs to. */
const OTHER_TOOLS: readonly { readonly tool: string; readonly test: (relative: string, isDir: boolean) => boolean }[] =
  [
    { tool: 'Claude Code', test: (p, d) => !d && path.posix.basename(p) === 'CLAUDE.md' },
    { tool: 'Claude Code', test: (p, d) => d && path.posix.basename(p) === '.claude' },
    { tool: 'OpenCode', test: (p, d) => !d && path.posix.basename(p) === 'AGENTS.md' },
    { tool: 'OpenCode', test: (p, d) => !d && (p === 'opencode.json' || p === 'opencode.jsonc') },
    { tool: 'OpenCode', test: (p, d) => d && p === '.opencode' },
    { tool: 'Cursor', test: (p, d) => d && p === '.cursor/rules' },
    { tool: 'Cursor', test: (p, d) => !d && p === '.cursorrules' },
    { tool: 'GitHub Copilot', test: (p, d) => !d && p === '.github/copilot-instructions.md' },
    { tool: 'Windsurf', test: (p, d) => !d && p === '.windsurfrules' },
    { tool: 'Aider', test: (p, d) => !d && p === 'CONVENTIONS.md' },
    { tool: 'Serena', test: (p, d) => d && p === '.serena/memories' },
  ];

const CI_FILES = [
  /^\.github\/workflows\/[^/]+\.ya?ml$/,
  /^\.gitlab-ci\.yml$/,
  /^\.circleci\/config\.ya?ml$/,
  /^Jenkinsfile$/,
  /^azure-pipelines\.ya?ml$/,
  /^\.travis\.yml$/,
  /^bitbucket-pipelines\.yml$/,
  /^\.drone\.ya?ml$/,
  /^\.woodpecker(\.ya?ml|\/[^/]+\.ya?ml)$/,
  /^\.buildkite\/[^/]+\.ya?ml$/,
];
const DOCKER_FILES = [
  /(^|\/)Dockerfile([.-][^/]*)?$/,
  /(^|\/)[^/]*\.Dockerfile$/,
  /(^|\/)(docker-)?compose(\.[^/]+)?\.ya?ml$/,
  /(^|\/)\.dockerignore$/,
  /(^|\/)Containerfile$/,
];
const ENTRY_NAMES = new Set([
  'index.html',
  'main.py',
  'app.py',
  'manage.py',
  '__main__.py',
  'main.go',
  'server.js',
  'app.js',
  'index.js',
  'src/main.ts',
  'src/main.tsx',
  'src/main.js',
  'src/index.ts',
  'src/index.tsx',
  'src/index.js',
  'src/main.rs',
  'src/lib.rs',
  'src/main.py',
  'Program.cs',
]);

interface Walked {
  readonly files: { readonly relative: string; readonly bytes: number }[];
  readonly dirs: string[];
}

async function walk(root: string): Promise<Walked> {
  const files: { relative: string; bytes: number }[] = [];
  const dirs: string[] = [];
  const queue = [''];
  while (queue.length > 0) {
    const dir = queue.shift() ?? '';
    const entries = await readdir(path.join(root, dir), { withFileTypes: true });
    for (const entry of entries) {
      const relative = dir === '' ? entry.name : `${dir}/${entry.name}`;
      if (relative === '.git') continue;
      if (entry.isDirectory()) {
        dirs.push(relative);
        queue.push(relative);
      } else if (entry.isFile()) files.push({ relative, bytes: (await lstat(path.join(root, relative))).size });
    }
  }
  files.sort((a, b) => (a.relative < b.relative ? -1 : 1));
  dirs.sort();
  return { files, dirs };
}

const byName = <T extends { readonly name: string }>(a: T, b: T) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** Env var NAMES of a `.env.example`: `NAME=…` or `export NAME=…`; whatever follows `=` is never kept. */
export function envNames(text: string): string[] {
  const names = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]{0,127})\s*=/.exec(line);
    if (match?.[1] !== undefined) names.add(match[1]);
  }
  return [...names].sort();
}

const GIT_SAFE = [
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.hooksPath=/dev/null',
  '-c',
  'core.pager=cat',
  '-c',
  'diff.external=',
  '-c',
  'safe.directory=*',
];

async function gitFacts(root: string): Promise<CodeImportInventory['git']> {
  const env = {
    PATH: process.env['PATH'] ?? '/usr/bin:/bin',
    HOME: root,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
  };
  const git = (args: readonly string[]) =>
    run('git', [...GIT_SAFE, `--git-dir=${path.join(root, '.git')}`, ...args], {
      env,
      maxBuffer: 64 * 1024 * 1024,
      timeout: 120_000,
    });
  try {
    await lstat(path.join(root, '.git'));
  } catch {
    return null;
  }
  try {
    const log = await git(['log', '--all', '--no-color', '--format=%an%x09%aI']);
    const branches = await git(['for-each-ref', '--format=%(refname)', 'refs/heads']);
    const counts = new Map<string, number>();
    let first: string | null = null;
    let last: string | null = null;
    let commits = 0;
    for (const line of log.stdout.split('\n')) {
      if (line === '') continue;
      const [name = '', date = ''] = line.split('\t');
      commits++;
      counts.set(name, (counts.get(name) ?? 0) + 1);
      const when = new Date(date).toISOString();
      if (first === null || when < first) first = when;
      if (last === null || when > last) last = when;
    }
    const contributors = [...counts.entries()]
      .map(([name, count]) => ({ name, commits: count }))
      .sort((a, b) => b.commits - a.commits || byName(a, b))
      .slice(0, 50);
    return {
      commits,
      firstCommitAt: first,
      lastCommitAt: last,
      branches: branches.stdout.split('\n').filter((line) => line !== '').length,
      contributors,
    };
  } catch {
    // An empty or damaged repository: it exists, with nothing readable in it.
    return { commits: 0, firstCommitAt: null, lastCommitAt: null, branches: 0, contributors: [] };
  }
}

/** Builds the inventory of the project folder `root` (already staged: ignored files are not there). */
export async function buildInventory(root: string): Promise<CodeImportInventory> {
  const tree = await walk(root);
  const languages = new Map<string, { files: number; bytes: number }>();
  let lines = 0;
  let bytes = 0;
  const facts: Facts = { frameworks: new Map(), commands: [], entryPoints: new Set(), manifests: new Set() };
  const envVarNames: { name: string; source: string }[] = [];
  const licenceFiles: string[] = [];
  let licence: string | null = null;
  const read = (relative: string) => readFile(path.join(root, relative), 'utf8');
  const names = new Set(tree.files.map((file) => file.relative));

  for (const file of tree.files) {
    bytes += file.bytes;
    const language = languageOf(file.relative);
    if (language !== null) {
      const entry = languages.get(language) ?? { files: 0, bytes: 0 };
      entry.files++;
      entry.bytes += file.bytes;
      languages.set(language, entry);
      if (file.bytes <= LINE_LIMIT_BYTES) {
        const text = await read(file.relative).catch(() => '');
        if (text !== '') lines += text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
      }
    }
    const base = path.posix.basename(file.relative);
    if (ENTRY_NAMES.has(file.relative) || /^cmd\/[^/]+\/main\.go$/.test(file.relative)) {
      facts.entryPoints.add(file.relative);
    }
    if (base === '.env.example') {
      const text = await read(file.relative).catch(() => '');
      for (const name of envNames(text.slice(0, 512 * 1024))) envVarNames.push({ name, source: file.relative });
    }
    if (!file.relative.includes('/') && /^(LICEN[CS]E|COPYING|UNLICENSE)(\.[A-Za-z0-9-]+)?$/i.test(base)) {
      licenceFiles.push(file.relative);
      licence ??= licenceOf(await read(file.relative).catch(() => ''));
    }
    if (file.bytes <= 2 * 1024 * 1024) {
      await manifestFacts(file.relative, () => read(file.relative), names, facts);
    }
  }

  const otherTools: { tool: string; path: string }[] = [];
  for (const file of tree.files) {
    const tool = OTHER_TOOLS.find((rule) => rule.test(file.relative, false));
    if (tool !== undefined) otherTools.push({ tool: tool.tool, path: file.relative });
  }
  for (const dir of tree.dirs) {
    const tool = OTHER_TOOLS.find((rule) => rule.test(dir, true));
    if (tool !== undefined) otherTools.push({ tool: tool.tool, path: `${dir}/` });
  }

  return {
    languages: [...languages.entries()]
      .map(([name, entry]) => ({ name, files: entry.files, bytes: entry.bytes }))
      .sort((a, b) => b.bytes - a.bytes || byName(a, b)),
    frameworks: [...facts.frameworks.entries()].map(([name, source]) => ({ name, source })).sort(byName),
    manifests: [...facts.manifests].sort(),
    commands: [...facts.commands].sort(
      (a, b) => a.kind.localeCompare(b.kind) || a.source.localeCompare(b.source) || a.command.localeCompare(b.command),
    ),
    entryPoints: [...facts.entryPoints].sort(),
    size: { files: tree.files.length, bytes, lines },
    git: await gitFacts(root),
    ci: tree.files.map((file) => file.relative).filter((p) => CI_FILES.some((rule) => rule.test(p))),
    docker: tree.files.map((file) => file.relative).filter((p) => DOCKER_FILES.some((rule) => rule.test(p))),
    envVarNames: envVarNames.sort((a, b) => byName(a, b) || a.source.localeCompare(b.source)),
    licence: { spdx: licence, files: licenceFiles.sort(), declared: facts.declaredLicence ?? null },
    otherTools: otherTools.sort((a, b) => a.path.localeCompare(b.path)),
  };
}
