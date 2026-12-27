/**
 * The `lsp` folder (A5.4): the language server's view of the code, as five read tools, each ONE tool-host call
 * (`lsp.*`, protocol 1.4), so the host's rules hold under every mode: paths stay inside the project, protected paths
 * are refused, the server runs in the project's own sandbox or worker, and every answer describes the files as they
 * are now. They are reads (they run in every mode and never ask), gated by the host like `read_file`.
 *
 * A project with no language server (the host announces no `lsp.*`) answers `gap`, never an empty list: "no server
 * looked" is not "nothing there". After an edit the runtime also hands the model the edited files' diagnostics on
 * its own (./after-edit.ts), so these tools are for asking, not for checking every edit.
 */
import type { ToolInput, ToolName, ToolOutput } from '@cuckcode/tool-host/protocol';
import { hostCall } from '../shared/host-call.ts';
import { f, object } from '../shared/schema.ts';
import { defineTool, defineToolSet, type AgentToolContext, type AgentToolResult } from '../types.ts';

const where = {
  path: f.string('The file, relative to the project root.', { min: 1, max: 4096 }),
  line: f.integer('The line, 1-based (as read_file and grep number them).', { min: 1, max: 10_000_000 }),
  column: f.integer('The column, 1-based (as grep reports it; count characters from the start of the line).', {
    min: 1,
    max: 10_000_000,
  }),
};

const positionInput = object(where);

const referencesInput = object({
  ...where,
  include_declaration: f.boolean('Count the declaration itself (default true).').optional(),
  limit: f.integer('At most this many places (default and cap 500).', { min: 1, max: 500 }).optional(),
});

const symbolsInput = object({ path: where.path });

const diagnosticsInput = object({
  paths: f.strings('The files to check (1 to 50), relative to the project root.', 50),
  wait_ms: f
    .integer('How long to wait for the server to finish checking, in milliseconds (default 5000).', {
      min: 0,
      max: 60_000,
    })
    .optional(),
});

/** A host call, with "this host has no language server" as a gap the model can read. */
async function lspCall<T extends ToolName>(
  context: AgentToolContext,
  tool: T,
  input: ToolInput<T>,
): Promise<AgentToolResult<ToolOutput<T>>> {
  const result = await hostCall(context, tool, input);
  if (!result.ok && result.reason === 'failed' && result.message.startsWith('unsupported:'))
    return {
      ok: false,
      reason: 'gap',
      message: `no language server covers this here (${result.message.slice('unsupported: '.length)}); use grep and read_file instead`,
    };
  return result;
}

export const toolset = defineToolSet('lsp', () => [
  defineTool({
    name: 'lsp_definition',
    description:
      "Goes to where a symbol is defined, using the project's language server: give the file, line and column of a " +
      'use (a grep match passes straight in). Answers the defining file and its 1-based range; places outside the ' +
      'project (a library in a global folder) are not shown and are counted in `outsideRoot`. Reads only.',
    input: positionInput.schema,
    inputJsonSchema: positionInput.json,
    readOnly: true,
    effect: 'edit',
    tier: 1,
    gatedBy: 'host',
    target: (input) => `${input.path}:${String(input.line)}:${String(input.column)}`,
    execute: (context, input) =>
      lspCall(context, 'lsp.definition', { path: input.path, line: input.line, column: input.column }),
  }),
  defineTool({
    name: 'lsp_references',
    description:
      'Finds every use of a symbol across the project, using the language server (not a text search: it follows ' +
      'imports and skips same-named strangers). Give the file, line and column of the symbol or one of its uses. ' +
      '`truncated` says there were more than `limit`. Reads only.',
    input: referencesInput.schema,
    inputJsonSchema: referencesInput.json,
    readOnly: true,
    effect: 'edit',
    tier: 1,
    gatedBy: 'host',
    target: (input) => `${input.path}:${String(input.line)}:${String(input.column)}`,
    execute: (context, input) =>
      lspCall(context, 'lsp.references', {
        path: input.path,
        line: input.line,
        column: input.column,
        ...(input.include_declaration === undefined ? {} : { includeDeclaration: input.include_declaration }),
        ...(input.limit === undefined ? {} : { limit: input.limit }),
      }),
  }),
  defineTool({
    name: 'lsp_hover',
    description:
      'What the language server shows for a place in the code: its type, signature and documentation, as text ' +
      '(null when it has nothing there). Reads only.',
    input: positionInput.schema,
    inputJsonSchema: positionInput.json,
    readOnly: true,
    effect: 'edit',
    tier: 1,
    gatedBy: 'host',
    target: (input) => `${input.path}:${String(input.line)}:${String(input.column)}`,
    execute: (context, input) =>
      lspCall(context, 'lsp.hover', { path: input.path, line: input.line, column: input.column }),
  }),
  defineTool({
    name: 'lsp_symbols',
    description:
      'Lists the symbols a file declares (functions, classes, methods, variables…), depth-first with their kind, ' +
      '1-based range and the symbol they sit in: an outline without reading the whole file. Reads only.',
    input: symbolsInput.schema,
    inputJsonSchema: symbolsInput.json,
    readOnly: true,
    effect: 'edit',
    tier: 1,
    gatedBy: 'host',
    target: (input) => input.path,
    execute: (context, input) => lspCall(context, 'lsp.symbols', { path: input.path }),
  }),
  defineTool({
    name: 'lsp_diagnostics',
    description:
      "The language server's errors and warnings for files as they are now (type errors, unresolved names), each " +
      'with its 1-based range and code. `server: null` means no server checks that kind of file (nothing was ' +
      'checked, not "no problems"); `settled: false` means the server had not finished when the wait ran out. Edits ' +
      'already get this for the files they changed; use it for other files or after a command changed files.',
    input: diagnosticsInput.schema,
    inputJsonSchema: diagnosticsInput.json,
    readOnly: true,
    effect: 'edit',
    tier: 1,
    gatedBy: 'host',
    target: (input) => input.paths.join(', '),
    execute: (context, input) => {
      if (input.paths.length === 0)
        return Promise.resolve({ ok: false, reason: 'invalid', message: 'paths: name at least one file' } as const);
      return lspCall(context, 'lsp.diagnostics', {
        paths: input.paths,
        ...(input.wait_ms === undefined ? {} : { waitMs: input.wait_ms }),
      });
    },
  }),
]);
