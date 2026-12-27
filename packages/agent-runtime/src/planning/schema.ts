/** Hand-written Standard Schemas for the planning tools (the runtime depends on no validation library). */
import type { StandardResult, StandardSchemaV1 } from '@cuckcode/memory';
import type { PlanDocument, PlanFile, PlanLane, PlanStep } from './types.ts';
import { SCHEMA_VENDOR } from '../types.ts';

type Rec = Readonly<Record<string, unknown>>;
const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);

class Bad extends Error {}
const bad = (message: string): never => {
  throw new Bad(message);
};

const str = (value: unknown, label: string, max = 2000, min = 1): string =>
  typeof value === 'string' && value.trim().length >= min && value.length <= max
    ? value
    : bad(`${label}: text of ${String(min)} to ${String(max)} characters`);

const list = (value: unknown, label: string, max: number): readonly unknown[] =>
  Array.isArray(value) && value.length <= max
    ? (value as readonly unknown[])
    : bad(`${label}: a list of at most ${String(max)}`);

const strings = (value: unknown, label: string, max = 50): readonly string[] =>
  value === undefined ? [] : list(value, label, max).map((item, index) => str(item, `${label}[${String(index)}]`));

function file(value: unknown, label: string): PlanFile {
  if (!isRec(value)) return bad(`${label}: an object {path, isNew}`);
  return { path: str(value['path'], `${label}.path`, 500), isNew: value['isNew'] === true };
}

function step(value: unknown, index: number): PlanStep {
  const label = `steps[${String(index)}]`;
  if (!isRec(value)) return bad(`${label}: an object`);
  const estimate = value['estimate'];
  let parsed: PlanStep['estimate'] = null;
  if (estimate !== undefined && estimate !== null) {
    if (!isRec(estimate)) return bad(`${label}.estimate: an object {minutes, costUsd}`);
    const minutes = estimate['minutes'];
    const costUsd = estimate['costUsd'];
    if (typeof minutes !== 'number' || !(minutes >= 0) || typeof costUsd !== 'number' || !(costUsd >= 0)) {
      return bad(`${label}.estimate: minutes and costUsd are numbers from 0`);
    }
    parsed = { minutes, costUsd, label: 'estimate' };
  }
  const laneId = value['laneId'];
  return {
    id: str(value['id'], `${label}.id`, 40),
    title: str(value['title'], `${label}.title`, 300),
    files: list(value['files'] ?? [], `${label}.files`, 100).map((item, i) =>
      file(item, `${label}.files[${String(i)}]`),
    ),
    reuses: strings(value['reuses'], `${label}.reuses`),
    // An empty check is parsed, not refused here: the critic names it as a problem the planner can fix.
    check: typeof value['check'] === 'string' ? value['check'] : '',
    laneId: typeof laneId === 'string' && laneId !== '' ? laneId : null,
    estimate: parsed,
  };
}

function lane(value: unknown, index: number): PlanLane {
  const label = `lanes[${String(index)}]`;
  if (!isRec(value)) return bad(`${label}: an object`);
  const machine = value['machine'];
  return {
    id: str(value['id'], `${label}.id`, 40),
    stepIds: strings(value['stepIds'], `${label}.stepIds`, 100),
    machine: typeof machine === 'string' && machine !== '' ? machine : null,
  };
}

export function parsePlanDocument(value: unknown): PlanDocument {
  if (!isRec(value)) return bad('expected an object');
  const decisions = list(value['decisions'] ?? [], 'decisions', 50).map((item, index) => {
    if (!isRec(item)) return bad(`decisions[${String(index)}]: {text, reason}`);
    return { text: str(item['text'], 'decision text'), reason: str(item['reason'], 'decision reason') };
  });
  return {
    title: str(value['title'], 'title', 200),
    context: str(value['context'], 'context', 8000),
    decisions,
    steps: list(value['steps'], 'steps', 200).map(step),
    lanes: list(value['lanes'] ?? [], 'lanes', 50).map(lane),
    risks: strings(value['risks'], 'risks'),
    assumptions: strings(value['assumptions'], 'assumptions'),
    knownUnknowns: strings(value['knownUnknowns'], 'knownUnknowns'),
  };
}

/** A Standard Schema over a parser that throws `Bad`. */
export function schemaOf<T>(parse: (value: unknown) => T): StandardSchemaV1<T> {
  return {
    '~standard': {
      version: 1,
      vendor: SCHEMA_VENDOR,
      validate(value: unknown): StandardResult<T> {
        try {
          return { value: parse(value) };
        } catch (error) {
          if (error instanceof Bad) return { issues: [{ message: error.message }] };
          throw error;
        }
      },
    },
  };
}

export { bad, isRec, list, str, strings };
