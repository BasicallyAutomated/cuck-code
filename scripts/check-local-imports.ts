/**
 * check-local-imports (L.3, L.11): the app ships local only, and the server-only modules are gone from the tree
 * (archived on `archive/server-mode`, ARCHIVE.md). This check keeps it that way:
 *
 *  1. no kept file imports a removed piece. Kept files are every source file of the kept modules and support folders
 *     under server/features, and server/core, server/main.ts and server/scripts. The pieces they needed from the
 *     removed modules were moved first:
 *
 *       webhook signing and the sender  server/core/webhooks/              (was developers/secrets.ts, delivery.ts)
 *       fleet-minute accounting         server/core/fleet-minutes.ts       (was quotas/repo.ts, service.ts)
 *       the fleet's job history         server/features/fleet/run-history.ts  (was quotas/observer.ts, L.11)
 *       mode ceilings forks hold to     server/core/modes.ts               (was presence/modes.ts)
 *       the notification-channel set    server/core/notification-channels.ts  (no mail, L.11)
 *       the deploy protocol             server/features/deploys/           (was hub-link/self-deploy*.ts, L.9)
 *       the identity tables, tokens     server/core/db/identity.ts, server/core/tokens.ts  (was auth/, orgs/, L.11)
 *
 *  2. no removed module comes back: each REMOVED folder (and the engine as a service, engine/service and engine/hub)
 *     must not exist. The local identity (`auth/local.ts` and its migrations) is the one thing left of auth, and the
 *     only part of it a kept file may import.
 *
 *  3. the archived server mode's Postgres dialect stays gone (L.13): no file of the engine, the packages or the verify
 *     scripts (tests and migrations included) imports `pg` or pgvector, branches on the `MODE` switch or carries a
 *     Postgres-only migration marker (POSTGRES_MARKERS).
 *
 * Every folder under server/features must be classified below (KEEP, SUPPORT), so a new module is a decision, not a
 * hole. Proof files (tests, test support, `verify-*` harnesses, `testing/` folders) are not scanned.
 *
 * Usage: node scripts/check-local-imports.ts   (exit 1 and one line per finding when it fails)
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, toPosix } from './lib/paths.ts';

const FEATURES = 'server/features';

/**
 * Modules the local app keeps (LOCAL-ONLY-REPLAN.md: today's LOCAL_MODULES, the port lines L.4–L.9 and the kept
 * modules of correction A.1). One folder each under server/features.
 */
export const KEEP_MODULES: readonly string[] = [
  // LOCAL_MODULES today (server/features/index.ts).
  'settings',
  'storage',
  'code',
  'lanes',
  'co-editing',
  'lan',
  'project-folders',
  // L.4: the agent loop (the in-process engine; engine/service and engine/hub are archived with server mode).
  'sessions',
  'engine',
  'models',
  'accounts',
  'ledger',
  'realtime',
  'approvals',
  'notifications',
  // L.5.
  'memory',
  'chat',
  'skills',
  'hooks',
  'tools',
  'mcp',
  'mcp-servers',
  // L.6.
  'workflows',
  'work-queue',
  'triggers',
  'supervisor',
  'spend-tripwire',
  // The Spending tab's limits (2026-11-25; in LOCAL_MODULES).
  'spend-limits',
  'check-budget',
  'done-definitions',
  'attention',
  'briefs',
  // L.7.
  'previews',
  'project-secrets',
  'imports',
  'forks',
  'starters',
  'best-of-n',
  'evaluations',
  'governance',
  'coordination',
  'progress',
  'help',
  'knowledge',
  // cc/night: knowledge bases the chat reads (words, and meaning with an embedder); in LOCAL_MODULES.
  'knowledge-bases',
  'files',
  'uploads',
  'backups',
  'safety-scans',
  'capability-gaps',
  'cost-reports',
  'audit',
  'flags',
  'integrations',
  'lifecycle',
  // A5.5, A5.11, A5.12: schedules, shadow mode and the dependency watch, now modules of their own (both dialects).
  'schedules',
  'shadow',
  'dependency-watch',
  // L.8.
  'machines',
  'fleet',
  'runs',
  'sandboxes',
  'ssh-targets',
  'sandbox-egress',
  // L.9.
  'engines',
  'deploys',
  'incidents',
  // The app's link to AutoHUB (L.19; in LOCAL_MODULES).
  'app-link',
  // The local identity (L.11: what is left of auth: auth/local.ts and its migrations).
  'auth',
  // The LAN swarm (L.23; in LOCAL_MODULES).
  'swarm',
  // What a linked app keeps for its hub: spend, insight and attention rows (P.8, P.15, L.21; in LOCAL_MODULES).
  'activity-recording',
  // Transfer from Claude Code: the importer and the takeover session (in LOCAL_MODULES).
  'claude-transfer',
  // The people of this app (accounts phase 2c; in LOCAL_MODULES).
  'directory',
  // Organisations and their members (accounts phase 2d; in LOCAL_MODULES).
  'organizations',
  // Databases and deployments linked to projects (backlog database-viewer-and-project-db-linking; in LOCAL_MODULES).
  'databases',
  // The systems of a project's index (in LOCAL_MODULES).
  'knowledge-systems',
  // Round two's quality program (A5.42–A5.48; in LOCAL_MODULES): the quality switches, reproduction-first, test
  // protection, the long-horizon acceptance list and the diff reviewer's findings.
  'quality',
  'repro-first',
  'test-guard',
  'acceptance',
  'code-review',
  // Credentials agents use by name and never see (2026-11-24; in LOCAL_MODULES).
  'credentials',
  // The chat harnesses (Codex, OpenCode, Claude Code's sign-in; in LOCAL_MODULES).
  'chat-harnesses',
  // The Code tab's home: its groups and activity (in LOCAL_MODULES).
  'code-home',
  // A chat's voice turn: a recording's words, heard by the person's speech-to-text account (in LOCAL_MODULES).
  'voice',
];

/** Folders that are no module of their own: helpers the kept modules build on (not named in the re-plan). */
export const SUPPORT: readonly string[] = ['git', 'harnesses', 'test-matrices', 'test-runs', 'tests-first'];

/** The server-only modules L.11 removed: none of these folders may exist again under server/features. */
export const REMOVED: readonly string[] = [
  'admin',
  'cli-devices',
  'developers',
  'hub-link',
  'orgs',
  'presence',
  'privacy',
  'profile',
  'push',
  'quotas',
  'security',
  // The engine as a service of its own (A2.2): the hub's channel and the service process.
  'engine/service',
  'engine/hub',
  'engine/channel',
];

/**
 * What is left of auth: the local identity, the one part a kept file may import, and first-run onboarding (accounts
 * plan phase 1, 2026-12-01, reversing L.11's "no accounts": the self-hosted accounts come back phase by phase,
 * each one listed here as it returns).
 */
export const AUTH_KEPT: readonly string[] = [
  'server/features/auth/local',
  'server/features/auth/local-migrations/',
  'server/features/auth/onboarding',
];

export interface Forbidden {
  /** Repo-relative: a folder (ends in `/`) or a file without its extension (`prefix`: every file whose name starts so). */
  readonly target: string;
  readonly prefix?: boolean;
  /** Inside `target`, what a kept file may still import (same forms as `target`). */
  readonly except?: readonly string[];
  /** Where the shared piece lives now. */
  readonly instead: string;
}

export const FORBIDDEN: readonly Forbidden[] = [
  { target: 'server/features/developers/', instead: 'server/core/webhooks/' },
  { target: 'server/features/quotas/', instead: 'server/core/fleet-minutes.ts, server/features/fleet/run-history.ts' },
  { target: 'server/features/presence/', instead: 'server/core/modes.ts' },
  { target: 'server/core/mail', instead: 'nothing: the app sends no mail (server/core/notification-channels.ts)' },
  {
    target: 'server/features/hub-link/self-deploy',
    prefix: true,
    instead: 'server/features/deploys/ (protocol.ts, runner-port.ts, state.ts, engine-gate.ts)',
  },
  // Server mode's self-deploy of itself (its clearance file and its CUCK_* keys), archived with server mode (L.11).
  {
    target: 'server/features/deploys/clearance',
    instead: 'server/features/deploys/self-clearance.ts (D.7: the settings’ `self` target, deploys/local.ts)',
  },
  { target: 'server/features/deploys/settings', instead: 'server/features/deploys/local.ts (the app settings)' },
  { target: 'server/features/hub-link/', instead: 'server/features/app-link/, server/core/link/ (the hub link v2)' },
  { target: 'server/features/orgs/', instead: 'server/core/db/identity.ts (the one organisation: auth/local.ts)' },
  {
    target: 'server/features/auth/',
    except: AUTH_KEPT,
    instead: 'server/features/auth/local.ts (the one person), server/core/tokens.ts, server/core/db/identity.ts',
  },
  { target: 'server/features/admin/', instead: 'nothing: no server rights (the one person, auth/local.ts)' },
  { target: 'server/features/security/', instead: 'nothing: no sign-in to secure (auth/local.ts)' },
  { target: 'server/features/privacy/', instead: 'nothing (archived)' },
  { target: 'server/features/profile/', instead: 'the session (auth/local.ts › localSession)' },
  { target: 'server/features/push/', instead: 'nothing: desktop and hub notifications are L.21' },
  { target: 'server/features/cli-devices/', instead: 'nothing: the CLI attaches to the app folder engine (L.10)' },
  { target: 'server/features/engine/service/', instead: 'server/features/engine/local.ts (the in-process engine)' },
  { target: 'server/features/engine/hub/', instead: 'server/features/engine/local.ts (the in-process engine)' },
  { target: 'server/features/engine/channel/', instead: 'server/features/engine/local.ts (the in-process engine)' },
];

/** What of the Postgres dialect must not come back (L.13): each with what it names. */
export const POSTGRES_MARKERS: readonly { readonly pattern: RegExp; readonly what: string }[] = [
  { pattern: /\bMODE\s*[!=]==/, what: 'the MODE switch (there is one mode since L.13)' },
  { pattern: /@pg-only|@sqlite-only/, what: 'a dialect marker in a migration (one dialect since L.13)' },
  { pattern: /pgvector/i, what: 'pgvector (vectors are BLOBs ranked in process: memory/local-store.ts)' },
];

/** Module specifiers of the Postgres driver and its vector extension. */
const POSTGRES_PACKAGES = /^(?:pg|pgvector|pg-[a-z-]+|@types\/pg)(?:\/.*)?$/;

/** Where the Postgres check looks: the engine (tests and migrations too), the packages, the verify scripts. */
const POSTGRES_ROOTS = ['server', 'packages', 'scripts/verify'] as const;

export interface PostgresFinding {
  readonly file: string;
  readonly line: number;
  readonly what: string;
}

/** The Postgres pieces in one file (a source or a migration): one finding per line, the first marker it names. */
export function postgresIn(file: string, source: string): PostgresFinding[] {
  const found: PostgresFinding[] = [];
  source.split('\n').forEach((text, index) => {
    const marker = POSTGRES_MARKERS.find(({ pattern }) => pattern.test(text));
    if (marker !== undefined) found.push({ file, line: index + 1, what: marker.what });
  });
  if (/\.tsx?$/.test(file)) {
    for (const specifier of specifiersOf(source)) {
      if (POSTGRES_PACKAGES.test(specifier)) found.push({ file, line: 0, what: `an import of '${specifier}'` });
    }
  }
  return found;
}

export interface Violation {
  readonly file: string;
  readonly specifier: string;
  readonly target: string;
  readonly instead: string;
}

/** A proof file: tests, test support, `verify-*` harnesses and anything in a `testing/` folder. */
export const isProofFile = (file: string): boolean =>
  /\.test\.tsx?$/.test(file) ||
  /\.test-support\.tsx?$/.test(file) ||
  /(^|\/)verify-[^/]+\.tsx?$/.test(file) ||
  /(^|\/)testing\//.test(file);

/**
 * Every module specifier a source names: `import … from`, `export … from`, a bare `import '…'` and `import('…')`,
 * type-only ones included. Comments are dropped first, so a path named in prose never counts.
 */
export function specifiersOf(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const found: string[] = [];
  const patterns = [
    /\bfrom\s*['"]([^'"]+)['"]/g,
    /(?:^|[;\s])import\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*[,)]/g,
  ];
  for (const pattern of patterns) for (const match of code.matchAll(pattern)) found.push(match[1] ?? '');
  return found;
}

/** What a relative specifier in `file` (repo-relative, posix) points at, without its extension; null otherwise. */
export function resolveSpecifier(file: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
  return resolved.replace(/\.(?:[cm]?[jt]sx?)$/, '');
}

/** Whether `resolved` (a path without its extension) is `target` or inside it. */
function reaches(resolved: string, target: string, prefix = false): boolean {
  if (prefix) return resolved.startsWith(target);
  if (target.endsWith('/')) return resolved === target.slice(0, -1) || resolved.startsWith(target);
  return resolved === target || resolved.startsWith(`${target}/`);
}

/** The imports in one kept file that reach a removed piece (one finding per import, the first rule it breaks). */
export function violationsIn(file: string, source: string): Violation[] {
  const violations: Violation[] = [];
  for (const specifier of specifiersOf(source)) {
    const resolved = resolveSpecifier(file, specifier);
    if (resolved === null) continue;
    const rule = FORBIDDEN.find(
      ({ target, prefix, except }) =>
        reaches(resolved, target, prefix) && !(except ?? []).some((kept) => reaches(resolved, kept)),
    );
    if (rule !== undefined) violations.push({ file, specifier, target: rule.target, instead: rule.instead });
  }
  return violations;
}

function walk(root: string, relDir: string, out: string[], files = /\.tsx?$/): void {
  for (const entry of readdirSync(path.join(root, relDir), { withFileTypes: true })) {
    const rel = `${relDir}/${entry.name}`;
    if (entry.name === 'node_modules') continue;
    if (entry.isDirectory()) walk(root, rel, out, files);
    else if (files.test(entry.name)) out.push(toPosix(rel));
  }
}

export interface Report {
  readonly violations: readonly Violation[];
  /** Kept source files scanned. */
  readonly scanned: number;
  /** Folders under server/features in no list: each must be classified. */
  readonly unclassified: readonly string[];
  /** Listed folders that do not exist (a rename left the list stale). */
  readonly missing: readonly string[];
  /** Removed modules whose folder exists again. */
  readonly returned: readonly string[];
  /** Postgres pieces back in the engine, the packages or the verify scripts (L.13). */
  readonly postgres: readonly PostgresFinding[];
}

const exists = (full: string): boolean => {
  try {
    statSync(full);
    return true;
  } catch {
    return false;
  }
};

/** Kept code outside server/features: the core, the entry point and the server's scripts. */
const KEPT_OUTSIDE = ['server/core', 'server/main.ts', 'server/scripts'] as const;

/** Runs the check over a tree laid out like this repository (`root` holds server/features). */
export function checkTree(root: string = REPO_ROOT): Report {
  const featuresDir = path.join(root, FEATURES);
  const folders = readdirSync(featuresDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  const listed = new Set([...KEEP_MODULES, ...SUPPORT]);
  const unclassified = folders.filter((folder) => !listed.has(folder));
  const missing = [...listed].filter((folder) => !folders.includes(folder));
  const returned = REMOVED.filter((folder) => exists(path.join(featuresDir, folder)));
  const files: string[] = [];
  for (const folder of [...KEEP_MODULES, ...SUPPORT]) {
    if (folders.includes(folder)) walk(root, `${FEATURES}/${folder}`, files);
  }
  for (const kept of KEPT_OUTSIDE) {
    const full = path.join(root, kept);
    if (!exists(full)) continue;
    if (statSync(full).isDirectory()) walk(root, kept, files);
    else files.push(kept);
  }
  const scannedFiles = files.filter((file) => !isProofFile(file));
  const violations = scannedFiles.flatMap((file) => violationsIn(file, readFileSync(path.join(root, file), 'utf8')));
  const dialectFiles: string[] = [];
  for (const dir of POSTGRES_ROOTS) if (exists(path.join(root, dir))) walk(root, dir, dialectFiles, /\.(?:tsx?|sql)$/);
  const postgres = dialectFiles.flatMap((file) => postgresIn(file, readFileSync(path.join(root, file), 'utf8')));
  return { violations, scanned: scannedFiles.length, unclassified, missing, returned, postgres };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const report = checkTree();
  for (const v of report.violations) {
    console.error(`${v.file}: imports '${v.specifier}' (${v.target}); use ${v.instead}`);
  }
  for (const folder of report.unclassified) {
    console.error(`${FEATURES}/${folder}: not classified (KEEP_MODULES or SUPPORT in this script)`);
  }
  for (const entry of report.missing) console.error(`${FEATURES}/${entry}: listed but missing`);
  for (const entry of report.returned) console.error(`${FEATURES}/${entry}: a removed module is back (L.11)`);
  for (const p of report.postgres) console.error(`${p.file}:${String(p.line)}: ${p.what} is back (L.13)`);
  const failed =
    report.violations.length +
    report.unclassified.length +
    report.missing.length +
    report.returned.length +
    report.postgres.length;
  if (failed > 0) process.exit(1);
  console.log(
    `check-local-imports: ok (${String(report.scanned)} kept files, no import of a removed module, none back, no Postgres)`,
  );
}
