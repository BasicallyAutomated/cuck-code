/**
 * The deploy runner's pure rules: the reversibility classifier, the HMAC channel, the strict request reader and the
 * status page's authenticator codes (RFC 6238's own test vector).
 */
import { describe, expect, it } from 'vitest';
import {
  NonceCache,
  signRequest,
  signResponse,
  verifyRequest,
  verifyResponse,
} from '../../../deploy-runner/src/channel.ts';
import { classifyDeploy, splitSql } from '../../../deploy-runner/src/classify.ts';
import { parseTarget } from '../../../deploy-runner/src/config.ts';
import { parseDeployRequest } from '../../../deploy-runner/src/request.ts';
import { base32Decode, base32Encode, hotp, verifyTotp } from '../../../deploy-runner/status/totp.ts';

describe('reversibility classifier', () => {
  it('new images only, or an additive schema change, is reversible', () => {
    expect(classifyDeploy({}).reversible).toBe(true);
    const additive = classifyDeploy({
      schemaSql: `
        CREATE TABLE "Widget" ("id" TEXT NOT NULL, CONSTRAINT "Widget_pkey" PRIMARY KEY ("id"));
        ALTER TABLE "Widget" ADD CONSTRAINT "Widget_fk" FOREIGN KEY ("id") REFERENCES "Item"("id");
        CREATE UNIQUE INDEX "Widget_x" ON "Widget"("id");
        ALTER TABLE "Item" ADD COLUMN "note" TEXT;
        ALTER TABLE "Item" ADD COLUMN "flag" BOOLEAN NOT NULL DEFAULT false;
        ALTER TYPE "Kind" ADD VALUE 'NEW';
        -- a comment; with a semicolon
        COMMENT ON TABLE "Widget" IS 'it; has; semicolons';`,
      postPush: [{ name: 'ensure-index', writesData: false }],
    });
    expect(additive.reasons).toEqual([]);
    expect(additive.reversible).toBe(true);
  });

  it('a drop, an alter, a NOT NULL column without a default, a data-writing step or a migration is not', () => {
    const cases: [string, Parameters<typeof classifyDeploy>[0]][] = [
      ['drop column', { schemaSql: 'ALTER TABLE "Item" DROP COLUMN "legacy";' }],
      ['alter type', { schemaSql: 'ALTER TABLE "Item" ALTER COLUMN "n" TYPE BIGINT;' }],
      ['drop table', { schemaSql: 'DROP TABLE "Old";' }],
      ['not null no default', { schemaSql: 'ALTER TABLE "Item" ADD COLUMN "must" TEXT NOT NULL;' }],
      ['constraint on an existing table', { schemaSql: 'ALTER TABLE "Item" ADD CONSTRAINT "u" UNIQUE ("x");' }],
      ['update', { schemaSql: 'UPDATE "Item" SET n = 1 WHERE kind = \'a;b\';' }],
      ['unknown statement', { schemaSql: 'GRANT SELECT ON "Item" TO someone;' }],
      ['post-push writes', { postPush: [{ name: 'backfill', writesData: true }] }],
      ['data migration', { dataMigrations: ['migrate-roadmap'] }],
    ];
    for (const [name, plan] of cases) {
      const result = classifyDeploy(plan);
      expect(result.reversible, name).toBe(false);
      expect(result.reasons.length, name).toBeGreaterThan(0);
    }
  });

  it('splits on semicolons outside quotes, dollar bodies and comments', () => {
    expect(splitSql("SELECT 'a;b'; SELECT $x$ c; d $x$; /* e; */ SELECT 1 -- f;\n")).toEqual([
      "SELECT 'a;b'",
      'SELECT $x$ c; d $x$',
      'SELECT 1',
    ]);
  });
});

describe('HMAC channel', () => {
  const secrets = new Map([['hub', 'a-long-enough-shared-secret']]);
  it('accepts a signed request once, and refuses a replay, a stale time, a wrong MAC and an unknown client', () => {
    const nonces = new NonceCache();
    const now = 1_800_000_000_000;
    const headers = signRequest('hub', 'a-long-enough-shared-secret', 'POST', '/v1/jobs', '{"a":1}', now);
    expect(verifyRequest({ ...headers }, secrets, 'POST', '/v1/jobs', '{"a":1}', nonces, now)).toMatchObject({
      ok: true,
    });
    expect(verifyRequest({ ...headers }, secrets, 'POST', '/v1/jobs', '{"a":1}', nonces, now)).toEqual({
      ok: false,
      reason: 'replayed',
    });
    const fresh = signRequest('hub', 'a-long-enough-shared-secret', 'POST', '/v1/jobs', '{"a":1}', now);
    expect(verifyRequest({ ...fresh }, secrets, 'POST', '/v1/jobs', '{"a":2}', nonces, now)).toEqual({
      ok: false,
      reason: 'bad-mac',
    });
    expect(verifyRequest({ ...fresh }, secrets, 'POST', '/v1/jobs', '{"a":1}', nonces, now + 61_000)).toEqual({
      ok: false,
      reason: 'stale',
    });
    const stranger = signRequest('other', 'a-long-enough-shared-secret', 'GET', '/v1/targets', '', now);
    expect(verifyRequest({ ...stranger }, secrets, 'GET', '/v1/targets', '', nonces, now)).toEqual({
      ok: false,
      reason: 'unknown-client',
    });
  });

  it("binds an answer to its request's nonce", () => {
    const mac = signResponse('hub', 's'.repeat(20), 'n'.repeat(32), 200, '{}');
    expect(verifyResponse('hub', 's'.repeat(20), 'n'.repeat(32), 200, '{}', mac)).toBe(true);
    expect(verifyResponse('hub', 's'.repeat(20), 'm'.repeat(32), 200, '{}', mac)).toBe(false);
    expect(verifyResponse('hub', 's'.repeat(20), 'n'.repeat(32), 409, '{}', mac)).toBe(false);
  });
});

describe('request and target readers', () => {
  const base = {
    targetId: 'app',
    version: 'v2',
    plan: {},
    acceptance: { approvalId: 'appr-1', acceptedBy: 'owner', acceptedAt: '2026-11-14T12:00:00.000Z' },
    unattended: false,
    outOfOffice: false,
  };
  it('reads a request and refuses unknown fields, commands and the runner-owned tags', () => {
    expect(parseDeployRequest(base).version).toBe('v2');
    expect(() => parseDeployRequest({ ...base, command: 'rm -rf /' })).toThrow(/unknown field 'command'/);
    expect(() => parseDeployRequest({ ...base, version: 'rollback' })).toThrow();
    expect(() => parseDeployRequest({ ...base, version: 'latest' })).toThrow();
    expect(() => parseDeployRequest({ ...base, plan: { postPush: [{ name: 'x', writesData: 'no' }] } })).toThrow();
  });

  it('a target needs a version, a page and a read check (never just "the container is up")', () => {
    const t = {
      id: 'app',
      name: 'App',
      images: ['cc/app'],
      compose: { project: 'app', files: ['/srv/app/compose.yml'], cwd: '/srv/app' },
      health: { checks: [{ kind: 'version', url: 'http://app/health', field: 'version' }] },
    };
    expect(() => parseTarget(t, 't')).toThrow(/needs a 'page' check/);
    const ok = parseTarget(
      {
        ...t,
        health: {
          checks: [
            ...t.health.checks,
            { kind: 'page', url: 'http://app/login', contains: 'sign-in' },
            { kind: 'read', url: 'http://app/api', contains: 'ok' },
          ],
        },
      },
      't',
    );
    expect(ok.health.timeoutMs).toBe(300_000);
  });
});

describe('authenticator codes', () => {
  it("matches RFC 6238's SHA-1 vector and accepts each code once", () => {
    const secret = Buffer.from('12345678901234567890');
    // RFC 6238 Appendix B: T = 59 s → 94287082 (8 digits); its last 6 digits are the 6-digit code.
    expect(hotp(secret, 1)).toBe('287082');
    expect(base32Decode(base32Encode(secret)).equals(secret)).toBe(true);
    const step = verifyTotp(secret, '287082', 59_000, null);
    expect(step).toBe(1);
    expect(verifyTotp(secret, '287082', 59_000, step)).toBeNull();
    expect(verifyTotp(secret, '000000', 59_000, null)).toBeNull();
    expect(verifyTotp(secret, '287082', 59_000 + 5 * 30_000, null)).toBeNull();
  });
});
