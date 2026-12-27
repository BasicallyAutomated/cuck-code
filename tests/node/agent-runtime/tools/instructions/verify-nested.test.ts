/**
 * The proof of the instructions lane (areas, 2026-11-21) on an AutoHUB-shaped fixture checkout in a temp folder,
 * through a real runtime and the real file source:
 *
 *  - the root CLAUDE.md over its cap keeps its start and ends with its heading index and the cut marker (D15), and its
 *    starting-context item is flagged `truncated`;
 *  - a step reading `apps/server/src/modules/media/x.ts` brings in `apps/server/CLAUDE.md` and
 *    `apps/server/src/modules/media/CLAUDE.md`, each ONCE per session (a second read under them adds nothing);
 *  - a session working in `plugins/tabletop` never sees media's file;
 *  - a `paths: [plugins/**]` rule loads only when a plugin path is touched, and its frontmatter is stripped;
 *  - each section starts with its path, a nested one with the folder it applies under.
 *
 * Negative control: the same turn with the lazy hook disabled (`NO_LAZY=1`, or a runtime built without
 * `instructions`) loads none of the nested files: the "loads once" assertions fail.
 */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NodeFs } from '../../../../../packages/tool-host/src/node/index.ts';
import {
  CODE_PROFILE,
  createRuntime,
  type ModeCeiling,
  type SurfaceProfile,
  type TurnIo,
} from '@cuckcode/agent-runtime';
import type { ModelRequest } from '@cuckcode/agent-runtime/ports';
import { done, fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import {
  createLazyInstructions,
  cutMarker,
  defineTool,
  defineToolSet,
  fileSystemInstructionSource,
  instructionBudget,
  loadInstructionSet,
  renderInstructionFile,
  ROOT_FILE_CHARS,
  type StandardSchemaV1,
} from '@cuckcode/agent-runtime/tools';

const APP = '.acmecode';
const PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['fixture'], maxStepsPerTurn: 8 };
const CEILING: ModeCeiling = { max: 'bypass', reason: 'keys' };
/** The negative control's switch: `NO_LAZY=1 vitest run …` builds the runtime without the lazy hook. */
const LAZY_ON = process.env['NO_LAZY'] !== '1';

const ROOT_TEXT = `# AutoHUB\n\nRoot rule ROOT-START.\n${'filler line about the platform\n'.repeat(12_000)}ROOT-END\n`;
const FIXTURE: Readonly<Record<string, string>> = {
  'CLAUDE.md': ROOT_TEXT,
  'apps/server/CLAUDE.md': '# Server\n\nSERVER-RULE: every service extends BaseService.\n',
  'apps/server/src/modules/media/CLAUDE.md': '# Media\n\nMEDIA-RULE: keep the original plus a streamable copy.\n',
  'apps/server/src/modules/media/x.ts': 'export const x = 1;\n',
  'apps/server/src/modules/media/y.ts': 'export const y = 1;\n',
  'plugins/tabletop/CLAUDE.md': '# Tabletop\n\nTABLETOP-RULE: game state stays in the game.\n',
  'plugins/tabletop/src/game.ts': 'export const game = 1;\n',
  '.claude/rules/plugins.md': '---\npaths: [plugins/**]\n---\nPLUGIN-RULE: plugins use the SDK only.\n',
  '.claude/rules/always.md': 'ALWAYS-RULE: pnpm only.\n',
};

let root = '';

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'cc-nested-'));
  for (const [path, text] of Object.entries(FIXTURE)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const pathInput: StandardSchemaV1<{ path: string }> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: (value) =>
      typeof value === 'object' && value !== null && typeof (value as { path?: unknown }).path === 'string'
        ? { value: value as { path: string } }
        : { issues: [{ message: 'path: string' }] },
  },
};

/** A read tool that answers without touching anything: the boundary only needs the path it named. */
const fixtureTools = defineToolSet('fixture', () => [
  defineTool({
    name: 'open_file',
    description: 'Reads a file.',
    input: pathInput,
    inputJsonSchema: { type: 'object' },
    readOnly: true,
    effect: 'edit',
    tier: 1,
    target: (input) => input.path,
    execute: (_context, input) => Promise.resolve({ ok: true, value: { read: input.path } }),
  }),
]);

const read = (id: string, path: string) =>
  [{ type: 'tool_use', id, name: 'open_file', input: { path } } as const, done('tool_use')] as const;
const end = [{ type: 'text.delta', text: 'done' } as const, done('end_turn')] as const;

/** Every text the model was sent in its messages (the notices ride in the step results). */
const sent = (request: ModelRequest | undefined): string =>
  (request?.messages ?? [])
    .flatMap((message) => message.content)
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('\n');
const count = (text: string, needle: string): number => text.split(needle).length - 1;

async function world(replies: Parameters<typeof scriptedModel>[0], lazy = LAZY_ON) {
  const source = fileSystemInstructionSource(await NodeFs.create(root));
  const model = scriptedModel(replies);
  const budgetChars = instructionBudget(200_000);
  const ports = fakePorts({ model });
  const runtime = createRuntime(ports, PROFILE, {
    jsonSchemaOf: () => ({ type: 'object' }),
    extraToolSets: [fixtureTools],
    sections: async () =>
      (await loadInstructionSet(source, { appFolder: APP, budgetChars })).files.map((file) => ({
        kind: 'instructions' as const,
        label: file.path,
        text: renderInstructionFile(file),
        ...(file.truncated === true ? { truncated: true } : {}),
      })),
    ...(lazy
      ? {
          instructions: createLazyInstructions({
            appFolder: APP,
            source: () => Promise.resolve(source),
            budgetChars: () => budgetChars,
          }),
        }
      : {}),
  });
  const session = await runtime.createSession({ projectId: 'autohub', title: 's', mode: 'ask', ceiling: CEILING });
  const io: TurnIo = { emit: () => undefined, askPerson: () => Promise.resolve('allow_once' as const) };
  return { runtime, model, session, io, signal: new AbortController().signal };
}

describe('nested instructions on an AutoHUB-shaped checkout', () => {
  it('cuts the root CLAUDE.md over its cap with an index and a marker naming the rest, flagged truncated', async () => {
    const w = await world([end]);
    await w.runtime.runTurn(w.session.id, 'hello', w.io, w.signal);
    const system = w.model.requests[0]?.system ?? '';
    expect(system).toContain('## CLAUDE.md\n# AutoHUB');
    expect(system).toContain('ROOT-START');
    expect(system).not.toContain('ROOT-END');
    // D15: the file has a heading, so it ends with its index and the marker naming read_instructions.
    expect(system).toContain('- # AutoHUB (line 1, ');
    expect(system).toMatch(
      /\[cut: kept \d+ of \d+ characters; load any section in the index with read_instructions \{"path": "CLAUDE\.md", "section": "<heading>"\}\]/,
    );
    expect(cutMarker(1, ROOT_TEXT.length, 'CLAUDE.md')).toContain(`of ${String(ROOT_TEXT.length)} characters`);
    expect(ROOT_TEXT.length).toBeGreaterThan(ROOT_FILE_CHARS);
    const context = await w.runtime.startingContext(w.session.id, w.signal);
    expect(context.items.find((item) => item.label === 'CLAUDE.md')?.truncated).toBe(true);
    // The unconditional rule is there from the start; the conditional one and the nested files are not.
    expect(system).toContain('ALWAYS-RULE');
    expect(system).not.toContain('PLUGIN-RULE');
    expect(system).not.toContain('SERVER-RULE');
    expect(system).not.toContain('MEDIA-RULE');
  });

  it('a step reading under apps/server/src/modules/media loads the server and media files once each', async () => {
    const w = await world([
      read('1', 'apps/server/src/modules/media/x.ts'),
      read('2', 'apps/server/src/modules/media/y.ts'),
      end,
    ]);
    await w.runtime.runTurn(w.session.id, 'work on media', w.io, w.signal);
    const afterFirst = sent(w.model.requests[1]);
    expect(count(afterFirst, 'SERVER-RULE')).toBe(1);
    expect(count(afterFirst, 'MEDIA-RULE')).toBe(1);
    // Outer first, so the nearer file reads last and wins; each under its path and folder.
    expect(afterFirst.indexOf('SERVER-RULE')).toBeLessThan(afterFirst.indexOf('MEDIA-RULE'));
    expect(afterFirst).toContain('## apps/server/CLAUDE.md\n(applies under apps/server/)');
    expect(afterFirst).toContain(
      '## apps/server/src/modules/media/CLAUDE.md\n(applies under apps/server/src/modules/media/)',
    );
    // The second read under the same folders adds nothing: still one of each in everything the model was sent.
    const afterSecond = sent(w.model.requests[2]);
    expect(count(afterSecond, 'SERVER-RULE')).toBe(1);
    expect(count(afterSecond, 'MEDIA-RULE')).toBe(1);
    expect(afterSecond).not.toContain('TABLETOP-RULE');
    expect(afterSecond).not.toContain('PLUGIN-RULE');
  });

  it("a plugins/tabletop session never sees media's file; the plugins rule loads on a plugin path, frontmatter stripped", async () => {
    const w = await world([read('1', 'plugins/tabletop/src/game.ts'), end]);
    await w.runtime.runTurn(w.session.id, 'work on the game', w.io, w.signal);
    const all = `${w.model.requests.map((request) => request.system).join('\n')}\n${sent(w.model.requests.at(-1))}`;
    expect(count(all, 'TABLETOP-RULE')).toBe(1);
    expect(count(all, 'PLUGIN-RULE')).toBe(1);
    expect(all).toContain('## .claude/rules/plugins.md\n(applies to files matching plugins/**)');
    expect(all).not.toContain('paths: [plugins/**]');
    expect(all).not.toContain('MEDIA-RULE');
    expect(all).not.toContain('SERVER-RULE');
  });

  it('a session focused on plugins/tabletop starts with its folder files; the media folder stays out', async () => {
    const source = fileSystemInstructionSource(await NodeFs.create(root));
    const set = await loadInstructionSet(source, { appFolder: APP, startDir: 'plugins/tabletop' });
    expect(set.files.map((file) => file.path)).toEqual([
      'CLAUDE.md',
      '.claude/rules/always.md',
      'plugins/tabletop/CLAUDE.md',
    ]);
    expect(set.conditional).toEqual([{ path: '.claude/rules/plugins.md', globs: ['plugins/**'] }]);
    expect(set.files.some((file) => file.content.includes('MEDIA-RULE'))).toBe(false);
  });

  it('negative control: without the lazy hook, the same media turn loads no nested file', async () => {
    const w = await world([read('1', 'apps/server/src/modules/media/x.ts'), end], false);
    await w.runtime.runTurn(w.session.id, 'work on media', w.io, w.signal);
    expect(sent(w.model.requests[1])).not.toContain('SERVER-RULE');
    expect(sent(w.model.requests[1])).not.toContain('MEDIA-RULE');
  });
});
