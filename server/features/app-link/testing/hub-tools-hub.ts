/**
 * Hub API 2.3 on the stand-in hub (./stand-in-hub.ts), as the AutoHUB plugin and its core port answer it (the contract:
 * AutoHUB's tools for a session, proposals the person approves, staged Front Pages publishes the person confirms),
 * bolted on through `extraRoutes` in front of whatever was there (./transfers-hub.ts keeps the transfers and live
 * publishes). For verify-app-link-hub-tools:
 *
 *   list / call     a small catalog: reads answer at once; a write PARKS a proposal and changes nothing (`world` is
 *                   the hub's data: it moves only when a proposal is approved). A re-call of the same input answers
 *                   the stored outcome once. `writesAllowed: false` refuses `writes-off`.
 *   decide          bound to the install, the hash of the preview, a proposal still open (404 / 409 otherwise)
 *   approvals       read only
 *   staged publish  `POST /app/builds { stage: true }` → `{ publishId, stage: true }`; its delivery keeps the build
 *                   STAGED (`staged`, never in `published`); confirm publishes or discards, bound to the zip's hash
 *
 * Every route of a capability the hub does not offer answers 409 `incompatible` (a 2.2 hub). `decideAtHub` is a hub
 * door (its inbox) deciding, and `tellApp` sends the app the down op.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import type {
  AppLinkHubApprovalState,
  AppLinkHubToolInfo,
  AppLinkStagedBuildState,
} from '../../../../packages/sdk/src/hub/app-link/index.ts';
import { extractZip } from '../../imports/zip.ts';
import type { StandInHub } from './stand-in-hub.ts';
import type { TransfersHub } from './transfers-hub.ts';

const ORG = { id: 'biz_1', name: 'Example Org' };
const DAY = 24 * 60 * 60 * 1000;

interface Approval {
  readonly approvalId: string;
  readonly installId: string;
  readonly tool: string;
  readonly inputKey: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly previewHash: string;
  readonly createdAt: string;
  state: AppLinkHubApprovalState;
  /** Whether the stored outcome was already answered to a re-call (the connector's once rule). */
  reAnswered: boolean;
}

interface Staged {
  readonly publishId: string;
  readonly installId: string;
  readonly title: string;
  zipSha256: string | null;
  state: AppLinkStagedBuildState;
}

type Route = NonNullable<StandInHub['extraRoutes']>;

export class HubToolsHub {
  /** The tools the owner may use. */
  tools: readonly AppLinkHubToolInfo[] = [
    { name: 'search_tasks', description: 'Finds tasks by words in their titles.', kind: 'read', area: null },
    { name: 'propose_task_changes', description: 'Changes tasks (status, due date).', kind: 'write', area: 'tasks' },
  ];
  writesAllowed = true;
  /** The hub's data: what a write would change. Moves ONLY when a proposal is approved. */
  readonly world: { readonly tool: string; readonly input: Readonly<Record<string, unknown>> }[] = [];
  readonly approvals = new Map<string, Approval>();
  readonly staged = new Map<string, Staged>();
  /** Builds made live by a Publish press (never by staging). */
  readonly published: string[] = [];
  readonly calls: { readonly installId: string; readonly path: string; readonly body: unknown }[] = [];
  /** Publish ids whose confirm (Publish / Discard) reached the hub. */
  readonly confirms: string[] = [];
  /**
   * An older plugin, on purpose: `POST /app/builds { stage: true }` is answered as a LIVE publish request (by the
   * transfers hub behind, with no `stage: true` back), the request the app must never build or send.
   */
  liveOnly = false;

  readonly #hub: StandInHub;
  readonly #transfers: TransfersHub;
  readonly #scratch: string;
  readonly #next: Route | null;

  constructor(hub: StandInHub, transfers: TransfersHub, scratch: string) {
    this.#hub = hub;
    this.#transfers = transfers;
    this.#scratch = scratch;
    this.#next = hub.extraRoutes;
    hub.extraRoutes = (call) => this.#route(call);
  }

  /** A hub door (its inbox) decides a proposal; the app hears it through `tellApp`. */
  decideAtHub(approvalId: string, decision: 'approved' | 'rejected'): AppLinkHubApprovalState {
    const approval = this.approvals.get(approvalId);
    if (approval === undefined) throw new Error('no such approval');
    this.#decide(approval, decision, 'inbox');
    return approval.state;
  }

  /** Sends the app a down op and resolves with its reply. */
  tellApp(request: { op: 'hubTools.decided'; approval: AppLinkHubApprovalState }) {
    return this.#hub.ask(request);
  }

  #decide(approval: Approval, decision: 'approved' | 'rejected', via: AppLinkHubApprovalState['decidedVia']): void {
    const at = new Date().toISOString();
    if (decision === 'approved') this.world.push({ tool: approval.tool, input: approval.input });
    approval.state = {
      approvalId: approval.approvalId,
      outcome: decision,
      decidedVia: via,
      decidedAt: at,
      ok: decision === 'approved' ? true : null,
      result: decision === 'approved' ? `Changed: ${JSON.stringify(approval.input)}` : null,
      truncated: false,
    };
  }

  #send(response: ServerResponse, status: number, body: unknown): true {
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    return true;
  }

  #refuse(response: ServerResponse, status: number, code: string, extra: Record<string, unknown> = {}): true {
    return this.#send(response, status, { error: { code, message: code, ...extra } });
  }

  async #route(call: Parameters<Route>[0]): Promise<boolean> {
    const { method, path: route, raw, installId, response } = call;
    // Only this file's routes are JSON (a transfer's piece is raw bytes): read the body when the route is one.
    const mine =
      route.startsWith('/app/hub-tools/') || route.startsWith('/app/builds') || route === '/app/staged-builds/status';
    if (!mine || method !== 'POST') return this.#next === null ? false : this.#next(call);
    let body: Record<string, unknown>;
    try {
      body = (raw.length === 0 ? {} : JSON.parse(raw.toString('utf8'))) as Record<string, unknown>;
    } catch {
      return this.#next === null ? false : this.#next(call);
    }
    const offers = (cap: 'hubTools' | 'stagedPublish') => this.#hub.capabilities.includes(cap);
    let m: RegExpExecArray | null;
    if (route.startsWith('/app/hub-tools/')) {
      this.calls.push({ installId, path: route, body });
      if (!offers('hubTools')) return this.#refuse(response, 409, 'incompatible');
      if (route === '/app/hub-tools/list') return this.#list(response, body);
      if (route === '/app/hub-tools/call') return this.#call(response, installId, body);
      if (route === '/app/hub-tools/approvals/status') return this.#status(response, installId, body);
      if ((m = /^\/app\/hub-tools\/approvals\/([^/]+)\/decide$/.exec(route)) !== null)
        return this.#decideRoute(response, installId, decodeURIComponent(m[1] ?? ''), body);
    }
    if (route === '/app/builds' && body['stage'] === true && !this.liveOnly) {
      if (!offers('stagedPublish')) return this.#refuse(response, 409, 'incompatible');
      const publishId = randomUUID();
      const title = String(body['title']);
      this.staged.set(publishId, {
        publishId,
        installId,
        title,
        zipSha256: null,
        state: { publishId, state: 'staged', decidedVia: null, reason: null, build: null },
      });
      return this.#send(response, 200, { publishId, stage: true });
    }
    if ((m = /^\/app\/builds\/([0-9a-f-]{36})$/.exec(route)) !== null) {
      const staged = this.staged.get(m[1] ?? '');
      if (staged !== undefined) return this.#deliverStaged(response, installId, staged, String(body['transferId']));
    }
    if ((m = /^\/app\/builds\/([0-9a-f-]{36})\/confirm$/.exec(route)) !== null) {
      if (!offers('stagedPublish')) return this.#refuse(response, 409, 'incompatible');
      return this.#confirm(response, installId, m[1] ?? '', body);
    }
    if (route === '/app/staged-builds/status') {
      const ids = Array.isArray(body['publishIds']) ? (body['publishIds'] as string[]) : [];
      const mine = ids.map((id) => this.staged.get(id)).filter((s): s is Staged => s?.installId === installId);
      return this.#send(response, 200, {
        builds: mine.map((s) => s.state),
        unknown: ids.filter((id) => this.staged.get(id)?.installId !== installId),
      });
    }
    return this.#next === null ? false : this.#next(call);
  }

  #list(response: ServerResponse, body: Record<string, unknown>): true {
    const query = typeof body['query'] === 'string' ? body['query'].toLowerCase() : '';
    const names = Array.isArray(body['names']) ? (body['names'] as string[]) : null;
    const tools = this.tools
      .filter((tool) => names === null || names.includes(tool.name))
      .filter((tool) => `${tool.name} ${tool.description}`.toLowerCase().includes(query))
      .map((tool) => (names === null ? tool : { ...tool, inputSchema: { type: 'object' } }));
    return this.#send(response, 200, {
      organization: ORG,
      organizations: [ORG],
      writesAllowed: this.writesAllowed,
      tools,
      unknown: names === null ? [] : names.filter((name) => !this.tools.some((tool) => tool.name === name)),
    });
  }

  #call(response: ServerResponse, installId: string, body: Record<string, unknown>): true {
    const name = String(body['name']);
    const input = (body['input'] ?? {}) as Record<string, unknown>;
    const tool = this.tools.find((entry) => entry.name === name);
    if (tool === undefined)
      return this.#send(response, 200, {
        state: 'refused',
        tool: name,
        reason: 'unknown-tool',
        message: 'no such tool',
      });
    if (tool.kind === 'read')
      return this.#send(response, 200, {
        state: 'ran',
        tool: name,
        kind: 'read',
        organization: ORG,
        ok: true,
        result: JSON.stringify({ tasks: [{ id: 't1', title: 'Paint the fence' }], world: this.world.length }),
        truncated: false,
      });
    if (!this.writesAllowed)
      return this.#send(response, 200, { state: 'refused', tool: name, reason: 'writes-off', message: 'off' });
    const inputKey = `${installId}:${name}:${JSON.stringify(input)}`;
    const held = [...this.approvals.values()].find((approval) => approval.inputKey === inputKey);
    if (held !== undefined && held.state.outcome !== 'waiting' && !held.reAnswered) {
      held.reAnswered = true;
      if (held.state.outcome === 'approved')
        return this.#send(response, 200, {
          state: 'ran',
          tool: name,
          kind: 'write',
          organization: ORG,
          ok: held.state.ok === true,
          result: held.state.result ?? '',
          truncated: false,
        });
      return this.#send(response, 200, {
        state: 'decided',
        tool: name,
        organization: ORG,
        approvalId: held.approvalId,
        outcome: held.state.outcome,
      });
    }
    const approval = held?.state.outcome === 'waiting' ? held : this.#park(installId, name, inputKey, input);
    return this.#send(response, 200, {
      state: 'pending',
      tool: name,
      organization: ORG,
      approval: {
        approvalId: approval.approvalId,
        tool: name,
        area: tool.area ?? '',
        title: `Change ${String(Object.keys(input).length)} fields`,
        previewText: Object.entries(input)
          .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
          .join('\n'),
        preview: input,
        previewHash: approval.previewHash,
        organization: ORG,
        createdAt: approval.createdAt,
        expiresAt: new Date(Date.parse(approval.createdAt) + DAY).toISOString(),
        approveUrl: `http://127.0.0.1/mcp/approve/${approval.approvalId}`,
      },
    });
  }

  #park(installId: string, tool: string, inputKey: string, input: Readonly<Record<string, unknown>>): Approval {
    const approvalId = `appr_${randomUUID().slice(0, 8)}`;
    const approval: Approval = {
      approvalId,
      installId,
      tool,
      inputKey,
      input,
      previewHash: createHash('sha256').update(JSON.stringify(input)).digest('hex'),
      createdAt: new Date().toISOString(),
      state: {
        approvalId,
        outcome: 'waiting',
        decidedVia: null,
        decidedAt: null,
        ok: null,
        result: null,
        truncated: false,
      },
      reAnswered: false,
    };
    this.approvals.set(approvalId, approval);
    return approval;
  }

  #decideRoute(response: ServerResponse, installId: string, approvalId: string, body: Record<string, unknown>): true {
    const approval = this.approvals.get(approvalId);
    if (approval?.installId !== installId) return this.#refuse(response, 404, 'approval-not-found');
    if (approval.state.outcome !== 'waiting')
      return this.#refuse(response, 409, 'approval-closed', { outcome: approval.state.outcome });
    if (body['previewHash'] !== approval.previewHash) return this.#refuse(response, 409, 'preview-changed');
    const decision = body['decision'];
    if (decision !== 'approved' && decision !== 'rejected') return this.#refuse(response, 400, 'invalid-request');
    this.#decide(approval, decision, 'app');
    return this.#send(response, 200, approval.state);
  }

  #status(response: ServerResponse, installId: string, body: Record<string, unknown>): true {
    const ids = Array.isArray(body['approvalIds']) ? (body['approvalIds'] as string[]) : [];
    const mine = ids.map((id) => this.approvals.get(id)).filter((a): a is Approval => a?.installId === installId);
    return this.#send(response, 200, {
      approvals: mine.map((approval) => approval.state),
      unknown: ids.filter((id) => this.approvals.get(id)?.installId !== installId),
    });
  }

  async #deliverStaged(response: ServerResponse, installId: string, staged: Staged, transferId: string): Promise<true> {
    if (staged.installId !== installId) return this.#refuse(response, 404, 'no-such-publish');
    const transfer = this.#transfers.transfers.get(`${installId}:${transferId}`);
    if (transfer === undefined || (transfer.complete === null && transfer.completeFile === null))
      return this.#refuse(response, 409, 'unauthorized');
    const dir = path.join(this.#scratch, `staged-${staged.publishId}`);
    await mkdir(dir, { recursive: true });
    const archive = transfer.completeFile ?? path.join(dir, 'build.zip');
    if (transfer.complete !== null) await writeFile(archive, transfer.complete);
    await extractZip(
      archive,
      path.join(dir, 'site'),
      { maxEntries: 20_000, maxBytes: 512 * 1024 * 1024, maxRatio: 200 },
      () => true,
    );
    let files = 0;
    let bytes = 0;
    const walk = async (rel: string): Promise<void> => {
      for (const entry of await readdir(path.join(dir, 'site', rel), { withFileTypes: true })) {
        const child = path.join(rel, entry.name);
        if (entry.isDirectory()) await walk(child);
        else {
          files += 1;
          bytes += (await stat(path.join(dir, 'site', child))).size;
        }
      }
    };
    await walk('');
    staged.zipSha256 = transfer.sha256;
    const at = new Date();
    return this.#send(response, 200, {
      publishId: staged.publishId,
      state: 'staged',
      title: staged.title,
      organization: ORG,
      files,
      unpackedBytes: bytes,
      zipBytes: transfer.size,
      zipSha256: transfer.sha256,
      replaces: null,
      stagedAt: at.toISOString(),
      expiresAt: new Date(at.getTime() + DAY).toISOString(),
    });
  }

  #confirm(response: ServerResponse, installId: string, publishId: string, body: Record<string, unknown>): true {
    this.confirms.push(publishId);
    const staged = this.staged.get(publishId);
    if (staged?.installId !== installId) return this.#refuse(response, 404, 'no-such-publish');
    if (staged.state.state !== 'staged' || staged.zipSha256 === null)
      return this.#refuse(response, 409, 'publish-closed', { state: staged.state.state });
    if (body['zipSha256'] !== staged.zipSha256) return this.#refuse(response, 409, 'zip-mismatch');
    if (body['decision'] === 'publish') {
      const buildId = randomUUID();
      this.published.push(publishId);
      staged.state = {
        publishId,
        state: 'published',
        decidedVia: 'app',
        reason: null,
        build: { buildId, version: 1, url: `http://127.0.0.1/api/plugins/acme/p/${buildId}` },
      };
    } else {
      staged.state = { publishId, state: 'discarded', decidedVia: 'app', reason: null, build: null };
    }
    return this.#send(response, 200, staged.state);
  }
}
