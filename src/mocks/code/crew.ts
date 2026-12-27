/**
 * The mock agent's crew (A2.7): the `crew` scenario ("split this across subagents") starts six nested subagents the
 * way the real runtime crew does, and the Code tab reads them through the same transport a server session uses —
 * `listCodeSubagents`, `code.crew` realtime events, `actOnCodeSubagent` from a crew card, and each subagent's own
 * transcript through `listCodeSessionMessages`. The tree, every line of text and every timing is data in
 * ./script.ts (`AGENT_SCRIPT.crew`); this file is the small state machine that holds it, ./crew-turn.ts the turn that
 * plays it.
 *
 * Root → Survey (→ Map the server → Read the routes) and Parser (→ Tokens → Edit the parser, which asks the person in
 * the parent). Pause holds a subagent before it finishes; stop ends it and every subagent below it.
 *
 * Parent by request (A5.63, ./parent-turn.ts): a member started with a `worker` is one its parent named or escalated
 * to; `followUp` is the parent's next round to the same worker, and the list carries the session's savings line
 * (`workerSpend`), the workers' tokens priced at the parent's model (`MockCrewDeps.parent`).
 */
import type {
  ActOnCodeSubagentRequest,
  Message,
  SubagentList,
  SubagentNode,
  SubagentRoleName,
  SubagentStatus,
  SubagentWorker,
  WorkerSpendSummary,
} from '../../api/contract/index.ts';
import { CODE_AUTHOR_IDS } from '../code.mock.ts';

interface Member {
  node: SubagentNode;
  ownCostUsd: number;
  readonly messages: Message[];
  /** Resolves a finish waiting while it is paused. */
  resume: (() => void) | null;
}

export interface MockCrewDeps {
  readonly now: () => string;
  readonly newId: () => string;
  /** Every change: the whole list (the workspace pushes it as `code.crew`). */
  readonly changed: (list: SubagentList) => void;
  /** The concurrency cap the bar shows ("6 of 6 allowed"). */
  readonly allowed: number | null;
  /** The parent's model and its price per million tokens, for the parent-alone estimate (parent by request). */
  readonly parent?: MockParentPrice;
}

export interface MockParentPrice {
  readonly modelId: string;
  readonly inputUsdPerMillion: number;
  readonly outputUsdPerMillion: number;
}

export interface MockSubagentStart {
  readonly parentId: string | null;
  readonly role: SubagentRoleName;
  readonly title: string;
  readonly task: string;
  readonly modelId: string;
  readonly modelReason: string;
  /** Parent by request: the model its parent named (or escalated to), its first round's tokens. */
  readonly worker?: SubagentWorker;
}

const ENDED: ReadonlySet<SubagentStatus> = new Set(['done', 'failed', 'stopped']);

export class MockCrew {
  readonly #deps: MockCrewDeps;
  readonly #members = new Map<string, Member>();

  constructor(deps: MockCrewDeps) {
    this.#deps = deps;
  }

  #emit(): void {
    this.#deps.changed(this.list());
  }

  #member(subagentId: string): Member | undefined {
    return this.#members.get(subagentId);
  }

  #children(subagentId: string): Member[] {
    return [...this.#members.values()].filter((member) => member.node.parentId === subagentId);
  }

  #subtreeCost(member: Member): number {
    return this.#children(member.node.subagentId).reduce(
      (sum, child) => sum + this.#subtreeCost(child),
      member.ownCostUsd,
    );
  }

  list(): SubagentList {
    return {
      data: [...this.#members.values()].map((member) => ({ ...member.node, costUsd: this.#subtreeCost(member) })),
      allowed: this.#deps.allowed,
      workerSpend: this.#workerSpend(),
    };
  }

  /** What the named workers spent, against their tokens priced at the parent's model; null with no worker. */
  #workerSpend(): WorkerSpendSummary | null {
    const workers = [...this.#members.values()].filter((member) => member.node.worker !== null);
    if (workers.length === 0) return null;
    const parent = this.#deps.parent ?? null;
    const tokens = workers.reduce(
      (sum, member) => ({
        input: sum.input + (member.node.worker?.tokens.input ?? 0),
        output: sum.output + (member.node.worker?.tokens.output ?? 0),
      }),
      { input: 0, output: 0 },
    );
    return {
      workers: workers.length,
      workerCostUsd: workers.reduce((sum, member) => sum + member.ownCostUsd, 0),
      unpricedCalls: 0,
      parentModelId: parent?.modelId ?? null,
      parentAloneUsd:
        parent === null
          ? null
          : (tokens.input * parent.inputUsdPerMillion + tokens.output * parent.outputUsdPerMillion) / 1_000_000,
    };
  }

  /**
   * The parent's next round to the same worker (parent by request): its context kept, `rounds` one more, its tokens
   * grown by this round's, working again. Ignored for a running or unknown subagent.
   */
  followUp(subagentId: string, message: string, tokens: { readonly input: number; readonly output: number }): void {
    const member = this.#member(subagentId);
    const worker = member?.node.worker ?? null;
    if (member === undefined || worker === null || !ENDED.has(member.node.status)) return;
    member.node = {
      ...member.node,
      status: 'working',
      endedAt: null,
      worker: {
        ...worker,
        rounds: worker.rounds + 1,
        tokens: { input: worker.tokens.input + tokens.input, output: worker.tokens.output + tokens.output },
      },
    };
    this.#message(member, 'user', message);
    this.#emit();
  }

  has(subagentId: string): boolean {
    return this.#members.has(subagentId);
  }

  messages(subagentId: string): readonly Message[] {
    return this.#member(subagentId)?.messages ?? [];
  }

  #message(member: Member, role: 'user' | 'assistant', content: string): void {
    member.messages.push({
      id: this.#deps.newId(),
      conversationId: member.node.subagentId,
      role,
      content,
      status: 'complete',
      position: member.messages.length + 1,
      createdAt: this.#deps.now(),
      author: { kind: role, id: role === 'user' ? CODE_AUTHOR_IDS.user : CODE_AUTHOR_IDS.assistant },
    });
  }

  start(start: MockSubagentStart): SubagentNode {
    const id = this.#deps.newId();
    const node: SubagentNode = {
      subagentId: id,
      sessionId: id,
      parentId: start.parentId,
      role: start.role,
      title: start.title,
      mode: 'ask',
      modelId: start.modelId,
      modelReason: start.modelReason,
      status: 'working',
      doingNow: null,
      progress: null,
      queuePosition: null,
      machineId: null,
      costUsd: 0,
      startedAt: this.#deps.now(),
      endedAt: null,
      supervisor: null,
      paused: false,
      checks: null,
      worker: start.worker ?? null,
    };
    const member: Member = { node, ownCostUsd: 0, messages: [], resume: null };
    this.#members.set(id, member);
    this.#message(member, 'user', start.task);
    this.#emit();
    return node;
  }

  /** A live change to one subagent (its doing-now line, its status, its spend so far). */
  update(subagentId: string, patch: Partial<Pick<SubagentNode, 'doingNow' | 'status'>>, costUsd = 0): void {
    const member = this.#member(subagentId);
    if (member === undefined || ENDED.has(member.node.status)) return;
    member.node = { ...member.node, ...patch };
    member.ownCostUsd += costUsd;
    this.#emit();
  }

  ended(subagentId: string): boolean {
    const member = this.#member(subagentId);
    return member === undefined || ENDED.has(member.node.status);
  }

  /** Finishes one (after a pause is lifted): its final words go into its transcript. Answers how it ended. */
  async finish(
    subagentId: string,
    status: 'done' | 'failed',
    summary: string,
    costUsd: number,
    signal: AbortSignal,
  ): Promise<SubagentStatus> {
    const member = this.#member(subagentId);
    if (member === undefined) return 'stopped';
    while (member.node.paused && !ENDED.has(member.node.status) && !signal.aborted) {
      await new Promise<void>((resolve) => {
        member.resume = resolve;
        signal.addEventListener(
          'abort',
          () => {
            resolve();
          },
          { once: true },
        );
      });
      member.resume = null;
    }
    if (ENDED.has(member.node.status)) return member.node.status;
    member.ownCostUsd += costUsd;
    member.node = { ...member.node, status, doingNow: null, endedAt: this.#deps.now() };
    this.#message(member, 'assistant', summary);
    this.#emit();
    return status;
  }

  /** A crew card's pause, resume or stop. Stopping one stops every subagent below it. */
  act(subagentId: string, op: ActOnCodeSubagentRequest['op']): SubagentNode | null {
    const member = this.#member(subagentId);
    if (member === undefined) return null;
    if (op === 'stop') this.#stop(member);
    else if (!ENDED.has(member.node.status)) {
      member.node = { ...member.node, paused: op === 'pause' };
      if (op === 'resume') member.resume?.();
    }
    this.#emit();
    return this.list().data.find((node) => node.subagentId === subagentId) ?? null;
  }

  #stop(member: Member): void {
    if (!ENDED.has(member.node.status)) {
      member.node = { ...member.node, status: 'stopped', doingNow: null, paused: false, endedAt: this.#deps.now() };
      member.resume?.();
    }
    for (const child of this.#children(member.node.subagentId)) this.#stop(child);
  }

  /** The turn ended (stopped, failed): whatever still runs stops with it. */
  stopAll(): void {
    let changed = false;
    for (const member of this.#members.values()) {
      if (ENDED.has(member.node.status)) continue;
      this.#stop(member);
      changed = true;
    }
    if (changed) this.#emit();
  }
}
