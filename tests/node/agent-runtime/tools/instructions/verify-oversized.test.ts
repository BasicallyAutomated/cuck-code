/**
 * The proof of the oversized-instructions lane (devices program D15) on an AutoHUB-shaped fixture checkout in a temp
 * folder, through a real runtime, the real file source and the real `read_instructions` tool:
 *
 *  - the root CLAUDE.md is ~320k characters; its "## Don'ts" section is at the END and marked `<!-- always -->`, and
 *    its "### Production identity pins" section starts past 170k (beyond what any start-only cut keeps);
 *  - the session's starting context holds the Don'ts in FULL (with a 200k-token and with a 1M-token context window),
 *    and its index lists the identity-pins heading with its real line;
 *  - `read_instructions {path: CLAUDE.md, section: "Production identity pins"}` returns that section in full, its index
 *    without a section, and refuses a path that is not an instruction file;
 *  - a small file is given untouched.
 *
 * Negative control: put the old start-only cut back in the loader (`cutTo(candidate.text, share, candidate.path)` in
 * place of `fitInstruction(...)` in packages/agent-runtime/src/tools/instructions/load.ts): the Don'ts and index
 * assertions fail.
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
  createInstructionToolSet,
  fileSystemInstructionSource,
  findSections,
  fitInstruction,
  isInstructionPath,
  sectionsOf,
  instructionBudget,
  loadInstructionSet,
  READ_INSTRUCTIONS_TOOL,
  renderInstructionFile,
  ROOT_FILE_CHARS,
} from '@cuckcode/agent-runtime/tools';

const APP = '.acmecode';
const PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['instructions'], maxStepsPerTurn: 8 };
const CEILING: ModeCeiling = { max: 'bypass', reason: 'keys' };

/** A filler section of AutoHUB's shape: a level-2 heading, two level-3 ones, prose lines. */
function filler(n: number): string {
  const line = `Section ${String(n)} prose about the platform, its services, sinks and invariants that are silent when broken.\n`;
  return (
    `## Architecture part ${String(n)}\n\n${line.repeat(14)}\n` +
    `### Rules of part ${String(n)}\n\n${line.repeat(10)}\n` +
    `### Proof of part ${String(n)}\n\n${line.repeat(6)}\n`
  );
}

const PINS =
  '### Production identity pins\n\n' +
  'PINS-START: the deployment carries nine pins.\n\n' +
  '| Pin | Value | What breaks if unpinned |\n|---|---|---|\n' +
  '| `PRODUCT_NAME` | `Shophub` | Every user-visible string says AutoHUB |\n' +
  '| `DB_USER` / `DB_NAME` | `shophub` | Total outage |\n' +
  '| `CONTAINER_PREFIX` | `shophub` | The backup timer silently stops |\n' +
  'Pin detail line that matters at deploy time.\n'.repeat(40) +
  'PINS-END\n\n';

const DONTS =
  "## Don'ts <!-- always -->\n\n" +
  'DONTS-START\n' +
  '- **Code**: no `any`, no raw SQL outside Prisma, no files over 300 lines.\n' +
  '- **Business variants**: never `if (variant === "household")`.\n' +
  '- **More**: a rule a session must never miss, kept in full.\n'.repeat(40) +
  'DONTS-END\n';

function rootText(): string {
  let text = '# AutoHUB Production\n\nROOT-START: AutoHUB is the PLATFORM.\n\n';
  let n = 0;
  while (text.length < 175_000) text += filler((n += 1));
  text += `## Deployment\n\n${'Deploy prose.\n'.repeat(20)}\n${PINS}`;
  while (text.length < 320_000 - DONTS.length - 200) text += filler((n += 1));
  return `${text}${DONTS}`;
}

const ROOT_TEXT = rootText();
const PINS_LINE = ROOT_TEXT.slice(0, ROOT_TEXT.indexOf('### Production identity pins')).split('\n').length;
const PINS_SECTION = ROOT_TEXT.slice(
  ROOT_TEXT.indexOf('### Production identity pins'),
  ROOT_TEXT.indexOf('## Architecture part', ROOT_TEXT.indexOf('PINS-END')),
).replace(/\s+$/, '');
const DONTS_SECTION = DONTS.replace(/\s+$/, '');
const SMALL = '# Server\n\nSERVER-RULE: every service extends BaseService.\n';

const FIXTURE: Readonly<Record<string, string>> = {
  'CLAUDE.md': ROOT_TEXT,
  'apps/server/CLAUDE.md': SMALL,
  'docs/notes.md': '# Notes\n\nNOT-AN-INSTRUCTION-FILE\n',
};

let root = '';

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'cc-oversized-'));
  for (const [path, text] of Object.entries(FIXTURE)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const source = async () => fileSystemInstructionSource(await NodeFs.create(root));

const call = (id: string, input: Readonly<Record<string, string>>) =>
  [{ type: 'tool_use', id, name: READ_INSTRUCTIONS_TOOL, input } as const, done('tool_use')] as const;
const end = [{ type: 'text.delta', text: 'done' } as const, done('end_turn')] as const;

/** The tool results the model was sent, by tool-use id, parsed back to the tool's value. */
function results(request: ModelRequest | undefined): Map<string, { isError: boolean; value: unknown }> {
  const out = new Map<string, { isError: boolean; value: unknown }>();
  for (const message of request?.messages ?? [])
    for (const part of message.content) {
      if (part.type !== 'tool_result') continue;
      let value: unknown = part.content;
      try {
        value = JSON.parse(part.content);
      } catch {
        // Not JSON: the raw text is the value.
      }
      out.set(part.toolUseId, { isError: part.isError, value });
    }
  return out;
}

async function world(replies: Parameters<typeof scriptedModel>[0], contextWindow: number) {
  const files = await source();
  const model = scriptedModel(replies);
  const budgetChars = instructionBudget(contextWindow);
  const runtime = createRuntime(fakePorts({ model }), PROFILE, {
    jsonSchemaOf: () => ({ type: 'object' }),
    extraToolSets: [createInstructionToolSet({ appFolder: APP, source: () => Promise.resolve(files) })],
    sections: async () =>
      (await loadInstructionSet(files, { appFolder: APP, budgetChars, startDir: 'apps/server' })).files.map((file) => ({
        kind: 'instructions' as const,
        label: file.path,
        text: renderInstructionFile(file),
        ...(file.truncated === true ? { truncated: true } : {}),
      })),
  });
  const session = await runtime.createSession({ projectId: 'autohub', title: 's', mode: 'ask', ceiling: CEILING });
  const io: TurnIo = { emit: () => undefined, askPerson: () => Promise.resolve('allow_once' as const) };
  return { runtime, model, session, io, signal: new AbortController().signal };
}

describe('an oversized root CLAUDE.md (D15)', () => {
  it('the fixture has the measured shape', () => {
    expect(ROOT_TEXT.length).toBeGreaterThan(315_000);
    expect(ROOT_TEXT.length).toBeLessThanOrEqual(325_000);
    expect(ROOT_TEXT.length).toBeGreaterThan(ROOT_FILE_CHARS * 2 - 5_000);
    expect(ROOT_TEXT.indexOf('### Production identity pins')).toBeGreaterThan(170_000);
    expect(ROOT_TEXT.endsWith(DONTS)).toBe(true);
  });

  for (const window of [200_000, 1_000_000]) {
    it(`a ${String(window / 1000)}k-token window: the start keeps the Don'ts in full and indexes the identity pins`, async () => {
      const w = await world([end], window);
      await w.runtime.runTurn(w.session.id, 'hello', w.io, w.signal);
      const system = w.model.requests[0]?.system ?? '';
      // The always section, in full, word for word (it is the file's LAST section).
      expect(system).toContain(DONTS_SECTION);
      // The start is there too, and the rest is not: the file was fitted, not loaded whole.
      expect(system).toContain('ROOT-START');
      expect(system).not.toContain('PINS-START');
      // The index names the identity-pins heading with its real line, and the marker names the tool.
      expect(system).toContain(`- ### Production identity pins (line ${String(PINS_LINE)}, `);
      expect(system).toMatch(
        /\[cut: kept \d+ of \d+ characters; load any section in the index with read_instructions \{"path": "CLAUDE\.md", "section": "<heading>"\}\]/,
      );
      // The order: the always section, then the start, then the index.
      expect(system.indexOf('DONTS-START')).toBeLessThan(system.indexOf('ROOT-START'));
      expect(system.indexOf('ROOT-START')).toBeLessThan(system.indexOf('- ### Production identity pins'));
      const context = await w.runtime.startingContext(w.session.id, w.signal);
      expect(context.items.find((item) => item.label === 'CLAUDE.md')?.truncated).toBe(true);
      // The small nested file of the start folder is untouched.
      expect(system).toContain(`## apps/server/CLAUDE.md\n(applies under apps/server/)\n${SMALL.trim()}`);
    });
  }

  it('the loader keeps the root share within the budget and the small file whole', async () => {
    for (const window of [200_000, 1_000_000]) {
      const budget = instructionBudget(window);
      const set = await loadInstructionSet(await source(), {
        appFolder: APP,
        budgetChars: budget,
        startDir: 'apps/server',
      });
      const rootFile = set.files.find((file) => file.path === 'CLAUDE.md');
      const small = set.files.find((file) => file.path === 'apps/server/CLAUDE.md');
      expect(rootFile?.content).toContain(DONTS_SECTION);
      expect(rootFile?.content.length).toBeLessThanOrEqual(Math.min(ROOT_FILE_CHARS, budget) + 2_000);
      expect(small?.content).toBe(SMALL);
      expect(small?.truncated).toBeUndefined();
      expect(set.omitted).toEqual([]);
    }
  });

  it('read_instructions returns the identity-pins section in full, the index without a section, and refuses other paths', async () => {
    const w = await world(
      [
        call('1', { path: 'CLAUDE.md', section: 'Production identity pins' }),
        call('2', { path: 'CLAUDE.md' }),
        call('3', { path: 'docs/notes.md', section: 'Notes' }),
        call('4', { path: 'CLAUDE.md', section: 'production-identity-pins' }),
        end,
      ],
      200_000,
    );
    await w.runtime.runTurn(w.session.id, 'what are the pins?', w.io, w.signal);
    const got = results(w.model.requests.at(-1));
    const section = got.get('1');
    expect(section?.isError).toBe(false);
    expect(section?.value).toMatchObject({
      path: 'CLAUDE.md',
      heading: 'Production identity pins',
      level: 3,
      line: PINS_LINE,
      text: PINS_SECTION,
    });
    const index = got.get('2')?.value as { sections: readonly { heading: string; line: number }[] };
    expect(index.sections).toContainEqual(
      expect.objectContaining({ heading: 'Production identity pins', line: PINS_LINE }),
    );
    expect(index.sections).toContainEqual(expect.objectContaining({ heading: "Don'ts", always: true }));
    const refused = got.get('3');
    expect(refused?.isError).toBe(true);
    expect(JSON.stringify(refused?.value)).not.toContain('NOT-AN-INSTRUCTION-FILE');
    expect(got.get('4')?.value).toMatchObject({ heading: 'Production identity pins', text: PINS_SECTION });
  });
});

describe('fitting and finding sections', () => {
  const part = (n: number) => `## Part ${String(n)}\n\n${'Prose.\n'.repeat(80)}\n`;
  const file = (head: string) =>
    `${head}# Title\n\nSTART\n\n${[0, 1, 2, 3].map(part).join('')}## Identity\n\nID-RULE\n\n## Last\n\nLAST-RULE\n`;

  it('frontmatter `always:` makes a section always-load, and the index names the file’s own lines', () => {
    const raw = file('---\nalways: [Identity]\n---\n');
    const body = raw.slice(raw.indexOf('# Title'));
    const fitted = fitInstruction(body, 1_200, 'CLAUDE.md', { always: ['Identity'], lineOffset: 3 });
    expect(fitted.indexed).toBe(true);
    expect(fitted.text).toContain('## Identity\n\nID-RULE');
    expect(fitted.text).not.toContain('LAST-RULE');
    expect(fitted.text).toContain('- # Title (line 4, ');
    expect(fitted.text).toContain('- ## Identity (line ');
    expect(fitted.text).toMatch(/- ## Identity \(line \d+, [\d,]+ chars, above\)/);
  });

  it('a file with no heading keeps the start-only cut and its marker', () => {
    const plain = 'A rule line.\n'.repeat(500);
    const fitted = fitInstruction(plain, 1_000, 'a/CLAUDE.md');
    expect(fitted.indexed).toBe(false);
    expect(fitted.text).toMatch(
      /\[cut: kept \d+ of \d+ characters; read the rest with the file tool at a\/CLAUDE\.md\]$/,
    );
  });

  it('a section is found by heading, slug, line or a unique part; instruction paths only', () => {
    const sections = sectionsOf(file(''));
    expect(findSections(sections, 'identity')[0]?.heading).toBe('Identity');
    expect(findSections(sections, 'part-2')[0]?.heading).toBe('Part 2');
    expect(findSections(sections, `line ${String(sections[2]?.line)}`)[0]?.heading).toBe('Part 1');
    expect(findSections(sections, 'Part')).toEqual([]);
    expect(findSections(sections, 'Iden')[0]?.heading).toBe('Identity');
    expect(isInstructionPath('apps/server/CLAUDE.md', APP)).toBe(true);
    expect(isInstructionPath('.claude/rules/x/y.md', APP)).toBe(true);
    expect(isInstructionPath(`${APP}/rules/a.md`, APP)).toBe(true);
    expect(isInstructionPath('CLAUDE.local.md', APP)).toBe(true);
    expect(isInstructionPath('docs/notes.md', APP)).toBe(false);
    expect(isInstructionPath('.env', APP)).toBe(false);
  });

  it('the loader carries frontmatter `always:` and the line offset into the fitted file', async () => {
    const raw = file('---\nalways: [Identity]\n---\n');
    const files: Readonly<Record<string, string>> = { 'CLAUDE.md': raw };
    const set = await loadInstructionSet(
      {
        read: (path) => Promise.resolve(files[path] ?? null),
        glob: () => Promise.resolve([]),
        readUser: () => Promise.resolve(null),
        write: () => Promise.reject(new Error('read-only')),
      },
      { appFolder: APP, budgetChars: 2_000 },
    );
    const content = set.files[0]?.content ?? '';
    expect(content).toContain('ID-RULE');
    expect(content).not.toContain('always: [Identity]');
    expect(content).toContain('- # Title (line 4, ');
  });
});
