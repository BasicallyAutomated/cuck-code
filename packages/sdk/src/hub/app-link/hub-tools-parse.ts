/**
 * The app's checks of what the hub answers on the 2.3 routes, and of its two down ops (./hub-tools.ts). The hub is the
 * person's own, but its answers are still input: every field is checked, every text bounded, and an answer that does
 * not fit is null (the caller says the hub answered something it could not read; nothing is guessed).
 */
import {
  APP_LINK_HUB_APPROVAL_OUTCOMES,
  APP_LINK_HUB_DECIDED_VIA,
  APP_LINK_HUB_TOOL_REFUSALS,
  APP_LINK_HUB_TOOLS_LIMITS as LIMITS,
  APP_LINK_STAGED_BUILD_STATES,
  type AppLinkHubApproval,
  type AppLinkHubApprovalOutcome,
  type AppLinkHubApprovalState,
  type AppLinkHubApprovalsAnswer,
  type AppLinkHubDecidedVia,
  type AppLinkHubOrg,
  type AppLinkHubToolCallAnswer,
  type AppLinkHubToolInfo,
  type AppLinkHubToolRefusal,
  type AppLinkHubToolsListAnswer,
  type AppLinkHubToolsRequest,
  type AppLinkStagedBuild,
  type AppLinkStagedBuildsAnswer,
  type AppLinkStagedBuildState,
  type AppLinkStagedBuildStateName,
} from './hub-tools.ts';

type Rec = Readonly<Record<string, unknown>>;
const isRecord = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);
const ID = /^[A-Za-z0-9_.:-]{1,120}$/;
const HASH = /^[0-9a-f]{64}$/;
const isId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);
const text = (value: unknown, max: number): string | null => (typeof value === 'string' ? value.slice(0, max) : null);
const isTime = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value));
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const oneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (list as readonly string[]).includes(value);

/** An organization as the hub named it. */
export function hubOrgOf(value: unknown): AppLinkHubOrg | null {
  if (!isRecord(value) || !isId(value['id'])) return null;
  return { id: value['id'], name: text(value['name'], 200) ?? '' };
}

function toolInfoOf(value: unknown): AppLinkHubToolInfo | null {
  if (!isRecord(value) || typeof value['name'] !== 'string' || !/^[A-Za-z0-9_.:-]{1,100}$/.test(value['name']))
    return null;
  const kind = value['kind'];
  if (kind !== 'read' && kind !== 'write') return null;
  const schema = value['inputSchema'];
  return {
    name: value['name'],
    description: text(value['description'], LIMITS.description) ?? '',
    kind,
    area: typeof value['area'] === 'string' ? value['area'].slice(0, 80) : null,
    ...(isRecord(schema) ? { inputSchema: schema } : {}),
  };
}

const ids = (value: unknown, max: number): string[] => (Array.isArray(value) ? value.filter(isId).slice(0, max) : []);

export function parseHubToolsList(value: unknown): AppLinkHubToolsListAnswer | null {
  if (!isRecord(value)) return null;
  const organization = hubOrgOf(value['organization']);
  if (organization === null || !Array.isArray(value['tools'])) return null;
  const organizations = Array.isArray(value['organizations'])
    ? value['organizations'].map(hubOrgOf).filter((org): org is AppLinkHubOrg => org !== null)
    : [organization];
  return {
    organization,
    organizations,
    writesAllowed: value['writesAllowed'] === true,
    tools: (value['tools'] as unknown[])
      .map(toolInfoOf)
      .filter((tool): tool is AppLinkHubToolInfo => tool !== null)
      .slice(0, LIMITS.tools),
    unknown: Array.isArray(value['unknown'])
      ? value['unknown'].filter((name): name is string => typeof name === 'string').slice(0, LIMITS.names)
      : [],
  };
}

export function parseHubApproval(value: unknown): AppLinkHubApproval | null {
  if (!isRecord(value) || !isId(value['approvalId']) || typeof value['previewHash'] !== 'string') return null;
  if (!HASH.test(value['previewHash'])) return null;
  const organization = hubOrgOf(value['organization']);
  if (organization === null || !isTime(value['createdAt']) || !isTime(value['expiresAt'])) return null;
  const url = text(value['approveUrl'], 600) ?? '';
  return {
    approvalId: value['approvalId'],
    tool: text(value['tool'], 100) ?? '',
    area: text(value['area'], 80) ?? '',
    title: text(value['title'], 300) ?? '',
    previewText: text(value['previewText'], LIMITS.previewText) ?? '',
    preview: isRecord(value['preview']) ? value['preview'] : null,
    previewHash: value['previewHash'],
    organization,
    createdAt: value['createdAt'],
    expiresAt: value['expiresAt'],
    // Only a web address is a link the card may open.
    approveUrl: /^https?:\/\//.test(url) ? url : '',
  };
}

/** The hub's `call` answer (200), or null when it is not one. */
export function parseHubToolCall(value: unknown): AppLinkHubToolCallAnswer | null {
  if (!isRecord(value)) return null;
  const tool = text(value['tool'], 100) ?? '';
  switch (value['state']) {
    case 'ran': {
      const organization = hubOrgOf(value['organization']);
      const kind = value['kind'];
      if (organization === null || (kind !== 'read' && kind !== 'write') || typeof value['result'] !== 'string')
        return null;
      return {
        state: 'ran',
        tool,
        kind,
        organization,
        ok: value['ok'] === true,
        result: value['result'].slice(0, LIMITS.resultChars + 200),
        truncated: value['truncated'] === true,
      };
    }
    case 'pending': {
      const organization = hubOrgOf(value['organization']);
      const approval = parseHubApproval(value['approval']);
      return organization === null || approval === null ? null : { state: 'pending', tool, organization, approval };
    }
    case 'decided': {
      const organization = hubOrgOf(value['organization']);
      const outcome = value['outcome'];
      if (organization === null || !isId(value['approvalId'])) return null;
      if (outcome !== 'rejected' && outcome !== 'expired' && outcome !== 'superseded') return null;
      return { state: 'decided', tool, organization, approvalId: value['approvalId'], outcome };
    }
    case 'refused': {
      const reason = value['reason'];
      if (!oneOf<AppLinkHubToolRefusal>(APP_LINK_HUB_TOOL_REFUSALS, reason)) return null;
      return { state: 'refused', tool, reason, message: text(value['message'], 2000) ?? '' };
    }
    default:
      return null;
  }
}

export function parseHubApprovalState(value: unknown): AppLinkHubApprovalState | null {
  if (!isRecord(value) || !isId(value['approvalId'])) return null;
  const outcome = value['outcome'];
  const via = value['decidedVia'];
  if (!oneOf<AppLinkHubApprovalOutcome>(APP_LINK_HUB_APPROVAL_OUTCOMES, outcome)) return null;
  if (via !== null && via !== undefined && !oneOf<AppLinkHubDecidedVia>(APP_LINK_HUB_DECIDED_VIA, via)) return null;
  const ok = value['ok'];
  return {
    approvalId: value['approvalId'],
    outcome,
    decidedVia: via ?? null,
    decidedAt: isTime(value['decidedAt']) ? value['decidedAt'] : null,
    ok: typeof ok === 'boolean' ? ok : null,
    result: text(value['result'], LIMITS.resultChars + 200),
    truncated: value['truncated'] === true,
  };
}

export function parseHubApprovals(value: unknown): AppLinkHubApprovalsAnswer | null {
  if (!isRecord(value) || !Array.isArray(value['approvals'])) return null;
  return {
    approvals: value['approvals']
      .map(parseHubApprovalState)
      .filter((state): state is AppLinkHubApprovalState => state !== null)
      .slice(0, LIMITS.approvalIds),
    unknown: ids(value['unknown'], LIMITS.approvalIds),
  };
}

export function parseStagedBuild(value: unknown): AppLinkStagedBuild | null {
  if (!isRecord(value) || value['state'] !== 'staged' || !isId(value['publishId'])) return null;
  const organization = hubOrgOf(value['organization']);
  const { files, unpackedBytes, zipBytes } = value;
  if (organization === null || !isCount(files) || !isCount(unpackedBytes) || !isCount(zipBytes)) return null;
  if (typeof value['zipSha256'] !== 'string' || !/^[A-Za-z0-9_+/=-]{20,100}$/.test(value['zipSha256'])) return null;
  if (!isTime(value['stagedAt']) || !isTime(value['expiresAt'])) return null;
  const replaces = value['replaces'];
  return {
    publishId: value['publishId'],
    state: 'staged',
    title: text(value['title'], LIMITS.title) ?? '',
    organization,
    files,
    unpackedBytes,
    zipBytes,
    zipSha256: value['zipSha256'],
    replaces:
      isRecord(replaces) && isId(replaces['buildId']) && isCount(replaces['version'])
        ? { buildId: replaces['buildId'], version: replaces['version'] }
        : null,
    stagedAt: value['stagedAt'],
    expiresAt: value['expiresAt'],
  };
}

export function parseStagedBuildState(value: unknown): AppLinkStagedBuildState | null {
  if (!isRecord(value) || !isId(value['publishId'])) return null;
  const state = value['state'];
  if (!oneOf<AppLinkStagedBuildStateName>(APP_LINK_STAGED_BUILD_STATES, state)) return null;
  const via = value['decidedVia'];
  const build = value['build'];
  return {
    publishId: value['publishId'],
    state,
    decidedVia: via === 'app' || via === 'hub' ? via : null,
    reason: text(value['reason'], 600),
    build:
      isRecord(build) && isId(build['buildId']) && isCount(build['version']) && typeof build['url'] === 'string'
        ? { buildId: build['buildId'], version: build['version'], url: build['url'].slice(0, 600) }
        : null,
  };
}

export function parseStagedBuilds(value: unknown): AppLinkStagedBuildsAnswer | null {
  if (!isRecord(value) || !Array.isArray(value['builds'])) return null;
  return {
    builds: value['builds']
      .map(parseStagedBuildState)
      .filter((state): state is AppLinkStagedBuildState => state !== null)
      .slice(0, LIMITS.publishIds),
    unknown: ids(value['unknown'], LIMITS.publishIds),
  };
}

/** The app's check of a hub request naming one of the two down ops; null: answer `invalid` and do nothing. */
export function parseHubToolsRequest(value: unknown): AppLinkHubToolsRequest | null {
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (value['op'] === 'hubTools.decided') {
    if (keys.some((key) => key !== 'op' && key !== 'approval')) return null;
    const approval = parseHubApprovalState(value['approval']);
    return approval === null ? null : { op: 'hubTools.decided', approval };
  }
  if (value['op'] === 'builds.stagedDecided') {
    if (keys.some((key) => key !== 'op' && key !== 'staged')) return null;
    const staged = parseStagedBuildState(value['staged']);
    return staged === null ? null : { op: 'builds.stagedDecided', staged };
  }
  return null;
}
