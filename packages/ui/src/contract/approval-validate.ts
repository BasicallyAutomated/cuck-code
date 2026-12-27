/**
 * Checks "edit before approving" arguments against the request's `fields` form: the server refuses invalid edits
 * (`validation`), and the card shows the same problems before it sends. Pure and shared (the mock, the reference
 * server and the library's edit form all call it).
 *
 * Rules: only arguments the form lists may change (every other key must equal the asked value); a `readOnly` field
 * never changes; a `required` field is present and not blank; each value has its field's type; `enum`, `minimum`,
 * `maximum` and `maxLength` hold.
 */
import type { ApprovalData, ApprovalFieldSchema, ApprovalFieldsSchema } from './approval-requests.ts';
import { canonicalArgs } from './approval-requests.ts';

/** What is wrong with one argument (the card maps each code to copy). */
export type ApprovalEditProblemCode =
  'not_editable' | 'read_only' | 'required' | 'type' | 'enum' | 'minimum' | 'maximum' | 'max_length';

export interface ApprovalEditProblem {
  readonly field: string;
  readonly code: ApprovalEditProblemCode;
}

const same = (a: unknown, b: unknown): boolean => canonicalArgs(a) === canonicalArgs(b);

function typeMatches(field: ApprovalFieldSchema, value: unknown): boolean {
  switch (field.type) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'array':
      return (
        Array.isArray(value) &&
        value.every((item: unknown) =>
          field.items?.type === 'number' ? typeof item === 'number' : typeof item === 'string',
        )
      );
  }
}

function fieldProblem(name: string, field: ApprovalFieldSchema, value: unknown): ApprovalEditProblem | null {
  if (!typeMatches(field, value)) return { field: name, code: 'type' };
  if (field.enum !== undefined && !field.enum.some((option) => option === value)) return { field: name, code: 'enum' };
  if (typeof value === 'number') {
    if (field.minimum !== undefined && value < field.minimum) return { field: name, code: 'minimum' };
    if (field.maximum !== undefined && value > field.maximum) return { field: name, code: 'maximum' };
  }
  if (typeof value === 'string' && field.maxLength !== undefined && value.length > field.maxLength) {
    return { field: name, code: 'max_length' };
  }
  return null;
}

const blank = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

/** The problems of `edited` (the whole argument object after editing) against `fields`; empty = valid. */
export function validateApprovalEdits(
  fields: ApprovalFieldsSchema | null,
  asked: ApprovalData,
  edited: ApprovalData,
): readonly ApprovalEditProblem[] {
  const problems: ApprovalEditProblem[] = [];
  const properties = fields?.properties ?? {};
  const keys = new Set([...Object.keys(asked), ...Object.keys(edited)]);
  for (const key of keys) {
    const field = properties[key];
    const changed = !same(asked[key], edited[key]);
    if (field === undefined) {
      if (changed) problems.push({ field: key, code: 'not_editable' });
      continue;
    }
    if (field.readOnly === true) {
      if (changed) problems.push({ field: key, code: 'read_only' });
      continue;
    }
    if (edited[key] === undefined) continue;
    const problem = fieldProblem(key, field, edited[key]);
    if (problem !== null) problems.push(problem);
  }
  for (const key of fields?.required ?? []) {
    if (blank(edited[key]) && !problems.some((problem) => problem.field === key)) {
      problems.push({ field: key, code: 'required' });
    }
  }
  return problems;
}
