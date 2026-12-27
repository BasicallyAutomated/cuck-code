/**
 * The `notebooks` folder (A2.15, second half): `read_notebook` lists a Jupyter notebook's cells (source and a short
 * summary of their outputs, never the image or binary payloads), and `edit_notebook` replaces, inserts or deletes ONE
 * cell by id/index. Both are built from the host's `fs.read`/`fs.edit` over the `.ipynb` JSON, so confinement, the
 * etag check and the host's gate hold; the rest of the notebook (metadata, other cells, outputs) round-trips
 * untouched, with a one-space indent kept the way Jupyter writes it.
 */
import { defineTool, defineToolSet, type AgentToolContext, type AgentToolResult } from '../types.ts';
import { hostCall, reviewOf } from '../shared/host-call.ts';
import { f, object } from '../shared/schema.ts';

interface Cell {
  id?: string;
  cell_type: string;
  source: string | string[];
  outputs?: unknown[];
  execution_count?: number | null;
  [key: string]: unknown;
}
interface Notebook {
  cells: Cell[];
  nbformat?: number;
  nbformat_minor?: number;
  [key: string]: unknown;
}

const readInput = object({
  path: f.string('The .ipynb file, relative to the project root.', { min: 1, max: 4096 }),
});
const editInput = object({
  path: f.string('The .ipynb file, relative to the project root.', { min: 1, max: 4096 }),
  action: f.enum(
    "replace: change a cell's source; insert: add a cell after `index` (-1 = at the top); delete: remove it.",
    ['replace', 'insert', 'delete'],
  ),
  index: f.integer(
    "The cell's number as read_notebook shows it (0-based). For insert: the cell to insert AFTER, -1 for the top.",
    { min: -1 },
  ),
  source: f.string("The cell's new source (replace and insert).").optional(),
  cell_type: f.enum('For insert: code (default) or markdown.', ['code', 'markdown']).optional(),
});

const sourceText = (cell: Cell): string => (Array.isArray(cell.source) ? cell.source.join('') : cell.source);

/** Splits a source the way Jupyter stores it: lines each keeping their newline, the last without. */
function toSourceLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  return lines
    .map((line, index) => (index < lines.length - 1 ? `${line}\n` : line))
    .filter((line, index, all) => !(index === all.length - 1 && line === ''));
}

function parseNotebook(content: string): Notebook | string {
  try {
    const parsed: unknown = JSON.parse(content);
    if (typeof parsed !== 'object' || parsed === null || !Array.isArray((parsed as { cells?: unknown }).cells))
      return 'not a notebook: no cells list';
    return parsed as Notebook;
  } catch {
    return 'not valid JSON';
  }
}

function summarizeOutputs(outputs: unknown[] | undefined): readonly string[] {
  if (outputs === undefined) return [];
  return outputs.map((output) => {
    const record = output as {
      output_type?: string;
      text?: string | string[];
      ename?: string;
      evalue?: string;
      data?: Record<string, unknown>;
    };
    if (record.output_type === 'stream')
      return `stream: ${(Array.isArray(record.text) ? record.text.join('') : (record.text ?? '')).slice(0, 500)}`;
    if (record.output_type === 'error') return `error: ${record.ename ?? ''} ${record.evalue ?? ''}`.trim();
    const types = Object.keys(record.data ?? {});
    const plain = record.data?.['text/plain'];
    const text = Array.isArray(plain) ? plain.join('') : typeof plain === 'string' ? plain : '';
    return `${record.output_type ?? 'output'} [${types.join(', ')}]${text === '' ? '' : `: ${text.slice(0, 300)}`}`;
  });
}

async function load(
  context: AgentToolContext,
  path: string,
): Promise<AgentToolResult<{ readonly notebook: Notebook; readonly etag: string }>> {
  if (!path.endsWith('.ipynb')) return { ok: false, reason: 'invalid', message: 'not a .ipynb file' };
  const read = await hostCall(context, 'fs.read', { path });
  if (!read.ok) return read;
  const parsed = parseNotebook(read.value.content);
  if (typeof parsed === 'string') return { ok: false, reason: 'failed', message: parsed };
  return { ok: true, value: { notebook: parsed, etag: read.value.etag } };
}

export const toolset = defineToolSet('notebooks', () => [
  defineTool({
    name: 'read_notebook',
    description:
      'Reads a Jupyter notebook as numbered cells: type, source and a short summary of each output (images and other ' +
      'binary payloads are not included). Use the cell numbers with edit_notebook.',
    input: readInput.schema,
    inputJsonSchema: readInput.json,
    readOnly: true,
    effect: 'edit',
    tier: 1,
    gatedBy: 'host',
    target: (input) => input.path,
    async execute(context, input): Promise<AgentToolResult<unknown>> {
      const loaded = await load(context, input.path);
      if (!loaded.ok) return loaded;
      const cells = loaded.value.notebook.cells.map((cell, index) => ({
        index,
        id: cell.id ?? null,
        type: cell.cell_type,
        source: sourceText(cell),
        outputs: summarizeOutputs(cell.outputs),
      }));
      return { ok: true, value: { path: input.path, cells } };
    },
  }),
  defineTool({
    name: 'edit_notebook',
    description:
      'Changes ONE cell of a Jupyter notebook: replace its source, insert a new cell after another, or delete one. ' +
      "Everything else in the file (metadata, other cells, their outputs) is kept as it was; a changed code cell's " +
      'old outputs are cleared because they no longer match. It does not run the notebook.',
    input: editInput.schema,
    inputJsonSchema: editInput.json,
    readOnly: false,
    effect: 'edit',
    tier: 1,
    gatedBy: 'host',
    target: (input) => `${input.path} cell ${String(input.index)}`,
    async execute(context, input): Promise<AgentToolResult<unknown>> {
      const loaded = await load(context, input.path);
      if (!loaded.ok) return loaded;
      const { notebook, etag } = loaded.value;
      const cells = notebook.cells;
      if (input.action === 'insert') {
        if (input.index < -1 || input.index >= cells.length)
          return {
            ok: false,
            reason: 'invalid',
            message: `index ${String(input.index)} is outside the ${String(cells.length)} cells`,
          };
        if (input.source === undefined) return { ok: false, reason: 'invalid', message: 'insert needs a source' };
        const type = input.cell_type ?? 'code';
        const fresh: Cell = {
          cell_type: type,
          metadata: {},
          source: toSourceLines(input.source),
          ...(type === 'code' ? { outputs: [], execution_count: null } : {}),
          ...((notebook.nbformat_minor ?? 0) >= 5 ? { id: `c${Date.now().toString(36)}${String(cells.length)}` } : {}),
        };
        cells.splice(input.index + 1, 0, fresh);
      } else {
        const cell = cells[input.index];
        if (cell === undefined)
          return {
            ok: false,
            reason: 'invalid',
            message: `no cell ${String(input.index)} (the notebook has ${String(cells.length)})`,
          };
        if (input.action === 'delete') cells.splice(input.index, 1);
        else {
          if (input.source === undefined) return { ok: false, reason: 'invalid', message: 'replace needs a source' };
          cell.source = toSourceLines(input.source);
          if (cell.cell_type === 'code') {
            cell.outputs = [];
            cell.execution_count = null;
          }
        }
      }
      const written = await hostCall(context, 'fs.write', {
        path: input.path,
        content: `${JSON.stringify(notebook, null, 1)}\n`,
        baseEtag: etag,
      });
      if (!written.ok) return written;
      return {
        ok: true,
        value: { path: written.value.path, cells: cells.length, action: input.action, ...reviewOf(written.value) },
      };
    },
  }),
]);
