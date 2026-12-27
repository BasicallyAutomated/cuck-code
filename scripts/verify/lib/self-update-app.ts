/**
 * verify-self-update's view of the proof APP (./self-update-site.ts runs it): its engine API on loopback with the
 * launch token, the person's press key (the line its window reads, from the container's log), and a session's TURN
 * driven by a scripted model (tests/e2e/code.agent-real.vendor.ts) that asks for a deploy and then steps, one
 * journaled command per step, until it has read what became of the deploy:
 *
 *   [S:<tag>] deploy <commit>   request_deploy, then `echo <n> >> steps-<tag>.log; sleep 2` per step (n: the step's
 *                               number in the turn, so a lost or repeated step shows in the file), then a last text
 *                               once a `[deploy] …` outcome is in what it reads
 *   [E:<tag>] deploy <commit>   request_deploy, then the turn ends at once (a card accepted later still deploys)
 *   [C:<tag>] deploy <commit>   request_deploy, then waits (`sleep 5` steps, about a minute) and ends: a card answered
 *                               while its turn is still open
 *   [N:<tag>] hello             one text answer (a new turn)
 */
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { startStandInVendor, type StandInVendor, type VendorTurn } from '../../../tests/e2e/code.agent-real.vendor.ts';
import { docker, sleep, until, type SiteSettings } from './self-update-site.ts';

/**
 * The app's own constants this driver speaks (the person's press header, the local person, the environment's OpenAI
 * account). They are spelled here because the app's modules that define them pull in its browser and server trees;
 * tests/node/self-update/proof-app.test.ts checks each one against its definition.
 */
export const PRESS_HEADER = 'x-cuck-person-press';
export const LOCAL_PERSON = '00000000-0000-4000-8000-000000000001';
export const ENV_OPENAI_ACCOUNT = '00000000-0000-4000-8000-00000000e003';

/** What the driver reads of an approval (src/api/contract › ApprovalRequest). */
export interface ApprovalRequest {
  readonly id: string;
  readonly tool: string;
  readonly title: string;
  readonly status: string;
  readonly argsHash: string;
  readonly args: unknown;
  readonly meta: unknown;
  readonly requester: { readonly id: string };
  readonly preview: unknown;
  readonly fields?: { readonly properties: Readonly<Record<string, unknown>> } | null;
}
interface CursorPage<T> {
  readonly data: readonly T[];
}

export const OUTCOME =
  /\[deploy\] (cc-[0-9a-f]{12}) → (cc-[0-9a-f]{12}): (live|rolled back|stopped before changing anything|needs a person)/;

/**
 * Everything the turn's model has read since its own person message (`[X:<tag>] …`): the deploy's notes may arrive
 * as person-side messages of their own, so the last person message alone is not the turn's.
 */
export function turnOf(
  turn: VendorTurn,
): { kind: string; tag: string; commit: string; steps: number; text: string } | null {
  const start = turn.messages.findIndex((m) => m.role === 'user' && /^\[[SECN]:[a-z0-9-]+\]/.test(m.text));
  if (start < 0) return null;
  const head = /^\[([SECN]):([a-z0-9-]+)\](?: deploy ([0-9a-f]{40}))?/.exec(turn.messages[start]?.text ?? '');
  // A note delivered at a step boundary rides in a person-side message, the turn's opening one included (after a
  // resume the runtime sends that message again with the note after the person's words).
  const since = turn.messages.slice(start);
  return {
    kind: head?.[1] ?? '',
    tag: head?.[2] ?? '',
    commit: head?.[3] ?? '',
    steps: since.filter((m) => m.role === 'tool').length,
    // Not the system text: it carries the project's memory, which may quote another session's outcome.
    text: since.map((m) => m.text).join('\n'),
  };
}

export const textOf = (turn: VendorTurn): string =>
  turnOf(turn)?.text ?? [turn.prompt, turn.system, ...turn.resultTexts].join('\n');

/** Turns the verify is done with: their model ends them at its next call (a turn that never heard its outcome). */
export const finishedTags = new Set<string>();

/** The scripted model of every proof turn (see the file's comment). */
export function proofModel(targetId: string) {
  return (turn: VendorTurn) => {
    const mine = turnOf(turn);
    if (mine === null) return { text: 'not a proof turn' };
    const { kind, tag, commit, steps } = mine;
    if (kind === 'N') return { text: `a new turn ran (${tag})` };
    if (finishedTags.has(tag)) return { text: 'the verify is done with this turn' };
    if (steps === 0)
      return {
        calls: [
          { name: 'request_deploy', args: { target_id: targetId, version: commit, why: `verify-self-update ${tag}` } },
        ],
      };
    if (kind === 'E') return { text: 'asked; this turn ends now' };
    if (kind === 'C')
      return steps < 14 ? { calls: [{ name: 'run_command', args: { command: 'sleep 5' } }] } : { text: 'done waiting' };
    const outcome = OUTCOME.exec(mine.text);
    if (outcome !== null) return { text: `Heard: ${outcome[0]}` };
    if (steps > 900) return { text: 'gave up waiting for the outcome' };
    return {
      calls: [
        {
          name: 'run_command',
          args: { command: `echo "${String(steps)} $(date +%s%3N)" >> steps-${tag}.log && sleep 2` },
        },
      ],
    };
  };
}

/** The tag of the proof turn a model call belongs to, or null. */
export const tagOfTurn = (turn: VendorTurn): string | null => turnOf(turn)?.tag ?? null;

export const startProofVendor = (targetId: string): Promise<StandInVendor> => startStandInVendor(proofModel(targetId));

export interface Answer {
  readonly status: number;
  readonly json: unknown;
}

/** The app's engine API on loopback (the launch token), and the person's press key when a call is the person's. */
export class ProofApp {
  private readonly s: SiteSettings;
  readonly token: string;
  constructor(s: SiteSettings, token: string) {
    this.s = s;
    this.token = token;
  }

  private press = { container: '', key: '' };

  /** The press key the running container printed for its window (read once per container). */
  private pressKey(): string {
    const name = `${this.s.project}-${this.s.service}`;
    const container = docker('inspect', '-f', '{{.Id}}', name).trim();
    if (this.press.container !== container || this.press.key === '') {
      const log = docker('logs', name);
      this.press = { container, key: [...log.matchAll(/^engine-press key=([0-9a-f]+)\s*$/gm)].at(-1)?.[1] ?? '' };
    }
    return this.press.key;
  }

  /** The running container's log lines from the app's own logger (pino JSON: time in ms, msg). */
  logLines(): { readonly time: number; readonly msg: string }[] {
    const out: { time: number; msg: string }[] = [];
    for (const line of docker('logs', `${this.s.project}-${this.s.service}`).split('\n')) {
      if (!line.startsWith('{')) continue;
      try {
        const entry = JSON.parse(line) as { time?: number; msg?: string };
        if (
          typeof entry.time === 'number' &&
          typeof entry.msg === 'string' &&
          !entry.msg.endsWith(' request') &&
          entry.msg !== 'request completed'
        )
          out.push({ time: entry.time, msg: entry.msg });
      } catch {
        // not a log entry
      }
    }
    return out;
  }

  async call(method: string, route: string, body?: unknown, options: { press?: boolean } = {}): Promise<Answer> {
    const response = await fetch(`http://127.0.0.1:${String(this.s.ports.engine)}${route}`, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        ...(options.press === true ? { [PRESS_HEADER]: this.pressKey() } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    });
    const raw = await response.text();
    let json: unknown = raw;
    try {
      json = raw === '' ? null : JSON.parse(raw);
    } catch {
      // not JSON: kept as text
    }
    return { status: response.status, json };
  }

  async ok<T>(method: string, route: string, body?: unknown): Promise<T> {
    const answer = await this.call(method, route, body);
    if (answer.status !== 200 && answer.status !== 201)
      throw new Error(`${method} ${route}: ${String(answer.status)} ${JSON.stringify(answer.json).slice(0, 400)}`);
    return answer.json as T;
  }

  /** Waits until the engine answers (a new container is up). */
  ready(ms = 180_000): Promise<true> {
    return until(
      'the app to answer',
      async () => ((await this.call('GET', '/v1/deploys/status')).status === 200 ? true : null),
      ms,
    );
  }

  async held(): Promise<boolean | null> {
    const answer = await this.call('GET', '/v1/deploys/status').catch(() => null);
    if (answer?.status !== 200) return null;
    return (answer.json as { sessionsHeld?: boolean }).sessionsHeld === true;
  }

  async openSession(projectId: string, permissionMode = 'acceptEdits'): Promise<string> {
    const session = await this.ok<{ id: string }>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode,
    });
    return session.id;
  }

  /** Sends a message as the page does and does not read the reply. Answers the HTTP status (0: no answer). */
  async send(sessionId: string, content: string): Promise<number> {
    const controller = new AbortController();
    const response = await fetch(
      `http://127.0.0.1:${String(this.s.ports.engine)}/v1/code/sessions/${sessionId}/messages`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ clientMessageId: randomUUID(), assistantClientMessageId: randomUUID(), content }),
        signal: controller.signal,
      },
    ).catch(() => null);
    if (response === null) return 0;
    const status = response.status;
    // The reply streams on: the page goes away, the turn goes on (it runs in the engine, not in this request).
    setTimeout(() => {
      controller.abort();
    }, 3000).unref();
    void response.body?.cancel().catch(() => undefined);
    return status;
  }

  async cards(): Promise<ApprovalRequest[]> {
    const page = (await this.ok<CursorPage<ApprovalRequest>>('GET', '/v1/approvals?limit=100&state=all')).data;
    return [...page].filter((a) => a.tool === 'request_deploy');
  }

  /** The deploy card a session filed for `build`, once it is there. */
  async cardFor(build: string, sessionId: string, ms = 120_000): Promise<ApprovalRequest> {
    return until(
      `the deploy card for ${build}`,
      async () =>
        (await this.cards()).find((a) => a.title.includes(build) && a.requester.id === `session:${sessionId}`) ?? null,
      ms,
    );
  }

  /** The person's answer on the card, with the code they typed when the card asks for one. */
  decide(card: ApprovalRequest, actionId: 'approve' | 'reject', code: string | null): Promise<Answer> {
    return this.call(
      'POST',
      `/v1/approvals/${card.id}/decision`,
      {
        actionId,
        argsHash: card.argsHash,
        ...(code === null ? {} : { editedArgs: { ...(card.args as object), code } }),
      },
      { press: true },
    );
  }

  /** The person at the approvals centre: allows each command prompt a turn files (never a deploy card). */
  allowPrompts(): { stop(): void } {
    const state = { stopped: false };
    void (async () => {
      while (!state.stopped) {
        const page = (await this.call('GET', '/v1/approvals?state=pending&limit=50').catch(() => null))?.json as
          CursorPage<ApprovalRequest> | undefined;
        for (const prompt of (page?.data ?? []).filter(
          (each) => typeof (each.meta as { permissionRequestId?: unknown } | null)?.permissionRequestId === 'string',
        ))
          await this.call(
            'POST',
            `/v1/approvals/${prompt.id}/decision`,
            { actionId: 'allow_once', argsHash: prompt.argsHash },
            { press: true },
          ).catch(() => undefined);
        await sleep(300);
      }
    })();
    return {
      stop() {
        state.stopped = true;
      },
    };
  }

  /** A session's whole transcript, as text (its parts' JSON). */
  async transcript(sessionId: string): Promise<string> {
    return JSON.stringify(
      (await this.ok<CursorPage<unknown>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=500`)).data,
    );
  }
}

/** The steps a turn wrote, in order: each one's number and when it started (`steps-<tag>.log` in its project). */
export function stepsOf(s: SiteSettings, tag: string): { readonly n: number; readonly at: number }[] {
  const want = `steps-${tag}.log`;
  const find = (dir: string, depth: number): string | null => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return null;
    }
    if (names.includes(want)) return path.join(dir, want);
    if (depth === 0) return null;
    for (const name of names) {
      const sub = path.join(dir, name);
      try {
        if (!statSync(sub).isDirectory()) continue;
      } catch {
        continue;
      }
      const hit = find(sub, depth - 1);
      if (hit !== null) return hit;
    }
    return null;
  };
  const file = find(path.join(s.dataDir, 'projects'), 4);
  if (file === null) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => {
      const [n = '', at = ''] = l.trim().split(/\s+/);
      return { n: Number(n), at: Number(at) };
    });
}

/** Every step once, in order: 1, 2, …, n (pure). */
export function exactlyOnce(steps: readonly number[]): string | null {
  for (let i = 0; i < steps.length; i += 1)
    if (steps[i] !== i + 1)
      return `step ${String(i + 1)} is ${String(steps[i])} (${steps.slice(Math.max(0, i - 3), i + 3).join(',')})`;
  return null;
}

export type { StandInVendor };
