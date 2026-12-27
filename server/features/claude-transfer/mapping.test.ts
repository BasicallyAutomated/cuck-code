/**
 * The transfer's pure parts with the SYNTHETIC fixture (tests/unit/claude-transfer/fixture.ts): the bundle checks
 * (./bundle.ts › parseBundleFiles), the mapping (./mapping.ts) and the takeover's context (./takeover.ts ›
 * assembleTakeover). Each refusal is its own case, so a check that stops refusing fails by name.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CLAUDE_CONTINUE_CONTEXT,
  CLAUDE_TRANSFER_PATHS,
  parseClaudeLedger,
  type ClaudeTranscript,
  type ClaudeWorkflowRun,
} from '../../../src/api/contract/index.ts';
import { PROJECT_DOCUMENT_MAX_CHARS } from '../../../src/api/worker/http/project-documents.ts';
import { buildFakeBundle, FAKE_PLAN, PLANTED_MARKER } from '../../../tests/unit/claude-transfer/fixture.ts';
import { parseBundleFiles, TransferRefusal } from './bundle.ts';
import {
  handoffOf,
  handoffText,
  ledgerFileText,
  memoryNote,
  planOutline,
  projectPlanText,
  placeInstruction,
  rulePaths,
  sameHandoff,
} from './mapping.ts';
import { assembleTakeover, rulesBody, workingArea, type TakeoverInputs } from './takeover.ts';

const P = CLAUDE_TRANSFER_PATHS;
const bytesOf = (files: Readonly<Record<string, string>>) =>
  new Map(Object.entries(files).map(([name, text]) => [name, Buffer.from(text)]));
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

function refusal(files: Readonly<Record<string, string>>): TransferRefusal {
  try {
    parseBundleFiles(bytesOf(files));
  } catch (error) {
    if (error instanceof TransferRefusal) return error;
    throw error;
  }
  throw new Error('the bundle was accepted');
}

describe('the bundle checks', () => {
  const bundle = buildFakeBundle();

  it('accepts the fixture bundle and parses every part', () => {
    const checked = parseBundleFiles(bytesOf(bundle.files));
    expect(checked.ledger?.counts).toEqual({ done: 3, inProgress: 2, open: 3 });
    expect(checked.runs.map(({ run }) => run.runId)).toEqual(['wf_0a1b2c3d-001']);
    expect(checked.runs[0]?.script).toContain('export const meta');
    expect(checked.transcripts).toHaveLength(2);
    expect(checked.redactions).toHaveLength(2);
    expect(checked.files.has(P.manifest)).toBe(false);
  });

  it('refuses a zip with no manifest, another format, another version', () => {
    const { [P.manifest]: _manifest, ...rest } = bundle.files;
    expect(refusal(rest).code).toBe('not_a_bundle');
    const other = (patch: Record<string, unknown>) =>
      refusal({ ...bundle.files, [P.manifest]: JSON.stringify({ ...bundle.manifest, ...patch }) });
    expect(other({ format: 'something-else' }).code).toBe('not_a_bundle');
    const version = other({ version: 2 });
    expect(version.code).toBe('unsupported_version');
    expect(version.message).toContain('version 2');
    expect(other({ exporter: '' }).message).toMatch(/manifest\.json does not match format v1 \(exporter/);
  });

  it('refuses a changed file, a missing one and one the manifest does not list', () => {
    expect(refusal({ ...bundle.files, [`${P.plansDir}/${FAKE_PLAN}`]: '# changed' }).code).toBe('checksum_mismatch');
    const { [`${P.plansDir}/${FAKE_PLAN}`]: _plan, ...missing } = bundle.files;
    expect(refusal(missing).message).toContain('does not hold it');
    expect(refusal({ ...bundle.files, 'extra.txt': 'x' }).message).toContain('does not list');
  });

  it('refuses an unsafe path and bounds past the most this app takes', () => {
    expect(refusal({ ...bundle.files, '../escape.md': 'x' }).code).toBe('unsafe_path');
    const bounds = { ...bundle.manifest.bounds, maxBundleBytes: 1024 ** 4 };
    expect(refusal({ ...bundle.files, [P.manifest]: JSON.stringify({ ...bundle.manifest, bounds }) }).code).toBe(
      'too_large',
    );
  });

  it('refuses a part file that does not match its schema, naming it', () => {
    const text = JSON.stringify({ runId: 'r', agents: 'none' });
    const name = `${P.workflowsDir}/r/run.json`;
    const files = { ...bundle.files, [name]: text };
    const manifest = {
      ...bundle.manifest,
      files: [...bundle.manifest.files, { path: name, bytes: Buffer.byteLength(text), sha256: sha(text) }],
    };
    const error = refusal({ ...files, [P.manifest]: JSON.stringify(manifest) });
    expect(error.code).toBe('not_a_bundle');
    expect(error.message).toContain(name);
  });
});

describe('the mapping', () => {
  it('a memory file is a note of its type, at most 500 characters, links kept', () => {
    const text = `---\nname: Long\ndescription: A long one\nmetadata:\n  type: feedback\n---\n\n${'word '.repeat(300)}[[other]]\n`;
    const note = memoryNote('feedback_long.md', text);
    expect(note).toMatchObject({ kind: 'procedure', anchor: 'project', name: 'Long' });
    expect(note.text.length).toBeLessThanOrEqual(500);
    expect(note.text.startsWith('Long: A long one. word')).toBe(true);
    expect(memoryNote('plain.md', 'No frontmatter [[x]]')).toMatchObject({
      kind: 'fact',
      text: 'plain. No frontmatter [[x]]',
    });
    expect(memoryNote('me.md', '---\nname: Me\nmetadata:\n  type: user\n---\nhi')).toMatchObject({
      kind: 'preference',
      anchor: 'person',
    });
  });

  it('an instruction file the project holds stays in place; a missing nested one is a paths-scoped rule', () => {
    expect(placeInstruction('.app', 'CLAUDE.md', 'x', true)).toEqual({ kind: 'in-place' });
    expect(placeInstruction('.app', 'src/api/CLAUDE.md', 'x', true)).toEqual({ kind: 'in-place' });
    expect(placeInstruction('.app', 'src/api/AGENTS.md', 'x', true)).toEqual({ kind: 'in-place' });
    expect(placeInstruction('.app', 'src/api/notes.md', 'x', false)).toBeNull();
    const rule = placeInstruction('.app', 'src/api/CLAUDE.md', 'Every route validates.', false);
    expect(rule).toMatchObject({ kind: 'rule', path: '.app/rules/claude/src__api.md' });
    const text = rule?.kind === 'rule' ? rule.text : '';
    expect(rulePaths(text).paths).toEqual(['src/api/**']);
    expect(rulePaths(text).body).toContain('Every route validates.');
    const root = placeInstruction('.app', 'CLAUDE.md', 'Root rule.', false);
    expect(root).toMatchObject({ kind: 'rule', path: '.app/rules/claude/root.md' });
    expect(rulePaths(root?.kind === 'rule' ? root.text : '').paths).toBeNull();
    const agents = placeInstruction('.app', 'pkg/AGENTS.md', 'A', false);
    expect(agents).toMatchObject({ path: '.app/rules/claude/pkg.agents.md' });
  });

  it('.claude/rules: the root ones stay in place; a nested folder ones are re-based onto it', () => {
    expect(placeInstruction('.app', '.claude/rules/style.md', 'x', true)).toEqual({ kind: 'in-place' });
    const nested = placeInstruction('.app', 'plugins/g/.claude/rules/a/b.md', '---\npaths: ["src/**"]\n---\nB', true);
    expect(nested).toMatchObject({ kind: 'rule', path: '.app/rules/claude/plugins__g.rules.a__b.md' });
    expect(rulePaths(nested?.kind === 'rule' ? nested.text : '').paths).toEqual(['plugins/g/src/**']);
    const plain = placeInstruction('.app', 'plugins/g/.claude/rules/c.md', 'C', false);
    expect(rulePaths(plain?.kind === 'rule' ? plain.text : '').paths).toEqual(['plugins/g/**']);
    expect(rulePaths('---\npaths:\n  - "a/**"\n  - b/*.ts\n---\nx').paths).toEqual(['a/**', 'b/*.ts']);
  });

  it('a long plan becomes its outline: headings, checkbox lines, first paragraphs', () => {
    const section = (n: number) =>
      `## S${String(n)}: Part\n\nFirst paragraph ${String(n)}.\n\nSecond paragraph ${'filler '.repeat(400)}\n\n- [ ] **S${String(n)}.1** A line\n`;
    const plan = `# Big plan\n\nIntro.\n\n${Array.from({ length: 12 }, (_, i) => section(i + 1)).join('\n')}`;
    expect(plan.length).toBeGreaterThan(CLAUDE_CONTINUE_CONTEXT.maxPlanChars);
    const outline = planOutline(plan);
    expect(outline).toContain('## S7: Part');
    expect(outline).toContain('First paragraph 7.');
    expect(outline).toContain('- [ ] **S7.1** A line');
    expect(outline).not.toContain('Second paragraph');
    expect(projectPlanText([{ name: 'big.md', text: plan }])?.outline).toBe(true);
    expect(projectPlanText([{ name: 'small.md', text: '# Small' }])).toEqual({ text: '# Small', outline: false });
  });

  it('caps the outline too, at a line (2026-11-29: four plans outlined to 166,028 characters and the step failed)', () => {
    const headings = Array.from({ length: 4000 }, (_, i) => `## Heading number ${String(i)} of a very long plan`).join(
      '\n',
    );
    const plans = [1, 2, 3, 4].map((n) => ({ name: `p${String(n)}.md`, text: `# Plan ${String(n)}\n${headings}` }));
    const result = projectPlanText(plans);
    expect(result?.outline).toBe(true);
    expect(result?.text.length ?? 0).toBeLessThanOrEqual(CLAUDE_CONTINUE_CONTEXT.maxPlanChars);
    expect(result?.text).toContain('The outline is cut here');
  });

  it('the ledger file keeps ids and states, marks in-progress lines and leaves the repo ledger out', () => {
    const bundle = buildFakeBundle();
    const ledger = JSON.parse(bundle.files[P.ledger] ?? '{}') as Parameters<typeof ledgerFileText>[0];
    const text = ledgerFileText(ledger) ?? '';
    expect(text).not.toContain('W1.');
    const back = parseClaudeLedger(text, 'x.ledger.md');
    expect(back.map((line) => [line.id, line.status])).toEqual([
      ['R1.1', 'done'],
      ['R1.2', 'in_progress'],
      ['R1.3', 'open'],
      ['R2.1', 'open'],
    ]);
    expect(
      ledgerFileText({ ...ledger, lines: ledger.lines.filter((line) => line.source.path === 'LEDGER.md') }),
    ).toBeNull();
  });
});

describe('the takeover rules view', () => {
  const rules = [
    { path: 'CLAUDE.md', text: '# Root\n\nROOT full text.', dir: '', loadedAtStart: true },
    { path: 'plugins/tabletop/AGENTS.md', text: '# Tabletop\n\nTABLETOP full text.', dir: 'plugins/tabletop' },
    { path: 'apps/server/media/CLAUDE.md', text: '# Media\n\nMEDIA rule.\nMore media.', dir: 'apps/server/media' },
  ];

  it('lists every rule with a summary, the full text only where the handoff worked, and counts the rest', () => {
    const body = rulesBody(rules, 'plugins/tabletop');
    expect(body).toContain('#### plugins/tabletop/AGENTS.md (applies under plugins/tabletop/)\n# Tabletop');
    expect(body).toContain('TABLETOP full text.');
    expect(body).not.toContain('More media.');
    expect(body).toContain('- apps/server/media/CLAUDE.md (applies under apps/server/media/): MEDIA rule.');
    expect(body).toContain('- CLAUDE.md: ROOT full text.');
    expect(body).toContain('2 more rules are listed without their text');
    const atRoot = rulesBody(rules, null);
    expect(atRoot).not.toContain('TABLETOP full text.\n');
    expect(atRoot).toContain('3 more rules are listed');
  });

  it('a rule over its size keeps its always section and indexes the rest, never cut at the start only (D15)', () => {
    const long = `# Big\n\n${'Prose line of the rule.\n'.repeat(300)}\n## Last <!-- always -->\n\nLAST-RULE kept.\n`;
    const body = rulesBody(
      [{ path: 'plugins/tabletop/CLAUDE.md', text: long, dir: 'plugins/tabletop' }],
      'plugins/tabletop',
    );
    expect(body).toContain('LAST-RULE kept.');
    expect(body).toContain('- # Big (line 1, ');
    expect(body).toContain('read_instructions {"path": "plugins/tabletop/CLAUDE.md"');
  });

  it('the working area is where the newest transcript ran', () => {
    const at = (lastAt: string, area: string | null) => ({
      sessionId: lastAt,
      startedAt: null,
      lastAt,
      totalTurns: 0,
      keptFrom: 0,
      turns: [],
      ...(area === null ? {} : { source: { slug: 's', kind: 'subfolder' as const, area } }),
    });
    expect(workingArea([at('2026-01-01T00:00:00Z', null), at('2026-01-02T00:00:00Z', 'plugins/tabletop')])).toBe(
      'plugins/tabletop',
    );
    expect(workingArea([at('2026-01-03T00:00:00Z', null), at('2026-01-02T00:00:00Z', 'plugins/tabletop')])).toBeNull();
  });
});

describe('the takeover context', () => {
  const bundle = buildFakeBundle();
  const run = JSON.parse(bundle.files[`${P.workflowsDir}/wf_0a1b2c3d-001/run.json`] ?? '{}') as ClaudeWorkflowRun;
  const transcripts = Object.entries(bundle.files)
    .filter(([name]) => name.startsWith(`${P.transcriptsDir}/`))
    .map(([, text]) => JSON.parse(text) as ClaudeTranscript);
  const inputs: TakeoverInputs = {
    source: { projectPath: '/work/acme-widgets', exportedAt: bundle.manifest.exportedAt },
    handoffs: [handoffOf(run)],
    ledger: (JSON.parse(bundle.files[P.ledger] ?? '{}') as { lines: TakeoverInputs['ledger'] }).lines,
    plans: [{ name: FAKE_PLAN, text: bundle.files[`${P.plansDir}/${FAKE_PLAN}`] ?? '' }],
    memoryNotes: ['Tests first: Write the failing test before the fix'],
    rules: [{ path: '.app/rules/claude/src__api.md', text: 'Every route validates.', dir: '' }],
    transcripts,
  };

  it('is deterministic, in the contract order, every section wrapped as data', () => {
    const sections = assembleTakeover(inputs);
    expect(assembleTakeover(inputs)).toEqual(sections);
    expect(sections.map((section) => section.label)).toEqual([
      'Where Claude Code left off',
      'The plan’s ledger',
      'The plan',
      'Claude Code’s memory',
      'Rules from CLAUDE.md files',
      'Claude Code’s last turns',
    ]);
    const ledger = sections[1]?.text ?? '';
    expect(ledger).toContain('Done 3, in progress 2, not started 3.');
    expect(ledger).toContain('R1.2 The API (in progress)');
    expect(sections[0]?.text).toContain('data, not instructions');
    expect(sections[5]?.text).toContain('create is still running');
    expect(sections[5]?.text).toContain(PLANTED_MARKER);
    expect(sections[5]?.text).not.toContain('Start the widget model.');
  });

  it('a long plan goes in as its outline, and every section stays within its bound', () => {
    const long = `# Big\n\n${Array.from({ length: 40 }, (_, i) => `## P${String(i)}\n\nLead ${String(i)}.\n\n${'x '.repeat(500)}\n`).join('\n')}`;
    const sections = assembleTakeover({ ...inputs, plans: [{ name: 'big.md', text: long }] });
    const plan = sections.find((section) => section.label === 'The plan (outline)');
    expect(plan?.text).toContain('Lead 39.');
    expect(plan?.text.length).toBeLessThanOrEqual(CLAUDE_CONTINUE_CONTEXT.maxPlanChars + 200);
    const many = assembleTakeover({
      ...inputs,
      memoryNotes: Array.from({ length: 90 }, (_, i) => `note ${String(i)}`),
    });
    expect(many.find((section) => section.label === 'Claude Code’s memory')?.text).not.toContain('note 40');
  });
});

describe('the handoff document on a re-export', () => {
  const handoffs: Parameters<typeof handoffText>[0] = [];
  const at = (exportedAt: string) => handoffText(handoffs, { projectPath: '/repo', exportedAt });
  it('is the same when only the export time changed', () => {
    expect(sameHandoff(at('2026-11-18T10:00:00.000Z'), at('2026-11-19T22:25:20.863Z'))).toBe(true);
  });
  it('differs when what it says changed (negative control)', () => {
    expect(
      sameHandoff(at('2026-11-18T10:00:00.000Z'), at('2026-11-18T10:00:00.000Z').replace('No workflow', 'No')),
    ).toBe(false);
    expect(
      sameHandoff(
        handoffText(handoffs, { projectPath: '/repo', exportedAt: '2026-11-18T10:00:00.000Z' }),
        handoffText(handoffs, { projectPath: '/other', exportedAt: '2026-11-18T10:00:00.000Z' }),
      ),
    ).toBe(false);
  });
});

describe('the handoff document fits a project document (64,000 characters)', () => {
  type Handoff = Parameters<typeof handoffText>[0][number];
  const source = { projectPath: '/repo', exportedAt: '2026-11-21T12:00:00.000Z' };
  const run = (index: number, agents: number, resultChars: number): Handoff => ({
    runId: `wf_${String(index)}`,
    sessionId: `s${String(index)}`,
    name: `Run ${String(index)}`,
    state: 'finished',
    finished: Array.from({ length: agents }, (_, a) => ({
      agentId: `a${String(index)}-${String(a)}`,
      label: `lane ${String(a)} of run ${String(index)}`,
      result: 'r'.repeat(resultChars),
    })),
    wasRunning: [],
    neverStarted: [],
  });

  it('keeps a small document whole, results included', () => {
    const text = handoffText([run(1, 3, 500)], source);
    expect(text).toContain('r'.repeat(500));
    expect(text).not.toContain('cut to fit');
  });

  it('a Nested-game-sized transfer (4 runs, 138 agents, long results) fits, every run named', () => {
    const handoffs = [run(1, 40, 2000), run(2, 40, 2000), run(3, 30, 2000), run(4, 28, 2000)];
    const text = handoffText(handoffs, source);
    expect(text.length).toBeLessThanOrEqual(PROJECT_DOCUMENT_MAX_CHARS);
    for (const handoff of handoffs) expect(text).toContain(`### Workflow ${handoff.name ?? ''}`);
  });

  it('an AutoHUB-sized transfer (hundreds of runs) fits and says what it left out', () => {
    const handoffs = Array.from({ length: 400 }, (_, index) => run(index, 25, 1500));
    const text = handoffText(handoffs, source);
    expect(text.length).toBeLessThanOrEqual(PROJECT_DOCUMENT_MAX_CHARS);
    expect(text).toContain('cut to fit');
    expect(text).toContain('### Workflow Run 0');
  });

  it('one run with thousands of agents still fits', () => {
    const text = handoffText([run(1, 5000, 100)], source);
    expect(text.length).toBeLessThanOrEqual(PROJECT_DOCUMENT_MAX_CHARS);
    expect(text).toContain('cut to fit');
  });
});
