/**
 * check-local-imports (L.3, L.11): the real tree passes, and the negative controls prove the check can fail: the
 * exact imports the kept files had before the shared pieces moved (L.3, L.9) and before the server-only modules were
 * removed (L.11) are each reported, and so are every import form, an unclassified folder, a stale list entry and a
 * removed module brought back, in a scratch tree laid out like this repository.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  KEEP_MODULES,
  REMOVED,
  SUPPORT,
  checkTree,
  isProofFile,
  postgresIn,
  specifiersOf,
  violationsIn,
} from './check-local-imports.ts';

describe('check-local-imports', () => {
  it('passes on the repository: no kept file imports a removed module, and none is back', () => {
    const report = checkTree();
    expect(report.violations).toEqual([]);
    expect(report.unclassified).toEqual([]);
    expect(report.missing).toEqual([]);
    expect(report.returned).toEqual([]);
    // L.13: no Postgres in the engine, the packages or the verify scripts.
    expect(report.postgres).toEqual([]);
    // It really looked: the kept modules and the core hold hundreds of source files.
    expect(report.scanned).toBeGreaterThan(600);
  });

  // Negative control (L.13): the Postgres pieces on integ-w4 before the strip, verbatim, each reported.
  const beforePostgres: readonly (readonly [string, string])[] = [
    ['server/core/db/database.ts', "import pg from 'pg';"],
    ['server/core/db/migrate.ts', "import type pg from 'pg';"],
    ['server/features/realtime/hub.ts', "import pg from 'pg';"],
    ['server/core/server.ts', "    config.MODE === 'local' &&"],
    ['server/features/deploys/module.ts', "    if (services.config.MODE !== 'local') return;"],
    ['server/features/chat/migrations/0001_chat.sql', '-- @pg-only begin'],
    ['server/features/memory/migrations/0001_memory.sql', '-- @pg-only file'],
    ['server/features/audit/migrations/0002_local_audit.sql', '-- @sqlite-only file'],
    [
      'server/features/memory/pg-store.ts',
      " * Server mode's store (A1b.8): Postgres + pgvector. One instance per request or job",
    ],
    ['server/docker-compose.yml', '    image: pgvector/pgvector@sha256:2358fcba'],
  ];
  it.each(beforePostgres)('reports the pre-strip Postgres piece in %s', (file, line) => {
    expect(postgresIn(file, `${line}\n`)).toHaveLength(1);
  });
  it('reports a Postgres import in every form, and leaves the SQLite pieces alone', () => {
    const file = 'server/features/x/y.ts';
    for (const line of [
      "import pg from 'pg';",
      "import { Pool } from 'pg';",
      "const pg = await import('pg');",
      "import type { PoolClient } from 'pg';",
      "import { toSql } from 'pgvector';",
      "import { Kysely, PostgresDialect } from 'kysely';\nimport pg from 'pg';",
    ]) {
      expect(postgresIn(file, line).length, line).toBeGreaterThan(0);
    }
    for (const line of [
      "import { DatabaseSync } from 'node:sqlite';",
      "import { sql } from 'kysely';",
      "const MODES = ['acceptEdits', 'auto'] as const;",
      "if (config.LOCAL_SANDBOX === 'off') return;",
      "import { pgDump } from './pg-dump-stub.ts';",
    ]) {
      expect(postgresIn(file, line), line).toEqual([]);
    }
  });

  // Negative control (L.11): the kept files' imports of the removed modules on integ-w4 before the strip, verbatim.
  const beforeStrip: readonly (readonly [string, string])[] = [
    ['server/features/approvals/repo.ts', "import type { AuthTables } from '../auth/repo.ts';"],
    ['server/features/approvals/repo.ts', "import type { OrgsTables } from '../orgs/repo.ts';"],
    ['server/features/approvals/seed.ts', "import { DEMO_ACCOUNTS } from '../auth/seed.ts';"],
    ['server/features/chat/seed.ts', "import { normalizeEmail } from '../auth/tokens.ts';"],
    ['server/features/code/projects-service.ts', "import { normalizeEmail } from '../auth/tokens.ts';"],
    ['server/features/mcp/connections.ts', "import { newToken, tokenHash } from '../auth/tokens.ts';"],
    ['server/features/mcp/acting.ts', "import { builtInPermissions, effectivePermissions } from '../orgs/rbac.ts';"],
    ['server/features/mcp/local.ts', "import { membershipsOf } from '../orgs/repo.ts';"],
    ['server/features/spend-tripwire/service.ts', "import { orgsDb } from '../orgs/repo.ts';"],
    ['server/features/work-queue/principal.ts', "import { enrichServerRights } from '../admin/server-rights.ts';"],
    ['server/features/runs/verify/tool-checks.ts', "import { enrichPrincipal } from '../../orgs/service.ts';"],
    [
      'server/features/sessions/service.ts',
      "import { engineHubOf, hubMutant, replyEngineOf } from '../engine/hub/registry.ts';",
    ],
    ['server/features/sessions/service.ts', "import type { TurnChoice } from '../engine/channel/protocol.ts';"],
    ['server/main.ts', "const hub = await import('./features/engine/hub/module.ts');"],
    ['server/core/app.ts', "import { LogMailer, MemoryMailer, SEND_EMAIL_JOB } from './mail.ts';"],
    ['server/scripts/vapid-keys.ts', "import { generateVapidKeys } from '../features/push/webpush.ts';"],
    ['server/scripts/check-backend.ts', "import { DEMO_ACCOUNTS } from '../features/auth/seed.ts';"],
    ['server/features/index.ts', "import { hubLinkModule } from './hub-link/module.ts';"],
    ['server/features/index.ts', "import { cliDevicesModule } from './cli-devices/module.ts';"],
    ['server/features/index.ts', "import { securityModule } from './security/module.ts';"],
    ['server/features/index.ts', "import { privacyModule } from './privacy/module.ts';"],
    ['server/features/index.ts', "import { profileModule } from './profile/module.ts';"],
  ];
  it.each(beforeStrip)('reports the pre-strip import in %s', (file, line) => {
    expect(violationsIn(file, `${line}\n`)).toHaveLength(1);
  });
  it('allows the local identity, the one part of auth that stays', () => {
    expect(violationsIn('server/features/mcp/local.ts', "import { localPrincipal } from '../auth/local.ts';")).toEqual(
      [],
    );
    expect(violationsIn('server/features/index.ts', "import { localIdentityModule } from './auth/local.ts';")).toEqual(
      [],
    );
    expect(violationsIn('server/features/auth/local.ts', "const dir = import('./local-migrations/x.sql');")).toEqual(
      [],
    );
    expect(violationsIn('server/features/x/y.ts', "import { x } from '../auth/local-thing.ts';")).toHaveLength(1);
    expect(violationsIn('server/features/x/y.ts', "import { x } from '../engine/local.ts';")).toEqual([]);
  });

  // Negative control: the imports on integ-w4 before L.3 moved the shared pieces, verbatim.
  const before: readonly (readonly [string, string])[] = [
    ['server/features/triggers/signing.ts', "import { signatureHeader, signatureOf } from '../developers/secrets.ts';"],
    ['server/features/triggers/inbound.ts', "import { openSecret } from '../developers/secrets.ts';"],
    ['server/features/triggers/outbound.ts', "import { openSecret } from '../developers/secrets.ts';"],
    ['server/features/triggers/routes.ts', "import { newSigningSecret, sealSecret } from '../developers/secrets.ts';"],
    [
      'server/features/triggers/state.ts',
      "import { safeSender, type WebhookSender } from '../developers/delivery.ts';",
    ],
    ['server/features/cost-reports/costs.ts', "import { machineRateOf } from '../quotas/service.ts';"],
    [
      'server/features/cost-reports/costs.ts',
      "import { overlapMinutes, periodBounds, quotasDb, roundMinutes } from '../quotas/repo.ts';",
    ],
    ['server/features/cost-reports/tiers.ts', "import { periodBounds } from '../quotas/repo.ts';"],
    ['server/features/forks/fork.ts', "import { lowerMode } from '../presence/modes.ts';"],
    ['server/features/forks/service.ts', "import { lowerMode } from '../presence/modes.ts';"],
    ['server/features/notifications/channels.ts', "import type { Mailer } from '../../core/mail.ts';"],
  ];
  it.each(before)('reports the pre-move import in %s', (file, line) => {
    expect(violationsIn(file, `${line}\n`)).toHaveLength(1);
  });

  // Negative control (L.9): the deploy desk's and the engine's imports of hub-link's self-deploy before they moved.
  const beforeDeploys: readonly (readonly [string, string])[] = [
    ['server/features/deploys/desk.ts', "import { RunnerDown, type SelfDeployAsk } from '../hub-link/self-deploy.ts';"],
    ['server/features/deploys/access.ts', "import type { Coupling } from '../hub-link/self-deploy.ts';"],
    ['server/features/deploys/wiring.ts', "import { fileClearance } from '../hub-link/self-deploy-clearance.ts';"],
    ['server/features/deploys/wiring.ts', "import { runnerPort } from '../hub-link/self-deploy-runner.ts';"],
    ['server/features/deploys/wiring.ts', "import { fileStore } from '../hub-link/self-deploy-state.ts';"],
    [
      'server/features/engine/service/engine-service.ts',
      "import { engineGate } from '../../hub-link/self-deploy-engine.ts';",
    ],
  ];
  it.each(beforeDeploys)('reports the pre-move self-deploy import in %s', (file, line) => {
    expect(violationsIn(file, `${line}\n`)).toHaveLength(1);
  });
  it('allows the moved deploy pieces, and since L.11 reports the rest of hub-link too', () => {
    const file = 'server/features/deploys/x.ts';
    expect(violationsIn(file, "import { SelfDeploy } from './protocol.ts';")).toEqual([]);
    expect(violationsIn(file, "import { engineGate } from './engine-gate.ts';")).toEqual([]);
    expect(violationsIn(file, "import { x } from '../hub-link/mapper.ts';")).toHaveLength(1);
    expect(violationsIn(file, "import { x } from '../app-link/module.ts';")).toEqual([]);
  });

  it('reports every import form, and ignores what is not an import of a removed piece', () => {
    const file = 'server/features/sessions/x.ts';
    const flagged = [
      "import x from '../presence/registry.ts';",
      "import type { Y } from '../quotas';",
      "export { z } from '../developers/secrets.ts';",
      "export * from '../../core/mail.ts';",
      "import '../developers/module.ts';",
      "const m = await import('../quotas/gate.ts');",
      "import {\n  a,\n  b,\n} from '../../core/mail';",
    ];
    for (const line of flagged) expect(violationsIn(file, line), line).toHaveLength(1);
    const allowed = [
      "import { openSecret } from '../../core/webhooks/signing.ts';",
      "import { lowerMode } from '../../core/modes.ts';",
      "import { notificationChannelSet } from '../../core/notification-channels.ts';",
      "import { x } from '../../core/mail-other.ts';",
      "import { y } from '@cuckcode/agent-runtime';",
      '/** see server/features/developers/secrets.ts and `from "../quotas/repo.ts"` */',
      "// import { lowerMode } from '../presence/modes.ts';",
    ];
    for (const line of allowed) expect(violationsIn(file, line), line).toEqual([]);
    expect(specifiersOf("import a from './a.ts';\nexport { b } from './b.ts';")).toEqual(['./a.ts', './b.ts']);
  });

  it('skips proof files only', () => {
    for (const file of ['a/x.test.ts', 'a/x.test-support.ts', 'a/verify-x.ts', 'a/testing/x.ts']) {
      expect(isProofFile(file), file).toBe(true);
    }
    for (const file of ['a/x.ts', 'a/verifier.ts', 'a/tests.ts']) expect(isProofFile(file), file).toBe(false);
  });

  const scratch = mkdtempSync(path.join(tmpdir(), 'check-local-imports-'));
  afterAll(() => {
    rmSync(scratch, { recursive: true, force: true });
  });
  const put = (rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(scratch, rel)), { recursive: true });
    writeFileSync(path.join(scratch, rel), text);
  };

  it('fails a scratch tree with bad imports, an unclassified folder, a stale entry and a removed module back', () => {
    const features = 'server/features';
    // Every listed folder exists except one, so exactly that one is stale.
    const stale = 'ssh-targets';
    for (const folder of [...KEEP_MODULES, ...SUPPORT]) {
      if (folder !== stale) put(`${features}/${folder}/index.ts`, 'export {};\n');
    }
    put(`${features}/auth/local.ts`, 'export {};\n');
    put(`${features}/forks/fork.ts`, "import { lowerMode } from '../presence/modes.ts';\n");
    put(`${features}/forks/fork.test.ts`, "import { quotasDb } from '../quotas/repo.ts';\n");
    put(`${features}/mcp/acting.ts`, "import { membershipsOf } from '../orgs/repo.ts';\n");
    put(`${features}/mcp/local.ts`, "import { localPrincipal } from '../auth/local.ts';\n");
    put('server/core/app.ts', "import { MemoryMailer } from './mail.ts';\n");
    put('server/main.ts', "await import('./features/hub-link/module.ts');\n");
    put('server/scripts/seed.ts', "import { DEMO_ACCOUNTS } from '../features/auth/seed.ts';\n");
    put('server/core/testing/x.ts', "import { x } from '../../features/orgs/repo.ts';\n");
    put(`${features}/brand-new/module.ts`, 'export {};\n');
    // A removed module brought back (its folder alone is the finding), and the engine as a service.
    put(`${features}/orgs/module.ts`, 'export {};\n');
    put(`${features}/engine/hub/module.ts`, 'export {};\n');
    // L.13: Postgres planted back, one of each kind, in the engine, a migration, a package and a verify script.
    put('server/core/db/database.ts', "import pg from 'pg';\n");
    put(`${features}/chat/migrations/0001_chat.sql`, 'create table t (id text);\n-- @pg-only begin\n-- @pg-only end\n');
    put('server/core/server.ts', "if (config.MODE === 'local') listen();\n");
    put('packages/memory/src/store.ts', '// Postgres + pgvector\n');
    put('scripts/verify/memory.ts', "const pg = await import('pg');\n");
    const report = checkTree(scratch);
    expect(report.violations.map((v) => v.file).sort()).toEqual([
      'server/core/app.ts',
      `${features}/forks/fork.ts`,
      `${features}/mcp/acting.ts`,
      'server/main.ts',
      'server/scripts/seed.ts',
    ]);
    expect([...report.unclassified].sort()).toEqual(['brand-new', 'orgs']);
    expect(report.missing).toEqual([stale]);
    expect([...report.returned].sort()).toEqual(['engine/hub', 'orgs']);
    expect(report.postgres.map((p) => `${p.file}:${String(p.line)}`).sort()).toEqual([
      'packages/memory/src/store.ts:1',
      'scripts/verify/memory.ts:0',
      'server/core/db/database.ts:0',
      'server/core/server.ts:1',
      `${features}/chat/migrations/0001_chat.sql:2`,
      `${features}/chat/migrations/0001_chat.sql:3`,
    ]);
    expect(REMOVED).toContain('hub-link');
  });
});
