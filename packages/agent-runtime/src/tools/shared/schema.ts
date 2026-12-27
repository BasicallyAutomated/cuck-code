/**
 * A tiny input-schema builder for tool folders: one field list gives BOTH the Standard Schema the runtime validates
 * with and the JSON Schema the model sees, so the two can never drift. No validation library (the runtime depends on
 * none); unknown fields are refused, and every refusal names its field.
 */
import type { StandardResult, StandardSchemaV1 } from '@cuckcode/memory';
import type { JsonSchema } from '../../ports.ts';
import { SCHEMA_VENDOR } from '../../types.ts';

interface Described {
  readonly description: string;
}

export type FieldSpec =
  | (Described & { readonly kind: 'string'; readonly min?: number; readonly max?: number })
  | (Described & { readonly kind: 'integer'; readonly min?: number; readonly max?: number })
  | (Described & { readonly kind: 'boolean' })
  | (Described & { readonly kind: 'enum'; readonly values: readonly string[] })
  | (Described & { readonly kind: 'strings'; readonly maxItems?: number })
  | (Described & { readonly kind: 'record' })
  | (Described & { readonly kind: 'any' });

interface Slot<S extends FieldSpec, R extends boolean> {
  readonly spec: S;
  readonly required: R;
}

type Fields = Readonly<Record<string, Slot<FieldSpec, boolean>>>;

type ValueOf<S extends FieldSpec> = S extends { kind: 'string' }
  ? string
  : S extends { kind: 'integer' }
    ? number
    : S extends { kind: 'boolean' }
      ? boolean
      : S extends { kind: 'enum'; values: readonly (infer V)[] }
        ? V
        : S extends { kind: 'strings' }
          ? readonly string[]
          : S extends { kind: 'record' }
            ? Readonly<Record<string, string>>
            : unknown;

type Flatten<T> = { [K in keyof T]: T[K] };
type Required_<F extends Fields> = {
  [K in keyof F as F[K]['required'] extends true ? K : never]: ValueOf<F[K]['spec']>;
};
type Optional_<F extends Fields> = {
  [K in keyof F as F[K]['required'] extends true ? never : K]?: ValueOf<F[K]['spec']>;
};
export type Shape<F extends Fields> = Flatten<Required_<F> & Optional_<F>>;

const slot = <S extends FieldSpec, R extends boolean>(spec: S, required: R): Slot<S, R> => ({ spec, required });

/** Field constructors: `f.string('what it is')` is required, `.optional()` is not. */
function make<S extends FieldSpec>(spec: S) {
  return Object.assign(slot(spec, true), {
    optional: (): Slot<S, false> => slot(spec, false),
  });
}

export const f = {
  string: (description: string, limits: { min?: number; max?: number } = {}) =>
    make({ kind: 'string', description, ...limits } as const satisfies FieldSpec),
  integer: (description: string, limits: { min?: number; max?: number } = {}) =>
    make({ kind: 'integer', description, ...limits } as const satisfies FieldSpec),
  boolean: (description: string) => make({ kind: 'boolean', description } as const),
  enum: <const V extends string>(description: string, values: readonly V[]) =>
    make({ kind: 'enum', description, values }),
  strings: (description: string, maxItems?: number) =>
    make({ kind: 'strings', description, ...(maxItems === undefined ? {} : { maxItems }) } as const),
  record: (description: string) => make({ kind: 'record', description } as const),
  any: (description: string) => make({ kind: 'any', description } as const),
};

function jsonOf(spec: FieldSpec): Record<string, unknown> {
  switch (spec.kind) {
    case 'string':
      return {
        type: 'string',
        description: spec.description,
        ...(spec.min === undefined ? {} : { minLength: spec.min }),
        ...(spec.max === undefined ? {} : { maxLength: spec.max }),
      };
    case 'integer':
      return {
        type: 'integer',
        description: spec.description,
        ...(spec.min === undefined ? {} : { minimum: spec.min }),
        ...(spec.max === undefined ? {} : { maximum: spec.max }),
      };
    case 'boolean':
      return { type: 'boolean', description: spec.description };
    case 'enum':
      return { type: 'string', enum: spec.values, description: spec.description };
    case 'strings':
      return {
        type: 'array',
        items: { type: 'string' },
        description: spec.description,
        ...(spec.maxItems === undefined ? {} : { maxItems: spec.maxItems }),
      };
    case 'record':
      return { type: 'object', additionalProperties: { type: 'string' }, description: spec.description };
    case 'any':
      return { description: spec.description };
  }
}

function check(spec: FieldSpec, value: unknown): string | null {
  switch (spec.kind) {
    case 'string':
      if (typeof value !== 'string') return 'a string';
      if (spec.min !== undefined && value.length < spec.min) return `at least ${String(spec.min)} characters`;
      if (spec.max !== undefined && value.length > spec.max) return `at most ${String(spec.max)} characters`;
      return null;
    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value)) return 'an integer';
      if (spec.min !== undefined && value < spec.min) return `at least ${String(spec.min)}`;
      if (spec.max !== undefined && value > spec.max) return `at most ${String(spec.max)}`;
      return null;
    case 'boolean':
      return typeof value === 'boolean' ? null : 'true or false';
    case 'enum':
      return typeof value === 'string' && spec.values.includes(value) ? null : `one of ${spec.values.join(', ')}`;
    case 'strings':
      if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) return 'a list of strings';
      return spec.maxItems !== undefined && value.length > spec.maxItems
        ? `at most ${String(spec.maxItems)} items`
        : null;
    case 'record':
      return typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value) &&
        Object.values(value).every((item) => typeof item === 'string')
        ? null
        : 'an object of strings';
    case 'any':
      return null;
  }
}

export interface ObjectSchema<T> {
  readonly schema: StandardSchemaV1<T>;
  readonly json: JsonSchema;
}

/** Builds the pair for an object with these fields. */
export function object<const F extends Fields>(fields: F): ObjectSchema<Shape<F>> {
  const names = Object.keys(fields);
  const json: JsonSchema = {
    type: 'object',
    properties: Object.fromEntries(names.map((name) => [name, jsonOf((fields[name] as F[string]).spec)])),
    required: names.filter((name) => (fields[name] as F[string]).required),
    additionalProperties: false,
  };
  const schema: StandardSchemaV1<Shape<F>> = {
    '~standard': {
      version: 1,
      vendor: SCHEMA_VENDOR,
      validate(value: unknown): StandardResult<Shape<F>> {
        if (typeof value !== 'object' || value === null || Array.isArray(value))
          return { issues: [{ message: 'expected an object' }] };
        const record = value as Readonly<Record<string, unknown>>;
        for (const key of Object.keys(record)) {
          if (!names.includes(key)) return { issues: [{ message: `unknown field ${key}`, path: [key] }] };
        }
        for (const name of names) {
          const field = fields[name] as F[string];
          const given = record[name];
          if (given === undefined) {
            if (field.required) return { issues: [{ message: `${name} is required`, path: [name] }] };
            continue;
          }
          const problem = check(field.spec, given);
          if (problem !== null) return { issues: [{ message: `${name}: expected ${problem}`, path: [name] }] };
        }
        return { value: record as Shape<F> };
      },
    },
  };
  return { schema, json };
}
