/**
 * A message's parts by type, worked out once per parts array. A message's parts are never changed in place (a change
 * is a new array, ./agent.ts), so the answer for an array holds for as long as the array lives.
 *
 * Why (2026-11-30, the owner in a long chat): the agent panel and the
 * controller asked a long transcript on every render and on every stream event, each time a pass over every part of every loaded message. A
 * history of hundreds of calls per reply made each render of the panel 250-350 ms of main thread at 6x CPU, and the
 * panel renders whenever the workspace changes (another agent's edit, its diagnostics). Here each question is a
 * lookup for every message that did not change.
 */
import type { AgentPart, Message, MessagePart } from '../../../api/contract/index.ts';
import { isAgentPartType } from '../../../api/contract/index.ts';

type PartType = MessagePart['type'];
export type PartOfType<T extends PartType> = Extract<MessagePart, { readonly type: T }>;

interface PartIndex {
  /** The parts the agent draws as cards (`isAgentPartType`), in order. */
  readonly agent: readonly AgentPart[];
  /** Every part by its type, in order. */
  readonly byType: ReadonlyMap<PartType, readonly MessagePart[]>;
}

const NONE: PartIndex = { agent: [], byType: new Map() };
const EMPTY: readonly never[] = [];
const indexes = new WeakMap<readonly MessagePart[], PartIndex>();

function build(parts: readonly MessagePart[]): PartIndex {
  const agent: AgentPart[] = [];
  const byType = new Map<PartType, MessagePart[]>();
  for (const part of parts) {
    if (isAgentPartType(part.type)) agent.push(part as AgentPart);
    const same = byType.get(part.type);
    if (same === undefined) byType.set(part.type, [part]);
    else same.push(part);
  }
  return { agent, byType };
}

function indexOf(message: Message): PartIndex {
  const parts = message.parts;
  if (parts === undefined || parts.length === 0) return NONE;
  let index = indexes.get(parts);
  if (index === undefined) {
    index = build(parts);
    indexes.set(parts, index);
  }
  return index;
}

/** The message's agent parts (its cards), in order. The same array while its parts are the same: never change it. */
export function indexedAgentParts(message: Message): readonly AgentPart[] {
  return indexOf(message).agent;
}

/** The message's parts of one type, in order (empty: none). The same array while its parts are the same. */
export function partsOfType<T extends PartType>(message: Message, type: T): readonly PartOfType<T>[] {
  return (indexOf(message).byType.get(type) ?? EMPTY) as readonly PartOfType<T>[];
}

/** Whether the message has a part of this type. */
export function hasPartOfType(message: Message, type: PartType): boolean {
  return indexOf(message).byType.has(type);
}
