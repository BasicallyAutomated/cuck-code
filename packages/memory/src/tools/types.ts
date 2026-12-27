/**
 * The host-neutral tool shape for the four memory tools (`recall_memory`, `remember`, `correct`, `forget`; A1b.11).
 * `@cuckcode/agent-runtime` (A2.1) wraps it for the app's agents; AutoHUB (C1b.4) adapts it to its `ToolDef` /
 * `ChatToolDef`. Nothing here imports a host or a validation library.
 *
 * `input` is a Standard Schema (https://standardschema.dev, `~standard` v1), which zod 4, valibot and arktype
 * schemas already are, so a host passes its zod schema as is and the package depends on none of them.
 */
import type { MemoryCaller } from '../ports.ts';

/** The Standard Schema v1 interface, inlined (a type-only spec; no runtime). */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (value: unknown) => StandardResult<Output> | Promise<StandardResult<Output>>;
    readonly types?: { readonly input: Input; readonly output: Output } | undefined;
  };
}

export type StandardResult<Output> =
  { readonly value: Output; readonly issues?: undefined } | { readonly issues: readonly StandardIssue[] };

export interface StandardIssue {
  readonly message: string;
  readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined;
}

export type InferOutput<S extends StandardSchemaV1> = NonNullable<S['~standard']['types']>['output'];

/** What a tool run gets from its host. */
export interface MemoryToolContext {
  readonly caller: MemoryCaller;
  /** The conversation or session the call happens in (provenance for `remember` / `correct`). */
  readonly sourceId: string | null;
  readonly signal: AbortSignal;
  /** The project the session works in, when the host knows it (with `area`, the default for a project note). */
  readonly projectId?: string | null;
  /**
   * The session's focus area in `projectId` (docs/design/DESIGN.md § Shared memory › Areas): a project note saved
   * there without an `area` takes it. Absent or null: the whole project.
   */
  readonly area?: string | null;
}

/**
 * A tool's answer. `withheld` and `gap` say why something is absent, so a model never reads an empty answer as
 * "there were none" (AutoHUB's `withheld` / `dataGap` vocabulary maps onto these).
 */
export type MemoryToolResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: 'withheld' | 'gap' | 'refused' | 'invalid'; readonly message: string };

export interface MemoryTool<S extends StandardSchemaV1 = StandardSchemaV1, T = unknown> {
  /** Stable snake_case name the model calls. */
  readonly name: 'recall_memory' | 'remember' | 'correct' | 'forget';
  /** The whole interface the model sees: units, caveats and what it does NOT do go here. */
  readonly description: string;
  readonly input: S;
  /**
   * The input as JSON Schema, for the model: `input` is hand-written and no converter can read it (2026-11-26: a host
   * that derived the schema sent `{ type: "object" }`, the model never learned `query` was needed, and every
   * recall_memory call was refused). Kept in step with `input` by memory-tools.test.ts.
   */
  readonly inputJsonSchema: Readonly<Record<string, unknown>>;
  /** True when the tool changes stored memories (hosts gate writes: AutoHUB keeps them chat-only). */
  readonly writes: boolean;
  execute(context: MemoryToolContext, input: InferOutput<S>): Promise<MemoryToolResult<T>>;
}

export type MemoryToolName = MemoryTool['name'];
export const MEMORY_TOOL_NAMES: readonly MemoryToolName[] = ['recall_memory', 'remember', 'correct', 'forget'];
