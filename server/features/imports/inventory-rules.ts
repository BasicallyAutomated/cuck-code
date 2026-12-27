/**
 * The inventory's knowledge (./inventory.ts): file extensions to languages, manifest dependencies to frameworks, the
 * commands each ecosystem builds, tests and runs with, and licence texts to SPDX ids. Plain tables and small readers,
 * no AI: a manifest it cannot parse adds nothing rather than a guess.
 */
import path from 'node:path';
import type { CodeImportCommandKind } from '../../../src/api/contract/index.ts';

export interface Facts {
  /** Framework name → the manifest that names it (the first one seen). */
  readonly frameworks: Map<string, string>;
  readonly commands: { kind: CodeImportCommandKind; command: string; source: string }[];
  readonly entryPoints: Set<string>;
  readonly manifests: Set<string>;
  declaredLicence?: string;
}

const LANGUAGES: Readonly<Record<string, string>> = {
  ts: 'TypeScript',
  tsx: 'TypeScript',
  mts: 'TypeScript',
  cts: 'TypeScript',
  js: 'JavaScript',
  jsx: 'JavaScript',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  py: 'Python',
  rs: 'Rust',
  go: 'Go',
  java: 'Java',
  kt: 'Kotlin',
  kts: 'Kotlin',
  swift: 'Swift',
  rb: 'Ruby',
  php: 'PHP',
  cs: 'C#',
  fs: 'F#',
  c: 'C',
  h: 'C',
  cc: 'C++',
  cpp: 'C++',
  cxx: 'C++',
  hpp: 'C++',
  m: 'Objective-C',
  scala: 'Scala',
  dart: 'Dart',
  lua: 'Lua',
  r: 'R',
  jl: 'Julia',
  ex: 'Elixir',
  exs: 'Elixir',
  erl: 'Erlang',
  hs: 'Haskell',
  clj: 'Clojure',
  zig: 'Zig',
  sh: 'Shell',
  bash: 'Shell',
  ps1: 'PowerShell',
  sql: 'SQL',
  html: 'HTML',
  css: 'CSS',
  scss: 'SCSS',
  vue: 'Vue',
  svelte: 'Svelte',
  astro: 'Astro',
};

export function languageOf(relative: string): string | null {
  const extension = path.posix.extname(relative).slice(1).toLowerCase();
  return LANGUAGES[extension] ?? null;
}

const NPM_FRAMEWORKS: Readonly<Record<string, string>> = {
  react: 'React',
  next: 'Next.js',
  vue: 'Vue',
  nuxt: 'Nuxt',
  svelte: 'Svelte',
  '@sveltejs/kit': 'SvelteKit',
  '@angular/core': 'Angular',
  'solid-js': 'Solid',
  astro: 'Astro',
  '@remix-run/react': 'Remix',
  express: 'Express',
  fastify: 'Fastify',
  koa: 'Koa',
  hono: 'Hono',
  '@nestjs/core': 'NestJS',
  electron: 'Electron',
  '@tauri-apps/api': 'Tauri',
  'react-native': 'React Native',
  expo: 'Expo',
  vite: 'Vite',
  webpack: 'webpack',
  typescript: 'TypeScript',
  tailwindcss: 'Tailwind CSS',
  prisma: 'Prisma',
  '@prisma/client': 'Prisma',
  jest: 'Jest',
  vitest: 'Vitest',
  mocha: 'Mocha',
  '@playwright/test': 'Playwright',
  cypress: 'Cypress',
};
const PYTHON_FRAMEWORKS: Readonly<Record<string, string>> = {
  django: 'Django',
  flask: 'Flask',
  fastapi: 'FastAPI',
  pytest: 'pytest',
  numpy: 'NumPy',
  pandas: 'pandas',
  torch: 'PyTorch',
  tensorflow: 'TensorFlow',
  sqlalchemy: 'SQLAlchemy',
  celery: 'Celery',
  streamlit: 'Streamlit',
  pydantic: 'Pydantic',
};
const RUST_FRAMEWORKS: Readonly<Record<string, string>> = {
  tokio: 'Tokio',
  'actix-web': 'Actix Web',
  axum: 'Axum',
  rocket: 'Rocket',
  warp: 'warp',
  tauri: 'Tauri',
  bevy: 'Bevy',
  clap: 'clap',
  serde: 'Serde',
};
const GO_FRAMEWORKS: Readonly<Record<string, string>> = {
  'github.com/gin-gonic/gin': 'Gin',
  'github.com/labstack/echo': 'Echo',
  'github.com/gofiber/fiber': 'Fiber',
  'github.com/gorilla/mux': 'Gorilla',
  'github.com/spf13/cobra': 'Cobra',
};
const RUBY_FRAMEWORKS: Readonly<Record<string, string>> = { rails: 'Rails', sinatra: 'Sinatra', rspec: 'RSpec' };

function addFramework(facts: Facts, name: string, source: string): void {
  if (!facts.frameworks.has(name)) facts.frameworks.set(name, source);
}

function addCommand(facts: Facts, kind: CodeImportCommandKind, command: string, source: string): void {
  if (!facts.commands.some((entry) => entry.kind === kind && entry.command === command && entry.source === source)) {
    facts.commands.push({ kind, command, source });
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `[section]` → its `key = …` lines' keys and raw values (enough TOML for manifests; arrays on one or more lines). */
function tomlSections(text: string): Map<string, Map<string, string>> {
  const sections = new Map<string, Map<string, string>>();
  let current = new Map<string, string>();
  sections.set('', current);
  let pendingKey: string | null = null;
  let pending = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').trim();
    if (pendingKey !== null) {
      pending += ` ${line}`;
      if (line.includes(']')) {
        current.set(pendingKey, pending);
        pendingKey = null;
      }
      continue;
    }
    const header = /^\[\[?([^\]]+)\]\]?$/.exec(line);
    if (header?.[1] !== undefined) {
      current = sections.get(header[1].trim()) ?? new Map<string, string>();
      sections.set(header[1].trim(), current);
      continue;
    }
    const pair = /^("?[A-Za-z0-9_.-]+"?)\s*=\s*(.*)$/.exec(line);
    if (pair?.[1] === undefined) continue;
    const key = pair[1].replace(/"/g, '');
    const value = pair[2] ?? '';
    if (value.startsWith('[') && !value.includes(']')) {
      pendingKey = key;
      pending = value;
    } else current.set(key, value);
  }
  return sections;
}

const quoted = (value: string): string[] => [...value.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2] ?? '');
const requirementName = (spec: string): string =>
  (/^\s*([A-Za-z0-9_.-]+)/.exec(spec)?.[1] ?? '').toLowerCase().replace(/_/g, '-');

function packageManager(names: ReadonlySet<string>, dir: string): string {
  const at = (file: string) => names.has(dir === '' ? file : `${dir}/${file}`) || names.has(file);
  if (at('pnpm-lock.yaml')) return 'pnpm';
  if (at('yarn.lock')) return 'yarn';
  if (at('bun.lockb') || at('bun.lock')) return 'bun';
  return 'npm';
}

function packageJson(text: string, source: string, names: ReadonlySet<string>, facts: Facts): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return;
  }
  if (!isRecord(parsed)) return;
  const dir = path.posix.dirname(source) === '.' ? '' : path.posix.dirname(source);
  const pm = packageManager(names, dir);
  const scripts = isRecord(parsed['scripts']) ? parsed['scripts'] : {};
  const kinds: readonly [string, CodeImportCommandKind][] = [
    ['build', 'build'],
    ['test', 'test'],
    ['start', 'run'],
    ['dev', 'dev'],
    ['lint', 'lint'],
  ];
  for (const [script, kind] of kinds) {
    if (typeof scripts[script] === 'string') {
      addCommand(
        facts,
        kind,
        script === 'test' || script === 'start' ? `${pm} ${script}` : `${pm} run ${script}`,
        source,
      );
    }
  }
  addCommand(facts, 'install', `${pm} install`, source);
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
    const deps = parsed[field];
    if (!isRecord(deps)) continue;
    for (const name of Object.keys(deps)) {
      const framework = NPM_FRAMEWORKS[name];
      if (framework !== undefined) addFramework(facts, framework, source);
    }
  }
  const join = (entry: string) => path.posix.normalize(dir === '' ? entry : `${dir}/${entry}`).replace(/^\.\//, '');
  for (const field of ['main', 'module']) {
    const value = parsed[field];
    if (typeof value === 'string' && value !== '') facts.entryPoints.add(join(value));
  }
  const bin = parsed['bin'];
  if (typeof bin === 'string') facts.entryPoints.add(join(bin));
  else if (isRecord(bin))
    for (const value of Object.values(bin)) if (typeof value === 'string') facts.entryPoints.add(join(value));
  if (typeof parsed['license'] === 'string' && dir === '') facts.declaredLicence ??= parsed['license'];
}

function pyproject(text: string, source: string, names: ReadonlySet<string>, facts: Facts): void {
  const sections = tomlSections(text);
  const deps = [
    ...quoted(sections.get('project')?.get('dependencies') ?? ''),
    ...[...(sections.get('project.optional-dependencies')?.values() ?? [])].flatMap(quoted),
    ...(sections.get('tool.poetry.dependencies')?.keys() ?? []),
    ...(sections.get('tool.poetry.group.dev.dependencies')?.keys() ?? []),
  ].map(requirementName);
  for (const name of deps) {
    const framework = PYTHON_FRAMEWORKS[name];
    if (framework !== undefined) addFramework(facts, framework, source);
  }
  if (sections.has('build-system')) addCommand(facts, 'build', 'python -m build', source);
  if (deps.includes('pytest') || names.has('pytest.ini') || names.has('conftest.py')) {
    addCommand(facts, 'test', 'pytest', source);
  }
  for (const [name] of sections.get('project.scripts') ?? []) addCommand(facts, 'run', name, source);
  const declared = sections.get('project')?.get('license');
  if (declared !== undefined && path.posix.dirname(source) === '.')
    facts.declaredLicence ??= quoted(declared)[0] ?? declared;
}

function requirements(text: string, source: string, facts: Facts): void {
  for (const line of text.split(/\r?\n/)) {
    if (line.trim().startsWith('#') || line.trim().startsWith('-')) continue;
    const framework = PYTHON_FRAMEWORKS[requirementName(line)];
    if (framework !== undefined) addFramework(facts, framework, source);
  }
}

function cargo(text: string, source: string, facts: Facts): void {
  const sections = tomlSections(text);
  for (const section of ['dependencies', 'dev-dependencies']) {
    for (const name of sections.get(section)?.keys() ?? []) {
      const framework = RUST_FRAMEWORKS[name];
      if (framework !== undefined) addFramework(facts, framework, source);
    }
  }
  if (sections.has('package') || sections.has('workspace')) {
    addCommand(facts, 'build', 'cargo build', source);
    addCommand(facts, 'test', 'cargo test', source);
    if (sections.has('package')) addCommand(facts, 'run', 'cargo run', source);
  }
  const declared = sections.get('package')?.get('license');
  if (declared !== undefined && path.posix.dirname(source) === '.')
    facts.declaredLicence ??= quoted(declared)[0] ?? declared;
}

function goMod(text: string, source: string, facts: Facts): void {
  for (const [module, name] of Object.entries(GO_FRAMEWORKS)) {
    if (text.includes(module)) addFramework(facts, name, source);
  }
  addCommand(facts, 'build', 'go build ./...', source);
  addCommand(facts, 'test', 'go test ./...', source);
}

function gemfile(text: string, source: string, facts: Facts): void {
  for (const match of text.matchAll(/^\s*gem\s+['"]([^'"]+)['"]/gm)) {
    const framework = RUBY_FRAMEWORKS[match[1] ?? ''];
    if (framework !== undefined) addFramework(facts, framework, source);
  }
  addCommand(facts, 'install', 'bundle install', source);
  if (text.includes('rspec')) addCommand(facts, 'test', 'bundle exec rspec', source);
}

function makefile(text: string, source: string, facts: Facts): void {
  const kinds: Readonly<Record<string, CodeImportCommandKind>> = {
    build: 'build',
    all: 'build',
    test: 'test',
    check: 'test',
    run: 'run',
    dev: 'dev',
    lint: 'lint',
    install: 'install',
  };
  for (const match of text.matchAll(/^([A-Za-z][A-Za-z0-9_-]*)\s*:(?!=)/gm)) {
    const target = match[1] ?? '';
    const kind = kinds[target];
    if (kind !== undefined) addCommand(facts, kind, `make ${target}`, source);
  }
}

/** Reads one file's facts when it is a manifest this module knows. `read` is called only for those. */
export async function manifestFacts(
  relative: string,
  read: () => Promise<string>,
  names: ReadonlySet<string>,
  facts: Facts,
): Promise<void> {
  const base = path.posix.basename(relative);
  const inNodeModules = relative.split('/').includes('node_modules');
  if (inNodeModules) return;
  const mark = () => facts.manifests.add(relative);
  const text = async () => (await read().catch(() => '')).slice(0, 2 * 1024 * 1024);
  if (base === 'package.json') {
    mark();
    packageJson(await text(), relative, names, facts);
  } else if (base === 'pyproject.toml') {
    mark();
    pyproject(await text(), relative, names, facts);
  } else if (/^requirements([-.][A-Za-z0-9_-]+)?\.txt$/.test(base)) {
    mark();
    requirements(await text(), relative, facts);
  } else if (base === 'setup.py' || base === 'Pipfile') {
    mark();
  } else if (base === 'Cargo.toml') {
    mark();
    cargo(await text(), relative, facts);
  } else if (base === 'go.mod') {
    mark();
    goMod(await text(), relative, facts);
  } else if (base === 'Gemfile') {
    mark();
    gemfile(await text(), relative, facts);
  } else if (base === 'composer.json') {
    mark();
    const body = await text();
    if (body.includes('laravel/framework')) addFramework(facts, 'Laravel', relative);
    if (body.includes('"symfony/')) addFramework(facts, 'Symfony', relative);
    addCommand(facts, 'install', 'composer install', relative);
  } else if (base === 'pom.xml') {
    mark();
    if ((await text()).includes('spring-boot')) addFramework(facts, 'Spring Boot', relative);
    addCommand(facts, 'build', 'mvn package', relative);
    addCommand(facts, 'test', 'mvn test', relative);
  } else if (base === 'build.gradle' || base === 'build.gradle.kts') {
    mark();
    const body = await text();
    if (body.includes('org.springframework.boot')) addFramework(facts, 'Spring Boot', relative);
    if (body.includes('com.android.')) addFramework(facts, 'Android', relative);
    const gradle = names.has('gradlew') ? './gradlew' : 'gradle';
    addCommand(facts, 'build', `${gradle} build`, relative);
    addCommand(facts, 'test', `${gradle} test`, relative);
  } else if (base.endsWith('.csproj') || base.endsWith('.fsproj')) {
    mark();
    if ((await text()).includes('Microsoft.AspNetCore') || (await text()).includes('Sdk="Microsoft.NET.Sdk.Web"')) {
      addFramework(facts, 'ASP.NET Core', relative);
    }
    addCommand(facts, 'build', 'dotnet build', relative);
    addCommand(facts, 'test', 'dotnet test', relative);
  } else if (base === 'Makefile' || base === 'GNUmakefile') {
    mark();
    makefile(await text(), relative, facts);
  } else if (base === 'deno.json' || base === 'deno.jsonc') {
    mark();
    addFramework(facts, 'Deno', relative);
  }
}

/** The SPDX id a licence file's text is, by the sentences each licence alone has; null when unrecognised. */
export function licenceOf(text: string): string | null {
  const t = text.replace(/\s+/g, ' ');
  if (/GNU AFFERO GENERAL PUBLIC LICENSE/i.test(t)) return 'AGPL-3.0';
  if (/GNU LESSER GENERAL PUBLIC LICENSE/i.test(t)) return /Version 2\.1/i.test(t) ? 'LGPL-2.1' : 'LGPL-3.0';
  if (/GNU GENERAL PUBLIC LICENSE/i.test(t))
    return /Version 2/i.test(t) && !/Version 3/i.test(t) ? 'GPL-2.0' : 'GPL-3.0';
  if (/Apache License/i.test(t) && /Version 2\.0/i.test(t)) return 'Apache-2.0';
  if (/Mozilla Public License,? (Version|v\.?) ?2\.0/i.test(t)) return 'MPL-2.0';
  if (/Permission is hereby granted, free of charge/i.test(t)) return 'MIT';
  if (/Permission to use, copy, modify, and\/or distribute this software/i.test(t)) return 'ISC';
  if (/This is free and unencumbered software released into the public domain/i.test(t)) return 'Unlicense';
  if (/CC0 1\.0 Universal/i.test(t)) return 'CC0-1.0';
  if (/Redistribution and use in source and binary forms/i.test(t)) {
    return /Neither the name/i.test(t) ? 'BSD-3-Clause' : 'BSD-2-Clause';
  }
  return null;
}
