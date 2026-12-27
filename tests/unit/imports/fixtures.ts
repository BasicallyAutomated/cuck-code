/**
 * Fixtures for legacy project import's tests (tests/unit/imports, server/features/imports/imports.test.ts): a zip
 * writer that can say anything a hostile archive says (names that escape, symlink entries, sizes that lie), and a
 * small git repository with a fixed history whose inventory is the golden file ./fixtures/inventory.golden.json.
 */
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { writeZip } from '../../../server/core/storage/zip-write.ts';

const run = promisify(execFile);

export interface ZipFixtureEntry {
  readonly name: string;
  readonly data?: Buffer | string;
  /** Unix mode (S_IFLNK | 0777 for a symlink); written in the external attributes, made by Unix. */
  readonly mode?: number;
  /** 0 stored, 8 deflated (default). */
  readonly method?: 0 | 8;
}

export const S_IFLNK = 0o120000;
export { S_IFREG } from '../../../server/core/storage/zip-write.ts';

/** A zip archive of `entries`, written in order (no ZIP64; names as UTF-8): the shared writer, server/core/storage/zip-write.ts. */
export function makeZip(entries: readonly ZipFixtureEntry[]): Buffer {
  return writeZip(entries);
}

/** A zip bomb: `mib` MiB of zeros in one deflated entry (about a thousand times smaller than it expands). */
export function makeZipBomb(mib = 64): Buffer {
  return makeZip([
    { name: 'README.md', data: '# innocent\n' },
    { name: 'data/zeros.bin', data: Buffer.alloc(mib * 1024 * 1024) },
  ]);
}

/** The value planted in the fixture's `.env.example` and `.env`: it must never reach an inventory. */
export const PLANTED_ENV_VALUE = 'planted-value-ZQX9-7c1e';

const MIT = `MIT License

Copyright (c) 2026 Fixture Shop

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction.
`;

/** The fixture project's files (what lands, and what the ignore lists must keep out). */
export const FIXTURE_FILES: Readonly<Record<string, string>> = {
  'package.json': `${JSON.stringify(
    {
      name: 'fixture-shop',
      license: 'MIT',
      scripts: { build: 'vite build', test: 'vitest run', dev: 'vite', lint: 'eslint .' },
      dependencies: { react: '^19.0.0' },
      devDependencies: { vite: '^7.0.0', vitest: '^3.0.0', typescript: '^5.8.0' },
    },
    null,
    2,
  )}\n`,
  'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
  'index.html': '<!doctype html>\n<div id="root"></div>\n<script type="module" src="/src/main.tsx"></script>\n',
  'src/main.tsx':
    "import { createRoot } from 'react-dom/client';\nimport './app.css';\n\ncreateRoot(document.body).render(null);\n",
  'src/app.css': 'body {\n  margin: 0;\n}\n',
  'tools/gen.py': 'print("generated")\n',
  Makefile: 'build:\n\tpnpm run build\ntest:\n\tpnpm test\n',
  '.env.example': `API_URL=https://api.example.com\nexport API_TOKEN=${PLANTED_ENV_VALUE}\n# a comment\nEMPTY=\n`,
  '.env': `API_TOKEN=${PLANTED_ENV_VALUE}\n`,
  LICENSE: MIT,
  Dockerfile: 'FROM node:24-alpine\nCOPY . /app\n',
  '.github/workflows/ci.yml': 'name: ci\non: push\njobs: {}\n',
  'CLAUDE.md': '# Fixture shop\n\nUse pnpm.\n',
  'AGENTS.md': '# Agents\n',
  '.cursor/rules/style.mdc': 'Prefer small functions.\n',
  '.serena/memories/core.md': 'The shop sells socks.\n',
  '.gitignore': 'secret-build/\n*.log\n',
  // Never land: the default list (node_modules, dist) and the project's own .gitignore (secret-build, *.log).
  'node_modules/react/index.js': 'module.exports = {};\n',
  'dist/bundle.js': 'console.log(1);\n',
  'secret-build/out.txt': 'built\n',
  'debug.log': 'noise\n',
};

/** Paths of FIXTURE_FILES that must never land in an imported project. */
export const IGNORED_FIXTURE_PATHS = [
  'node_modules/react/index.js',
  'dist/bundle.js',
  'secret-build/out.txt',
  'debug.log',
];

async function writeTree(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [relative, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await writeFile(path.join(root, relative), text);
  }
}

/** Default-ignored paths of FIXTURE_FILES: in the fixture repository's folder, never committed (git tracks neither). */
const UNTRACKED_IN_REPO = ['node_modules/react/index.js', 'dist/bundle.js'];

/**
 * The fixture repository in `root` (created): FIXTURE_FILES over three commits by two authors on fixed dates, and a
 * second branch. Everything the inventory reads from git is therefore the same on every machine. The default-ignored
 * dependencies and build output are in the folder but never committed: an import keeps every file git TRACKS (ignore
 * rules never apply to one), so the default list is about the untracked ones.
 */
export async function makeFixtureRepo(root: string): Promise<void> {
  await mkdir(root, { recursive: true });
  const env = {
    PATH: process.env['PATH'] ?? '/usr/bin:/bin',
    HOME: root,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
  };
  const git = (args: readonly string[], extra: Readonly<Record<string, string>> = {}) =>
    run('git', ['-C', root, ...args], { env: { ...env, ...extra } });
  const commit = async (message: string, who: string, email: string, date: string) => {
    await git(['add', '-A']);
    await git(['commit', '-q', '-m', message], {
      GIT_AUTHOR_NAME: who,
      GIT_AUTHOR_EMAIL: email,
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_NAME: who,
      GIT_COMMITTER_EMAIL: email,
      GIT_COMMITTER_DATE: date,
    });
  };
  await git(['init', '-q', '-b', 'main']);
  const { 'src/app.css': _css, Makefile: _make, ...all } = FIXTURE_FILES;
  const first = Object.fromEntries(Object.entries(all).filter(([name]) => !UNTRACKED_IN_REPO.includes(name)));
  await writeTree(root, first);
  await commit('First commit', 'Ada Park', 'ada@example.com', '2025-01-02T10:00:00Z');
  await writeTree(root, { 'src/app.css': FIXTURE_FILES['src/app.css'] ?? '' });
  await commit('Styles', 'Sam Ortiz', 'sam@example.com', '2025-03-04T11:00:00Z');
  await writeTree(root, { Makefile: FIXTURE_FILES['Makefile'] ?? '' });
  await commit('Makefile', 'Ada Park', 'ada@example.com', '2025-06-07T12:00:00Z');
  await git(['branch', 'feature/cart']);
  await writeTree(root, Object.fromEntries(UNTRACKED_IN_REPO.map((name) => [name, FIXTURE_FILES[name] ?? ''])));
}

/** Writes FIXTURE_FILES (no git) into `root`. */
export async function writeFixtureFiles(root: string): Promise<void> {
  await writeTree(root, FIXTURE_FILES);
}
