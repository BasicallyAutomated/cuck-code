/**
 * The governance gates of the surfaces that send information somewhere other than a model call (A4b.2, A4b.4). Each
 * one asks the blocks first (a refusal is a `forbidden` naming the block, and nothing is sent), then writes the
 * trail row of what it did:
 *
 *   claudeCodeGate     the Claude Code engine (its CLI sends the project to Anthropic): surface `engine`
 *   mcpGate            acting on a project through the MCP connector: surface `mcp-bridge`
 *   gitRemoteGate      a push to an outside remote: surface `git`, destination the remote's host
 *   trailedExtractor   memory extraction's model (packages/memory `ExtractorModel`): surface `memory`, held to the
 *                      organisation's vendor blocks and AI policy
 *   governedEmbedder   the project index's embedder (packages/memory `EmbedderPort`): surface `knowledge`, the same
 *   governedReranker   the project index's reranker (packages/memory `RerankerPort`): surface `knowledge`, the same
 *
 * Each takes the handle its caller already has: a person's transaction (an engine run, a push) or the system handle
 * with the organisation and project named (a connector call is resolved to a person afterwards).
 */
import type { Kysely } from 'kysely';
import type { EmbedderPort, ExtractorModel, RerankerPort } from '@cuckcode/memory';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import { blockRefusal, ceilingRefusal, policyRefusal, type BlockDestination } from './rules.ts';
import {
  governancePresent,
  loadBlocks,
  loadPolicy,
  monthSpend,
  recordTrail,
  type TrailEntry,
  type WorkScope,
} from './store.ts';

export interface GateActor {
  readonly orgId: string | null;
  readonly userId: string | null;
}

type Outcome = Pick<TrailEntry, 'outcome' | 'detail' | 'bytes'>;

/** What a gate answers: the trail write for after the work (`done`), once it went out, or failed. */
export interface Passed {
  done(outcome?: Partial<Outcome>): Promise<void>;
}

async function gate(
  db: Kysely<CoreTables>,
  actor: GateActor,
  projectId: string | null,
  destination: BlockDestination,
  row: Pick<TrailEntry, 'surface' | 'destinationKind' | 'destination'> &
    Partial<Pick<TrailEntry, 'surfaceId' | 'sessionId' | 'detail'>>,
  now: () => Date,
  /** An AI vendor the surface sends to: its blocks and the organisation's AI policy apply too. */
  vendor: string | null = null,
): Promise<Passed> {
  if (!(await governancePresent(db))) return { done: () => Promise.resolve() };
  const scope: WorkScope = {
    orgId: actor.orgId,
    projectId: projectId !== null && isUuid(projectId) ? projectId : null,
  };
  const entry = (outcome: Outcome): TrailEntry => ({
    orgId: actor.orgId,
    userId: actor.userId,
    projectId: scope.projectId,
    ...row,
    ...outcome,
    detail: outcome.detail ?? row.detail ?? null,
    at: now(),
  });
  const blocks = await loadBlocks(db, scope);
  const refused =
    blockRefusal(blocks, destination) ??
    (vendor === null
      ? null
      : (blockRefusal(blocks, { kind: 'ai-vendor', vendor }) ?? (await policyRefusalFor(db, actor.orgId, vendor))));
  if (refused !== null) {
    await recordTrail(db, [entry({ outcome: 'blocked', detail: refused, bytes: null })]);
    throw forbidden(refused);
  }
  return {
    async done(outcome) {
      await recordTrail(db, [
        entry({ outcome: outcome?.outcome ?? 'sent', detail: outcome?.detail ?? null, bytes: outcome?.bytes ?? null }),
      ]);
    },
  };
}

/**
 * Before the Claude Code engine starts on a project (A4e.4): refused when the project or org blocks the bridge, blocks
 * Anthropic (where its CLI sends the project), or the AI policy does not allow Anthropic.
 */
export function claudeCodeGate(
  db: Kysely<CoreTables>,
  actor: GateActor,
  run: { readonly projectId: string; readonly sessionId: string; readonly modelId: string | null },
  now: () => Date,
): Promise<Passed> {
  return gate(
    db,
    actor,
    run.projectId,
    { kind: 'claude-code' },
    {
      surface: 'engine',
      surfaceId: run.sessionId,
      sessionId: run.sessionId,
      destinationKind: 'claude-code',
      destination: 'anthropic',
      detail: run.modelId,
    },
    now,
    'anthropic',
  );
}

/**
 * Before a connector tool runs (A4e.1): refused when its project, or the project's organisation (else the
 * connection's), blocks the connector. On the system handle: a connection is resolved to a person afterwards.
 */
export async function mcpGate(
  system: Kysely<CoreTables>,
  actor: GateActor,
  call: { readonly projectId: string | null; readonly connectionId: string; readonly tool: string },
  now: () => Date,
): Promise<Passed> {
  const projectId = call.projectId !== null && isUuid(call.projectId) ? call.projectId : null;
  const owner =
    projectId === null
      ? undefined
      : await system
          .$extendTables<{ code_projects: { id: string; org_id: string | null } }>()
          .selectFrom('code_projects')
          .select('org_id')
          .where('id', '=', projectId)
          .executeTakeFirst();
  return gate(
    system,
    { orgId: owner === undefined ? actor.orgId : owner.org_id, userId: actor.userId },
    call.projectId,
    { kind: 'mcp-connector' },
    {
      surface: 'mcp-bridge',
      surfaceId: call.connectionId,
      destinationKind: 'mcp-connector',
      destination: 'mcp',
      detail: call.tool,
    },
    now,
  );
}

/** Before a push to an outside remote (A2b.10): refused when the remote's host (or every remote) is blocked. */
export function gitRemoteGate(
  db: Kysely<CoreTables>,
  actor: GateActor,
  push: { readonly projectId: string; readonly remote: string | null; readonly branch: string },
  now: () => Date,
): Promise<Passed> {
  const host = push.remote !== null && URL.canParse(push.remote) ? new URL(push.remote).hostname : 'unknown';
  return gate(
    db,
    actor,
    push.projectId,
    { kind: 'git-remote', host },
    { surface: 'git', destinationKind: 'git-remote', destination: host, detail: push.branch },
    now,
  );
}

/** The AI policy's answer for a whole vendor (memory's extractor names a vendor, not a catalogue model). */
async function policyRefusalFor(db: Kysely<CoreTables>, orgId: string | null, vendor: string): Promise<string | null> {
  const { policy } = await loadPolicy(db, orgId);
  return policy.allowedVendors !== null && !(policy.allowedVendors as readonly string[]).includes(vendor)
    ? `${vendor} is not allowed by this organisation's AI policy.`
    : null;
}

/**
 * A memory extractor whose every call is a trail row of its organisation (surface `memory`, the vendor named). `work`
 * names the project (its blocks apply too) and the session the source was, when it was one.
 */
export function trailedExtractor(
  model: ExtractorModel,
  db: Kysely<CoreTables>,
  actor: GateActor,
  vendor: string,
  now: () => Date,
  work: { readonly projectId: string | null; readonly sessionId: string | null } = { projectId: null, sessionId: null },
): ExtractorModel {
  const projectId = work.projectId !== null && isUuid(work.projectId) ? work.projectId : null;
  return {
    async complete(request, signal) {
      const row = (outcome: TrailEntry['outcome']): TrailEntry => ({
        orgId: actor.orgId,
        userId: actor.userId,
        projectId,
        sessionId: work.sessionId,
        surface: 'memory',
        destinationKind: 'ai-vendor',
        destination: vendor,
        outcome,
        at: now(),
      });
      if (await governancePresent(db)) {
        const refused =
          blockRefusal(await loadBlocks(db, { orgId: actor.orgId, projectId }), { kind: 'ai-vendor', vendor }) ??
          (await policyRefusalFor(db, actor.orgId, vendor));
        if (refused !== null) {
          await recordTrail(db, [{ ...row('blocked'), detail: refused }]);
          throw forbidden(refused);
        }
      }
      try {
        const text = await model.complete(request, signal);
        await recordTrail(db, [row('sent')]);
        return text;
      } catch (error) {
        await recordTrail(db, [row('failed')]);
        throw error;
      }
    },
  };
}

/** Where a knowledge call belongs: its project (its blocks apply too) and the session it served, when one did. */
export interface KnowledgeWork {
  readonly projectId: string | null;
  readonly sessionId: string | null;
}

/**
 * Where a knowledge call goes, as governance names it: the vendor (a block and the policy's vendor list read it; an
 * unknown host is its own name, never assumed to be a known vendor) and the model as the ledger names it
 * (`fireworks/qwen3-reranker-8b`: the policy's model list reads it; its tier is `fast`).
 */
export interface KnowledgeDestination {
  readonly vendor: string;
  readonly modelId: string;
}

function knowledgeRow(
  actor: GateActor,
  destination: KnowledgeDestination,
  work: KnowledgeWork,
  detail: string,
  now: () => Date,
): (outcome: TrailEntry['outcome'], bytes?: number) => TrailEntry {
  const projectId = work.projectId !== null && isUuid(work.projectId) ? work.projectId : null;
  return (outcome, bytes) => ({
    orgId: actor.orgId,
    userId: actor.userId,
    projectId,
    sessionId: work.sessionId,
    surface: 'knowledge',
    destinationKind: 'ai-vendor',
    destination: destination.vendor,
    outcome,
    detail,
    bytes: bytes ?? null,
    at: now(),
  });
}

/**
 * The refusal for a knowledge call (a block on its vendor for the work: the project's and the organisation's; the
 * AI policy's vendors, models and tier; the monthly spend ceiling), written as a `blocked` trail row, or null when
 * it may go. Asked before EVERY call: a block saved mid-index stops the next batch.
 */
export async function knowledgeRefusalFor(
  db: Kysely<CoreTables>,
  actor: GateActor,
  destination: KnowledgeDestination,
  work: KnowledgeWork,
  now: () => Date,
  detail = `knowledge ${destination.modelId}`,
): Promise<string | null> {
  if (!(await governancePresent(db))) return null;
  const projectId = work.projectId !== null && isUuid(work.projectId) ? work.projectId : null;
  const [blocks, stored, spent] = await Promise.all([
    loadBlocks(db, { orgId: actor.orgId, projectId }),
    loadPolicy(db, actor.orgId),
    monthSpend(db, actor.orgId, now()),
  ]);
  const refused =
    blockRefusal(blocks, { kind: 'ai-vendor', vendor: destination.vendor }) ??
    policyRefusal(stored.policy, { id: destination.modelId, vendor: destination.vendor, tier: 'fast' }) ??
    ceilingRefusal(stored.policy, spent);
  if (refused !== null)
    await recordTrail(db, [{ ...knowledgeRow(actor, destination, work, detail, now)('blocked'), detail: refused }]);
  return refused;
}

const utf8Bytes = (texts: readonly string[]): number => texts.reduce((n, text) => n + Buffer.byteLength(text), 0);

/**
 * An embedder whose every call is held to the work's vendor blocks and the AI policy and written on the trail
 * (surface `knowledge`, the vendor named, the model as detail, the bytes sent). A refusal throws `forbidden` naming
 * the block and nothing is sent; the index then keeps its words and says why it has no vectors.
 */
export function governedEmbedder(
  embedder: EmbedderPort,
  db: Kysely<CoreTables>,
  actor: GateActor,
  destination: KnowledgeDestination,
  now: () => Date,
  work: KnowledgeWork = { projectId: null, sessionId: null },
): EmbedderPort {
  const detail = `embed ${embedder.model}`;
  const row = knowledgeRow(actor, destination, work, detail, now);
  return {
    model: embedder.model,
    dimensions: embedder.dimensions,
    async embed(texts, signal) {
      const refused = await knowledgeRefusalFor(db, actor, destination, work, now, detail);
      if (refused !== null) throw forbidden(refused);
      try {
        const vectors = await embedder.embed(texts, signal);
        await recordTrail(db, [row('sent', utf8Bytes(texts))]);
        return vectors;
      } catch (error) {
        await recordTrail(db, [row('failed', utf8Bytes(texts))]);
        throw error;
      }
    },
  };
}

/** The same for a reranker (the query and every document sent count as its bytes). */
export function governedReranker(
  reranker: RerankerPort,
  db: Kysely<CoreTables>,
  actor: GateActor,
  destination: KnowledgeDestination,
  now: () => Date,
  work: KnowledgeWork = { projectId: null, sessionId: null },
): RerankerPort {
  const detail = `rerank ${reranker.model}`;
  const row = knowledgeRow(actor, destination, work, detail, now);
  return {
    id: reranker.id,
    vendor: reranker.vendor,
    model: reranker.model,
    maxDocsPerCall: reranker.maxDocsPerCall,
    maxDocChars: reranker.maxDocChars,
    async rerank(request) {
      const refused = await knowledgeRefusalFor(db, actor, destination, work, now, detail);
      if (refused !== null) throw forbidden(refused);
      const bytes = utf8Bytes([request.query, ...request.documents.map((d) => d.slice(0, reranker.maxDocChars))]);
      try {
        const answer = await reranker.rerank(request);
        await recordTrail(db, [row('sent', bytes)]);
        return answer;
      } catch (error) {
        await recordTrail(db, [row('failed', bytes)]);
        throw error;
      }
    },
  };
}
