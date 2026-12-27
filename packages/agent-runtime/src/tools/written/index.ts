/**
 * The `written` folder (A2.9, tier 4): tools the agent writes for itself in the middle of a task. `write_tool` takes a
 * script, a description and a small JSON input schema, saves the script in the project (`<app folder>/tools/`), and
 * REGISTERS the tool for this session, so the next model call already offers it under its own name and schema.
 *
 * Where they run is the whole point: ONLY in a sandbox or on a leased machine, never in the hub's own process. A written
 * tool never executes in this process at all: its script runs through the session's tool host, and before every
 * write and every run the host must say it is a sandbox (`isSandboxHost`, supplied by whoever builds the runtime from
 * what the host announces). A host that is not (an in-process host in the hub, or none) refuses it and the script is
 * never started. The host's own gate still asks for each run (the tool is host-gated), and the deny list applies.
 */
import type { HostInfo } from '@cuckcode/tool-host/protocol';
import type { StandardResult, StandardSchemaV1 } from '@cuckcode/memory';
import type { JsonSchema } from '../../ports.ts';
import { isAppFolder } from '../instructions/index.ts';
import { hostCall } from '../shared/host-call.ts';
import { f, object } from '../shared/schema.ts';
import {
  defineTool,
  defineToolSet,
  type AgentToolContext,
  type AgentToolResult,
  type AnyAgentTool,
  type ToolSet,
} from '../types.ts';
import { SCHEMA_VENDOR } from '../../types.ts';

export const WRITTEN_LANGUAGES = ['node', 'python', 'sh'] as const;
export type WrittenLanguage = (typeof WRITTEN_LANGUAGES)[number];

export const EXTENSION: Readonly<Record<WrittenLanguage, string>> = { node: 'mjs', python: 'py', sh: 'sh' };
export const RUNNER: Readonly<Record<WrittenLanguage, string>> = { node: 'node', python: 'python3', sh: 'sh' };
const NAME = /^[a-z][a-z0-9_]{2,40}$/;
const MAX_SCRIPT_BYTES = 64 * 1024;
const RUN_TIMEOUT_MS = 60_000;
const MAX_TOOLS_PER_SESSION = 20;

export interface WrittenToolOptions {
  /**
   * The project folder of the app that hosts the runtime (`.acmecode`, the brand's `appFolderOf`): written tools are
   * saved in its `tools/`. The host passes it; the runtime never names a product.
   */
  readonly appFolder: string;
  /** True only for a sandbox or a leased machine; false for the hub's own process or anything unknown. */
  readonly isSandboxHost: (host: HostInfo) => boolean;
  /** Names already taken by the catalogue (a written tool never shadows a built-in). */
  readonly reservedNames: () => ReadonlySet<string>;
}

interface WrittenTool {
  readonly name: string;
  /** The project of the session that wrote it, and the script as written (A5.6: what a person reviews to promote it). */
  readonly projectId: string;
  readonly script: string;
  readonly description: string;
  readonly language: WrittenLanguage;
  readonly path: string;
  readonly schema: StandardSchemaV1<Readonly<Record<string, unknown>>>;
  readonly json: JsonSchema;
}

/** What a written tool may take: an object of primitives (the model's schema, restricted so it can be checked here). */
export function compileInputSchema(
  raw: unknown,
): { readonly schema: StandardSchemaV1<Readonly<Record<string, unknown>>>; readonly json: JsonSchema } | string {
  if (typeof raw !== 'object' || raw === null) return 'input_schema must be an object';
  const spec = raw as { type?: unknown; properties?: unknown; required?: unknown };
  if (spec.type !== 'object') return 'input_schema.type must be "object"';
  const given = (spec.properties ?? {}) as Readonly<Record<string, unknown>>;
  const required = Array.isArray(spec.required) ? spec.required.filter((v): v is string => typeof v === 'string') : [];
  const kinds = new Set(['string', 'integer', 'number', 'boolean']);
  /** Each property's declared type, checked. */
  const types: Record<string, string> = {};
  const properties: Record<string, unknown> = {};
  for (const [key, prop] of Object.entries(given)) {
    const type = (prop as { readonly type?: unknown } | null)?.type;
    if (typeof type !== 'string' || !kinds.has(type))
      return `input_schema.properties.${key}.type must be string, integer, number or boolean`;
    types[key] = type;
    properties[key] = prop;
  }
  for (const key of required)
    if (!(key in properties)) return `input_schema.required names ${key}, which is not a property`;
  const json: JsonSchema = { type: 'object', properties, required, additionalProperties: false };
  const schema: StandardSchemaV1<Readonly<Record<string, unknown>>> = {
    '~standard': {
      version: 1,
      vendor: SCHEMA_VENDOR,
      validate(value: unknown): StandardResult<Readonly<Record<string, unknown>>> {
        if (typeof value !== 'object' || value === null || Array.isArray(value))
          return { issues: [{ message: 'expected an object' }] };
        const record = value as Record<string, unknown>;
        for (const key of Object.keys(record))
          if (!(key in properties)) return { issues: [{ message: `unknown field ${key}` }] };
        for (const key of required)
          if (record[key] === undefined) return { issues: [{ message: `${key} is required` }] };
        for (const [key, type] of Object.entries(types)) {
          const value = record[key];
          if (value === undefined) continue;
          const ok = type === 'integer' ? typeof value === 'number' && Number.isInteger(value) : typeof value === type;
          if (!ok) return { issues: [{ message: `${key}: expected ${type}` }] };
        }
        return { value: record };
      },
    },
  };
  return { schema, json };
}

/** One written tool as a reviewer sees it (A5.6). */
export interface WrittenToolEntry {
  readonly sessionId: string;
  readonly projectId: string;
  readonly name: string;
  readonly description: string;
  readonly language: WrittenLanguage;
  readonly script: string;
  readonly inputSchema: JsonSchema;
}

async function sandboxRefusal(context: AgentToolContext, options: WrittenToolOptions): Promise<string | null> {
  const host = context.ports.toolHost;
  if (host === null) return 'this session has no sandbox; a written tool runs only in one';
  const hello = await host.hello();
  return options.isSandboxHost(hello.host)
    ? null
    : "this tool host is not a sandbox or a leased machine; written tools run only there, never in the hub's own process";
}

const defineInput = object({
  name: f.string(
    "The tool's name: lowercase letters, digits and underscores, starting with a letter (3 to 41 characters).",
    { min: 3, max: 41 },
  ),
  description: f.string('The WHOLE interface the next model call sees: what it does, its units, what it does NOT do.', {
    min: 10,
    max: 2000,
  }),
  language: f.enum("The script's language.", WRITTEN_LANGUAGES),
  script: f.string(
    'The script. It receives its input as ONE JSON object on stdin and prints its answer (JSON, or text) to stdout.',
    { min: 1 },
  ),
  input_schema: f.any(
    'A JSON Schema object for the input: { type: "object", properties: { name: { type: "string"|"integer"|"number"|"boolean" } }, required: [...] }.',
  ),
});

/**
 * Builds the folder and the per-session registry. Pass `toolset` in `extraToolSets` and `sessionTools` as the runtime's
 * `sessionTools` option, so a tool written mid-turn is offered on the very next model call.
 */
export function createWrittenTools(options: WrittenToolOptions): {
  readonly toolset: ToolSet;
  readonly sessionTools: (sessionId: string) => readonly AnyAgentTool[];
  readonly registered: (sessionId: string) => readonly string[];
  /** Every session's written tools, for a person to review and promote (A5.6). */
  readonly written: () => readonly WrittenToolEntry[];
} {
  interface Entry {
    readonly tool: AnyAgentTool;
    readonly meta: WrittenTool;
  }
  if (!isAppFolder(options.appFolder)) throw new Error(`not an app folder: ${options.appFolder}`);
  const bySession = new Map<string, Map<string, Entry>>();

  function runner(meta: WrittenTool): AnyAgentTool {
    return {
      ...defineTool({
        name: meta.name,
        description: `${meta.description}\n(A tool you wrote this session; it runs only in the sandbox.)`,
        input: meta.schema,
        inputJsonSchema: meta.json,
        readOnly: false,
        effect: 'execute',
        tier: 4,
        gatedBy: 'host',
        target: (input) => `${meta.name} ${JSON.stringify(input).slice(0, 200)}`,
        async execute(context, input): Promise<AgentToolResult<unknown>> {
          const refusal = await sandboxRefusal(context, options);
          if (refusal !== null) return { ok: false, reason: 'refused', message: refusal };
          const ran = await hostCall(context, 'cmd.run', {
            command: `${RUNNER[meta.language]} ${meta.path}`,
            stdin: JSON.stringify(input),
            timeoutMs: RUN_TIMEOUT_MS,
          });
          if (!ran.ok) return ran;
          const { exitCode, stdout, stderr, termination, truncated } = ran.value;
          if (exitCode !== 0)
            return {
              ok: false,
              reason: 'failed',
              message: `exit ${String(exitCode)} (${termination}): ${stderr.slice(-2000)}`,
            };
          let parsed: unknown = stdout;
          try {
            parsed = JSON.parse(stdout);
          } catch {
            // Plain text is a fine answer.
          }
          return {
            ok: true,
            value: { output: parsed, truncated, ...(stderr === '' ? {} : { stderr: stderr.slice(-1000) }) },
          };
        },
      }),
      folder: 'written',
    };
  }

  const toolset = defineToolSet('written', () => [
    defineTool({
      name: 'write_tool',
      description:
        'Writes a small tool for yourself and registers it for this session, usable on your next step under its own name and ' +
        'schema. Use it for something you will do repeatedly (parse a format, call a local script). The script runs ONLY in the ' +
        'sandbox, takes its input as one JSON object on stdin and prints its answer to stdout. It does not make the tool ' +
        "permanent: a person promotes tools worth keeping. You cannot shadow a built-in tool's name.",
      input: defineInput.schema,
      inputJsonSchema: {
        ...defineInput.json,
        properties: {
          ...(defineInput.json['properties'] as Record<string, unknown>),
          input_schema: {
            type: 'object',
            description: 'A JSON Schema object for the input: properties of string, integer, number or boolean.',
          },
        },
      },
      readOnly: false,
      effect: 'edit',
      tier: 4,
      gatedBy: 'host',
      target: (input) => input.name,
      async execute(context, input): Promise<AgentToolResult<unknown>> {
        const refusal = await sandboxRefusal(context, options);
        if (refusal !== null) return { ok: false, reason: 'refused', message: refusal };
        if (!NAME.test(input.name))
          return {
            ok: false,
            reason: 'invalid',
            message: 'name: lowercase letters, digits and underscores, starting with a letter',
          };
        if (options.reservedNames().has(input.name))
          return { ok: false, reason: 'invalid', message: `${input.name} is a built-in tool's name` };
        if (new TextEncoder().encode(input.script).length > MAX_SCRIPT_BYTES)
          return { ok: false, reason: 'invalid', message: 'the script is over 64 KiB' };
        const compiled = compileInputSchema(input.input_schema);
        if (typeof compiled === 'string') return { ok: false, reason: 'invalid', message: compiled };
        const mine = bySession.get(context.session.id) ?? new Map<string, Entry>();
        if (!mine.has(input.name) && mine.size >= MAX_TOOLS_PER_SESSION)
          return {
            ok: false,
            reason: 'refused',
            message: `at most ${String(MAX_TOOLS_PER_SESSION)} written tools per session`,
          };
        const path = `${options.appFolder}/tools/${input.name}.${EXTENSION[input.language]}`;
        const stat = await hostCall(context, 'fs.stat', { path });
        const written = await hostCall(context, 'fs.write', {
          path,
          content: input.script,
          baseEtag: stat.ok ? stat.value.etag : null,
        });
        if (!written.ok) return written;
        const meta: WrittenTool = {
          name: input.name,
          projectId: context.session.projectId,
          script: input.script,
          description: input.description,
          language: input.language,
          path,
          schema: compiled.schema,
          json: compiled.json,
        };
        mine.set(input.name, { tool: runner(meta), meta });
        bySession.set(context.session.id, mine);
        return {
          ok: true,
          value: { registered: input.name, path, replaced: stat.ok, note: 'It is offered from your next step.' },
        };
      },
    }),
  ]);

  return {
    toolset,
    sessionTools: (sessionId) => [...(bySession.get(sessionId)?.values() ?? [])].map((entry) => entry.tool),
    registered: (sessionId) => [...(bySession.get(sessionId)?.keys() ?? [])],
    written: () =>
      [...bySession.entries()].flatMap(([sessionId, entries]) =>
        [...entries.values()].map(({ meta }) => ({
          sessionId,
          projectId: meta.projectId,
          name: meta.name,
          description: meta.description,
          language: meta.language,
          script: meta.script,
          inputSchema: meta.json,
        })),
      ),
  };
}

/** The folder's registered default: empty until a host builds its tools with `createWrittenTools`. */
export const toolset: ToolSet = defineToolSet('written', () => []);
