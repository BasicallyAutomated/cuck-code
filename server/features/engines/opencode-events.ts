/**
 * OpenCode's server events (`opencode serve`, `GET /event`, server-sent `data:` lines of `{type, properties}`) as the
 * runtime's engine events. Pure. Only the session the run opened is read; every other session's events are skipped.
 *
 *  - `message.part.updated`: a text or reasoning part (with `delta`, or the whole text so far) or a tool part with its
 *    state;
 *  - `message.updated`: an assistant message; once it is completed its `cost` and `tokens` are the cost it reports
 *    (`more` while it ended asking for tools: another call follows), and its `error` ends the run failed;
 *  - `permission.updated` (older) / `permission.asked` (newer): a permission prompt, answered on
 *    `POST /session/:id/permissions/:permissionID`;
 *  - `session.error`: kept, so a run that then exits says why.
 *
 * Checked against the stand-in's fixtures (./testing); the real binary is checked when A4b.3 ships it.
 */
import type { EngineEvent } from '@cuckcode/agent-runtime';
import { targetOf } from './process.ts';

type Props = Record<string, unknown>;
const obj = (value: unknown): Props => (typeof value === 'object' && value !== null ? (value as Props) : {});
const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

export class OpenCodeEventMapper {
  readonly #textSeen = new Map<string, number>();
  readonly #toolState = new Map<string, string>();
  readonly #costed = new Set<string>();
  lastError: string | null = null;

  private readonly sessionId: string;
  private readonly scrub: (text: string) => string;

  constructor(sessionId: string, scrub: (text: string) => string) {
    this.sessionId = sessionId;
    this.scrub = scrub;
  }

  /** One `data:` payload (already JSON-parsed) to events. */
  map(event: unknown): EngineEvent[] {
    const e = obj(event);
    const type = str(e['type']);
    const p = obj(e['properties']);
    switch (type) {
      case 'message.part.updated':
        return this.#part(obj(p['part']), str(p['delta']));
      case 'message.updated':
        return this.#message(obj(p['info']));
      case 'permission.updated':
      case 'permission.asked':
        return this.#permission(p);
      case 'session.error':
        if (str(p['sessionID']) === this.sessionId) this.lastError = this.scrub(JSON.stringify(p['error'] ?? null));
        return [];
      default:
        return [];
    }
  }

  #part(part: Props, delta: string | null): EngineEvent[] {
    if (str(part['sessionID']) !== this.sessionId) return [];
    const id = str(part['id']) ?? '';
    if (part['type'] === 'text') {
      const text = str(part['text']) ?? '';
      const seen = this.#textSeen.get(id) ?? 0;
      const piece = delta ?? text.slice(seen);
      this.#textSeen.set(id, delta === null ? text.length : seen + delta.length);
      return piece === '' ? [] : [{ type: 'text.delta', text: this.scrub(piece) }];
    }
    if (part['type'] === 'reasoning') {
      const text = str(part['text']) ?? '';
      const seen = this.#textSeen.get(id) ?? 0;
      const piece = delta ?? text.slice(seen);
      this.#textSeen.set(id, delta === null ? text.length : seen + delta.length);
      return piece === '' ? [] : [{ type: 'thinking.delta', text: this.scrub(piece) }];
    }
    if (part['type'] === 'tool') {
      const state = obj(part['state']);
      const status = str(state['status']) ?? 'pending';
      const before = this.#toolState.get(id);
      if (before === status) return [];
      this.#toolState.set(id, status);
      const name = str(part['tool']) ?? 'tool';
      const target = this.scrub(targetOf(state['input']));
      if (status === 'completed') return [{ type: 'tool', name, target, ok: true }];
      if (status === 'error') return [{ type: 'tool', name, target, ok: false }];
      return before === undefined ? [{ type: 'tool', name, target, ok: null }] : [];
    }
    return [];
  }

  #message(info: Props): EngineEvent[] {
    if (str(info['sessionID']) !== this.sessionId || info['role'] !== 'assistant') return [];
    const id = str(info['id']) ?? '';
    const completed = num(obj(info['time'])['completed']);
    if (completed === null || this.#costed.has(id)) return [];
    this.#costed.add(id);
    const tokens = obj(info['tokens']);
    const provider = str(info['providerID']);
    const model = str(info['modelID']);
    // One assistant message per model call: a call that ended asking for tools is followed by the next one, so the
    // answer is not over yet (a one-turn run holds for the message that ends otherwise).
    const failed = obj(info['error']);
    const said = str(obj(failed['data'])['message']) ?? str(failed['message']) ?? str(failed['name']);
    // A failed call's cost is still recorded first, and the run's end then says why (not an answer that is over).
    const more = info['finish'] === 'tool-calls' || said !== null;
    return [
      {
        type: 'cost',
        ...(more ? { more: true } : {}),
        costUsd: num(info['cost']),
        inputTokens: whole(tokens['input']),
        outputTokens: whole(tokens['output']),
        cacheReadTokens: whole(obj(tokens['cache'])['read']),
        cacheWriteTokens: whole(obj(tokens['cache'])['write']),
        modelId: model === null ? null : provider === null ? model : `${provider}/${model}`,
      },
      // The call failed (its key refused, its model unknown): the run ends saying why, never as an empty answer.
      ...(said === null ? [] : [{ type: 'ended' as const, reason: 'failed' as const, error: this.scrub(said) }]),
    ];
  }

  #permission(p: Props): EngineEvent[] {
    if (str(p['sessionID']) !== this.sessionId) return [];
    const requestId = str(p['id']);
    if (requestId === null) return [];
    const pattern = p['pattern'];
    const target = Array.isArray(pattern) ? pattern.filter((x) => typeof x === 'string').join(' ') : str(pattern);
    return [
      {
        type: 'permission',
        requestId,
        tool: str(p['type']) ?? str(p['permission']) ?? 'tool',
        target: this.scrub((target ?? str(p['title']) ?? '').split('\n')[0] ?? ''),
      },
    ];
  }
}

const whole = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;

/** Splits a server-sent-events body into its `data:` payloads (one event per blank-line-separated block). */
export class SseReader {
  #buffer = '';

  feed(chunk: string, onData: (data: string) => void): void {
    this.#buffer += chunk.replace(/\r\n/g, '\n');
    let at = this.#buffer.indexOf('\n\n');
    while (at !== -1) {
      const block = this.#buffer.slice(0, at);
      this.#buffer = this.#buffer.slice(at + 2);
      const data = block
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n');
      if (data !== '') onData(data);
      at = this.#buffer.indexOf('\n\n');
    }
  }
}
