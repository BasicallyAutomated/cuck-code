/**
 * The co-edit tools' inputs (./index.ts): flat objects through the folder kit's `objectInput`, plus the rules a flat
 * schema cannot say (an excerpt OR a range, oldText OR a range, one of four `then`s, a message to commit).
 */
import type { StandardResult, StandardSchemaV1 } from '@cuckcode/memory';
import type { JsonSchema } from '../../ports.ts';
import { objectInput, type ObjectOf } from '../agents/extension.ts';

const MAX_TEXT = 200_000;
const MAX_OFFSET = 50_000_000;

const path = { type: 'string', max: 1000, description: 'The file, relative to the project root.' } as const;
const revision = {
  type: 'integer',
  min: 0,
  max: 1_000_000_000,
  description: 'The revision your offsets were read at.',
} as const;
const offset = (description: string) => ({ type: 'integer', min: 0, max: MAX_OFFSET, description }) as const;

/** Adds the cross-field rules to a flat schema (the JSON Schema stays the flat one). */
function refined<T>(
  base: { readonly schema: StandardSchemaV1<T>; readonly json: JsonSchema },
  rule: (value: T) => string | null,
): { readonly schema: StandardSchemaV1<T>; readonly json: JsonSchema } {
  return {
    json: base.json,
    schema: {
      '~standard': {
        ...base.schema['~standard'],
        validate(value: unknown): StandardResult<T> {
          const result = base.schema['~standard'].validate(value) as StandardResult<T>;
          if ('issues' in result && result.issues !== undefined) return result;
          const problem = rule((result as { readonly value: T }).value);
          return problem === null ? result : { issues: [{ message: problem }] };
        },
      },
    },
  };
}

const has = (value: unknown): boolean => value !== undefined;

export const openInput = objectInput({ path }, ['path']);

const claimFields = {
  path,
  excerpt: {
    type: 'string',
    min: 0,
    max: 20_000,
    description: 'Text that occurs once in the file now: the region to claim (empty only on an empty file).',
  },
  revision,
  start: offset('First character of the region (in that revision).'),
  end: offset('One past its last character.'),
  ttlSeconds: { type: 'integer', min: 1, max: 900, description: 'How long the claim lasts unused (default 120).' },
  note: { type: 'string', max: 200, description: 'What you are changing, for the other agents.' },
} as const;
export type CoEditClaimArgs = ObjectOf<typeof claimFields, 'path'>;
export const claimInput = refined(objectInput(claimFields, ['path']), (args: CoEditClaimArgs) => {
  const range = has(args.revision) && has(args.start) && has(args.end);
  if (has(args.excerpt) === range) return 'give an excerpt, or revision, start and end';
  if (range && (args.end ?? 0) < (args.start ?? 0)) return 'end comes after start';
  return null;
});

const editFields = {
  path,
  claimId: { type: 'string', max: 100, description: 'Your claim the change is inside.' },
  oldText: {
    type: 'string',
    min: 0,
    max: MAX_TEXT,
    description: 'Text inside that claim, once, to replace (empty only on an empty file: newText becomes its content).',
  },
  newText: { type: 'string', min: 0, max: MAX_TEXT, description: 'What replaces it (empty deletes it).' },
  revision,
  from: offset('Start of the range to replace, in that revision.'),
  to: offset('End of the range.'),
  insert: { type: 'string', min: 0, max: MAX_TEXT, description: 'What replaces the range.' },
} as const;
export type CoEditEditArgs = ObjectOf<typeof editFields, 'path'>;
export const editInput = refined(objectInput(editFields, ['path']), (args: CoEditEditArgs) => {
  const byText = has(args.claimId) && has(args.oldText) && has(args.newText);
  const byRange = has(args.revision) && has(args.from) && has(args.to) && has(args.insert);
  if (byText === byRange) return 'give claimId, oldText and newText, or revision, from, to and insert';
  if (byRange && (args.to ?? 0) < (args.from ?? 0)) return 'to comes after from';
  return null;
});

export const RELEASE_THEN = ['keep', 'write', 'commit', 'leave'] as const;
const releaseFields = {
  path,
  claimId: { type: 'string', max: 100, description: 'One claim to give back (default: all of yours).' },
  then: {
    type: 'string',
    max: 10,
    description: 'keep (default), write (to disk), commit (write and commit) or leave.',
  },
  message: { type: 'string', max: 2000, description: 'The Conventional Commit message, with then "commit".' },
} as const;
export type CoEditReleaseArgs = ObjectOf<typeof releaseFields, 'path'>;
export const releaseInput = refined(objectInput(releaseFields, ['path']), (args: CoEditReleaseArgs) => {
  if (args.then !== undefined && !(RELEASE_THEN as readonly string[]).includes(args.then)) {
    return `then is one of ${RELEASE_THEN.join(', ')}`;
  }
  if (args.then === 'commit' && args.message === undefined) return 'a commit needs a message';
  return null;
});
