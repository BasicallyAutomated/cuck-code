/**
 * Strict readers for what the hub sends the runner: a deploy request names a target and a version and carries the
 * person's acceptance and the card's plan. Unknown fields are refused, never ignored; commands are never accepted
 * from a request (they live in the runner's own configuration).
 */
import { exactObject, RequestError, str } from '../../runner/src/strict.ts';
import type { DeployPlan } from './classify.ts';
import { OUTSIDE_PREFIX } from './self-plan.ts';
import { TARGET_ID, VERSION } from './config.ts';
import type { DeployRequest } from './types.ts';

const ACTOR = /^[\s\S]{1,120}$/;
const APPROVAL = /^[A-Za-z0-9_-]{1,80}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const STEP_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/;
/** `${OUTSIDE_PREFIX}<repo-relative path>`: a path of plain segments, none `.` or `..` (never a step's own name). */
const OUTSIDE_NAME = new RegExp(
  `^${OUTSIDE_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!.*(?:^|/)\\.\\.?(?:/|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:/[A-Za-z0-9_][A-Za-z0-9._-]*)*$`,
);

function bool(value: unknown, where: string): boolean {
  if (typeof value !== 'boolean') throw new RequestError('invalid', `${where}: expected true or false`);
  return value;
}

export function parsePlan(value: unknown, where: string): DeployPlan {
  const r = exactObject(value, where, [], ['schemaSql', 'postPush', 'dataMigrations']);
  const plan: { schemaSql?: string; postPush?: { name: string; writesData: boolean }[]; dataMigrations?: string[] } =
    {};
  if (r['schemaSql'] !== undefined) {
    const sql = r['schemaSql'];
    if (typeof sql !== 'string' || sql.length > 1_000_000)
      throw new RequestError('invalid', `${where}.schemaSql: text up to 1 MB`);
    plan.schemaSql = sql;
  }
  if (r['postPush'] !== undefined) {
    const list = r['postPush'];
    if (!Array.isArray(list) || list.length > 32)
      throw new RequestError('invalid', `${where}.postPush: up to 32 steps`);
    plan.postPush = list.map((raw, i) => {
      const step = exactObject(raw, `${where}.postPush[${String(i)}]`, ['name', 'writesData']);
      return {
        name: str(step['name'], `${where}.postPush[${String(i)}].name`, STEP_NAME, 80),
        writesData: bool(step['writesData'], `${where}.postPush[${String(i)}].writesData`),
      };
    });
  }
  if (r['dataMigrations'] !== undefined) {
    const list = r['dataMigrations'];
    if (!Array.isArray(list) || list.length > 32)
      throw new RequestError('invalid', `${where}.dataMigrations: up to 32 names`);
    plan.dataMigrations = list.map((name, i) => {
      const at = `${where}.dataMigrations[${String(i)}]`;
      // A schema the code makes at boot, as the shared derivation names it (./self-plan.ts): its prefix has spaces and
      // the whole is often past 80 characters (2026-12-21: cc-a2ff70474e68 was refused for it).
      return typeof name === 'string' && name.startsWith(OUTSIDE_PREFIX)
        ? str(name, at, OUTSIDE_NAME, OUTSIDE_PREFIX.length + 200)
        : str(name, at, STEP_NAME, 80);
    });
  }
  return plan;
}

export function parseDeployRequest(value: unknown): DeployRequest {
  const r = exactObject(
    value,
    'request',
    ['targetId', 'version', 'plan', 'acceptance', 'unattended', 'outOfOffice'],
    ['outOfOfficeOverride', 'self'],
  );
  const acceptance = exactObject(
    r['acceptance'],
    'request.acceptance',
    ['approvalId', 'acceptedBy', 'acceptedAt'],
    ['code'],
  );
  const override =
    r['outOfOfficeOverride'] === undefined
      ? undefined
      : exactObject(r['outOfOfficeOverride'], 'request.outOfOfficeOverride', ['confirmedBy', 'snapshotName']);
  const self =
    r['self'] === undefined
      ? undefined
      : (() => {
          const v = exactObject(r['self'], 'request.self', ['from', 'to']);
          return {
            from: str(v['from'], 'request.self.from', COMMIT, 40),
            to: str(v['to'], 'request.self.to', COMMIT, 40),
          };
        })();
  const version = str(r['version'], 'request.version', VERSION, 64);
  if (self !== undefined && version !== `cc-${self.to.slice(0, 12)}`) {
    throw new RequestError('invalid', `request.self.to is not the commit of ${version}`);
  }
  return {
    targetId: str(r['targetId'], 'request.targetId', TARGET_ID),
    version,
    plan: parsePlan(r['plan'], 'request.plan'),
    acceptance: {
      approvalId: str(acceptance['approvalId'], 'request.acceptance.approvalId', APPROVAL),
      acceptedBy: str(acceptance['acceptedBy'], 'request.acceptance.acceptedBy', ACTOR, 120),
      acceptedAt: str(acceptance['acceptedAt'], 'request.acceptance.acceptedAt', ISO, 40),
      ...(acceptance['code'] === undefined
        ? {}
        : { code: str(acceptance['code'], 'request.acceptance.code', /^\d{6}$/, 6) }),
    },
    unattended: bool(r['unattended'], 'request.unattended'),
    outOfOffice: bool(r['outOfOffice'], 'request.outOfOffice'),
    ...(override === undefined
      ? {}
      : {
          outOfOfficeOverride: {
            confirmedBy: str(override['confirmedBy'], 'request.outOfOfficeOverride.confirmedBy', ACTOR, 120),
            snapshotName: str(
              override['snapshotName'],
              'request.outOfOfficeOverride.snapshotName',
              /^[A-Za-z0-9._-]{1,200}$/,
              200,
            ),
          },
        }),
    ...(self === undefined ? {} : { self }),
  };
}

/** `{ actor, why? }` for the action endpoints. */
/** A retry: who, and on a `requireCode` target's aborted deploy the authenticator code the person typed again. */
export function parseRetryBody(value: unknown, where: string): { actor: string; code?: string } {
  const r = exactObject(value, where, ['actor'], ['code']);
  return {
    actor: str(r['actor'], `${where}.actor`, ACTOR, 120),
    ...(r['code'] === undefined ? {} : { code: str(r['code'], `${where}.code`, /^\d{6}$/, 6) }),
  };
}

export function parseActorBody(value: unknown, where: string, needsWhy: boolean): { actor: string; why: string } {
  const r = needsWhy ? exactObject(value, where, ['actor', 'why']) : exactObject(value, where, ['actor'], ['why']);
  return {
    actor: str(r['actor'], `${where}.actor`, ACTOR, 120),
    why: r['why'] === undefined ? '' : str(r['why'], `${where}.why`, /^[\s\S]{0,500}$/, 500),
  };
}
