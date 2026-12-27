/**
 * The transfer bundle's contract (src/api/contract/claude-transfer.ts) and its zod schemas
 * (src/api/worker/http/claude-transfer.ts): each schema infers exactly its type, the fixture's bundle validates file by
 * file with checksums that match and no planted secret left, the pure helpers read Claude Code's shapes, and each check
 * has a negative control (a bundle or a text it must refuse or read the other way).
 */
import { createHash } from 'node:crypto';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import {
  CLAUDE_MEMORY_MAPPING,
  CLAUDE_MEMORY_TYPES,
  CLAUDE_TRANSFER_DEFAULT_BOUNDS,
  CLAUDE_TRANSFER_MAX_BOUNDS,
  CLAUDE_TRANSFER_PATHS,
  CLAUDE_TRANSFER_UNCOMMITTED_BRANCH,
  claudeInheritedInstructionPath,
  claudeProjectSlug,
  claudeTransferShortId,
  findPlanReferences,
  isSafeBundlePath,
  parseClaudeLedger,
  parseClaudeMemoryFrontmatter,
  type ClaudeHandoff,
  type ClaudeHandoffList,
  type ClaudeHistory,
  type ClaudeTransferList,
  type ClaudeLedger,
  type ClaudeTranscript,
  type ClaudeTransfer,
  type ClaudeTransferManifest,
  type ClaudeTransferRedaction,
  type ClaudeWorkflowRun,
  type ContinueFromClaudeResult,
  type ImportClaudeTransferRequest,
} from '../../../src/api/contract/claude-transfer.ts';
import {
  claudeHandoffListSchema,
  claudeHandoffSchema,
  claudeHistorySchema,
  claudeTransferListSchema,
  claudeLedgerSchema,
  claudeTranscriptSchema,
  claudeTransferManifestSchema,
  claudeTransferRedactionsSchema,
  claudeTransferSchema,
  claudeWorkflowRunSchema,
  continueFromClaudeResultSchema,
  importClaudeTransferRequestSchema,
} from '../../../src/api/worker/http/claude-transfer.ts';
import {
  buildFakeBundle,
  buildFakeNestedBundle,
  fakeClaudeTree,
  FAKE_NESTED_PATH,
  FAKE_PARENT_SLUG,
  FAKE_SLUG,
  PLANTED_MARKER,
  PLANTED_TOKEN,
} from './fixture.ts';

const json = (text: string | undefined): unknown => JSON.parse(text ?? 'null');

describe('claude transfer: the schemas are the contract', () => {
  it('each schema infers exactly its type', () => {
    expectTypeOf<z.infer<typeof claudeTransferManifestSchema>>().toEqualTypeOf<ClaudeTransferManifest>();
    expectTypeOf<z.infer<typeof claudeTransferRedactionsSchema>>().toEqualTypeOf<readonly ClaudeTransferRedaction[]>();
    expectTypeOf<z.infer<typeof claudeLedgerSchema>>().toEqualTypeOf<ClaudeLedger>();
    expectTypeOf<z.infer<typeof claudeWorkflowRunSchema>>().toEqualTypeOf<ClaudeWorkflowRun>();
    expectTypeOf<z.infer<typeof claudeTranscriptSchema>>().toEqualTypeOf<ClaudeTranscript>();
    expectTypeOf<z.infer<typeof importClaudeTransferRequestSchema>>().toEqualTypeOf<ImportClaudeTransferRequest>();
    expectTypeOf<z.infer<typeof claudeTransferSchema>>().toEqualTypeOf<ClaudeTransfer>();
    expectTypeOf<z.infer<typeof claudeHandoffSchema>>().toEqualTypeOf<ClaudeHandoff>();
    expectTypeOf<z.infer<typeof continueFromClaudeResultSchema>>().toEqualTypeOf<ContinueFromClaudeResult>();
    expectTypeOf<z.infer<typeof claudeTransferListSchema>>().toEqualTypeOf<ClaudeTransferList>();
    expectTypeOf<z.infer<typeof claudeHandoffListSchema>>().toEqualTypeOf<ClaudeHandoffList>();
    expectTypeOf<z.infer<typeof claudeHistorySchema>>().toEqualTypeOf<ClaudeHistory>();
  });

  it('the default bounds are within the ceilings', () => {
    for (const key of Object.keys(CLAUDE_TRANSFER_DEFAULT_BOUNDS) as (keyof typeof CLAUDE_TRANSFER_DEFAULT_BOUNDS)[])
      expect(CLAUDE_TRANSFER_DEFAULT_BOUNDS[key]).toBeLessThanOrEqual(CLAUDE_TRANSFER_MAX_BOUNDS[key]);
  });

  it('every Claude memory type has a mapping', () => {
    expect(Object.keys(CLAUDE_MEMORY_MAPPING).sort()).toEqual([...CLAUDE_MEMORY_TYPES].sort());
    expect(CLAUDE_MEMORY_MAPPING.user.anchor).toBe('person');
  });
});

describe('claude transfer: the fixture bundle', () => {
  const bundle = buildFakeBundle();
  const P = CLAUDE_TRANSFER_PATHS;

  it('validates file by file', () => {
    expect(claudeTransferManifestSchema.safeParse(json(bundle.files[P.manifest])).success).toBe(true);
    expect(claudeLedgerSchema.safeParse(json(bundle.files[P.ledger])).success).toBe(true);
    expect(claudeTransferRedactionsSchema.safeParse(json(bundle.files[P.redactions])).success).toBe(true);
    const runs = Object.keys(bundle.files).filter((name) => name.endsWith('/run.json'));
    const transcripts = Object.keys(bundle.files).filter((name) => name.startsWith(`${P.transcriptsDir}/`));
    expect(runs).toHaveLength(1);
    expect(transcripts).toHaveLength(2);
    for (const name of runs) expect(claudeWorkflowRunSchema.safeParse(json(bundle.files[name])).success).toBe(true);
    for (const name of transcripts)
      expect(claudeTranscriptSchema.safeParse(json(bundle.files[name])).success).toBe(true);
  });

  it('lists every other file with a matching checksum', () => {
    const others = Object.keys(bundle.files)
      .filter((name) => name !== P.manifest)
      .sort();
    expect(bundle.manifest.files.map((file) => file.path)).toEqual(others);
    for (const file of bundle.manifest.files) {
      const text = bundle.files[file.path] ?? '';
      expect(file.sha256).toBe(createHash('sha256').update(text).digest('hex'));
    }
  });

  it('holds the planted secret nowhere, its marker where it was, and says where', () => {
    const tree = Object.values(fakeClaudeTree()).join('\n');
    expect(tree).toContain(PLANTED_TOKEN); // control: the source does hold it
    for (const text of Object.values(bundle.files)) expect(text).not.toContain(PLANTED_TOKEN);
    expect(bundle.files[`${P.memoryDir}/feedback_tests_first.md`]).toContain(PLANTED_MARKER);
    const redactions = json(bundle.files[P.redactions]) as readonly ClaudeTransferRedaction[];
    expect(redactions.map((entry) => entry.path).sort()).toEqual([
      `${P.memoryDir}/feedback_tests_first.md`,
      `${P.transcriptsDir}/22222222-2222-4222-8222-222222222222.json`,
    ]);
    expect(bundle.manifest.secretScan.redactions).toBe(redactions.length);
  });

  it('leaves the user-level file out unless asked', () => {
    expect(bundle.files[P.userInstructions]).toBeUndefined();
    expect(bundle.manifest.parts.userInstructions).toBe(false);
    const opted = buildFakeBundle({ userInstructions: true });
    expect(opted.files[P.userInstructions]).toContain('My defaults');
    expect(opted.manifest.parts.userInstructions).toBe(true);
  });

  it('finds the plan from the chat that edited it (a memory note naming it does not count)', () => {
    expect(bundle.manifest.plans).toHaveLength(1);
    expect(bundle.manifest.plans[0]?.referencedFrom).toEqual([
      `${P.transcriptsDir}/11111111-1111-4111-8111-111111111111.json`,
    ]);
    expect(Object.keys(bundle.files)).not.toContain(`${P.plansDir}/unrelated-plan.md`);
  });

  it('refuses a bundle that is not v1, has an unsafe path or a bad checksum (negative controls)', () => {
    const good = json(bundle.files[P.manifest]) as Record<string, unknown>;
    const file = bundle.manifest.files[0];
    expect(claudeTransferManifestSchema.safeParse({ ...good, version: 2 }).success).toBe(false);
    expect(claudeTransferManifestSchema.safeParse({ ...good, format: 'something-else' }).success).toBe(false);
    for (const unsafe of ['../escape.md', '/etc/passwd', 'a\\b.md', 'C:/x.md', 'a//b.md', 'a/./b.md', ''])
      expect(claudeTransferManifestSchema.safeParse({ ...good, files: [{ ...file, path: unsafe }] }).success).toBe(
        false,
      );
    expect(claudeTransferManifestSchema.safeParse({ ...good, files: [{ ...file, sha256: 'not-hex' }] }).success).toBe(
      false,
    );
    expect(
      claudeTransferManifestSchema.safeParse({ ...good, parts: { ...bundle.manifest.parts, extra: true } }).success,
    ).toBe(false);
    const run = json(bundle.files[`${P.workflowsDir}/wf_0a1b2c3d-001/run.json`]) as Record<string, unknown>;
    expect(claudeWorkflowRunSchema.safeParse({ ...run, state: 'running' }).success).toBe(false);
  });
});

describe('claude transfer: a nested repo with a parent source, an exclusion, inherited instructions and git (D11–D14)', () => {
  const bundle = buildFakeNestedBundle();
  const P = CLAUDE_TRANSFER_PATHS;
  const good = json(bundle.files[P.manifest]) as Record<string, unknown>;

  it('validates, lists every other file with a matching checksum, and keeps the space in the path', () => {
    expect(claudeTransferManifestSchema.safeParse(good).success).toBe(true);
    for (const name of Object.keys(bundle.files).filter((file) => file.endsWith('/run.json')))
      expect(claudeWorkflowRunSchema.safeParse(json(bundle.files[name])).success).toBe(true);
    for (const name of Object.keys(bundle.files).filter((file) => file.startsWith(`${P.transcriptsDir}/`)))
      expect(claudeTranscriptSchema.safeParse(json(bundle.files[name])).success).toBe(true);
    expect(bundle.manifest.files.map((file) => file.path)).toEqual(
      Object.keys(bundle.files)
        .filter((name) => name !== P.manifest)
        .sort(),
    );
    for (const file of bundle.manifest.files)
      expect(file.sha256).toBe(
        createHash('sha256')
          .update(bundle.files[file.path] ?? '')
          .digest('hex'),
      );
    expect(bundle.manifest.source.projectPath).toBe(FAKE_NESTED_PATH);
    expect(FAKE_NESTED_PATH).toContain(' ');
  });

  it('packs the parent source as picked and says what it left out and why', () => {
    const parent = bundle.manifest.sources?.find((source) => source.kind === 'parent');
    expect(parent).toMatchObject({ slug: FAKE_PARENT_SLUG, included: true, parent: { workflowRuns: 1 } });
    expect(bundle.manifest.sources?.find((source) => source.kind === 'main')?.included).toBe(false);
    expect(bundle.manifest.excluded?.map((item) => [item.kind, item.reason])).toEqual([
      ['memory', 'pattern'],
      ['plan', 'part_off'],
    ]);
    expect(Object.keys(bundle.files).some((name) => name.includes('scratch_nested_game'))).toBe(false);
    expect(bundle.manifest.inheritedInstructions?.[0]?.path).toBe(claudeInheritedInstructionPath(4, 'CLAUDE.md'));
    expect(bundle.files[claudeInheritedInstructionPath(4, 'CLAUDE.md')]).toContain('<!-- always -->');
    expect(bundle.manifest.git?.uncommitted?.branch).toBe(CLAUDE_TRANSFER_UNCOMMITTED_BRANCH);
    expect(bundle.manifest.git?.history).toMatchObject({ mode: 'head_only', reason: 'secret_found' });
  });

  it('refuses a carried uncommitted branch by another name, an unsafe inherited path, an unknown source kind (negative controls)', () => {
    const git = good['git'] as Record<string, unknown>;
    const uncommitted = git['uncommitted'] as Record<string, unknown>;
    expect(
      claudeTransferManifestSchema.safeParse({
        ...good,
        git: { ...git, uncommitted: { ...uncommitted, branch: 'main' } },
      }).success,
    ).toBe(false);
    const inherited = (good['inheritedInstructions'] as Record<string, unknown>[])[0] ?? {};
    expect(
      claudeTransferManifestSchema.safeParse({
        ...good,
        inheritedInstructions: [{ ...inherited, path: '../CLAUDE.md' }],
      }).success,
    ).toBe(false);
    expect(
      claudeTransferManifestSchema.safeParse({ ...good, inheritedInstructions: [{ ...inherited, file: 'README.md' }] })
        .success,
    ).toBe(false);
    const sources = good['sources'] as Record<string, unknown>[];
    expect(
      claudeTransferManifestSchema.safeParse({ ...good, sources: [{ ...sources[1], kind: 'uncle' }] }).success,
    ).toBe(false);
    expect(
      claudeTransferManifestSchema.safeParse({ ...good, excluded: [{ kind: 'memory', id: 'x.md', reason: 'whim' }] })
        .success,
    ).toBe(false);
  });

  it('gives each item a short id the summary and --exclude use', () => {
    expect(claudeTransferShortId('memory', 'scratch_nested_game.md')).toBe('scratch_nested_game');
    expect(claudeTransferShortId('transcript', '33333333-3333-4333-8333-333333333333')).toBe('33333333');
    expect(claudeTransferShortId('workflow_run', 'wf_9f8e7d6c-001')).toBe('wf_9f8e7');
    expect(claudeTransferShortId('ledger', 'ledger')).toBe('ledger');
  });
});

describe('claude transfer: the pure helpers', () => {
  it('names a project the way Claude Code does', () => {
    expect(claudeProjectSlug('/home/someone/dev/acme')).toBe('-home-someone-dev-acme');
    expect(FAKE_SLUG).toBe('-work-acme-widgets');
  });

  it('keeps bundle paths inside the zip', () => {
    expect(isSafeBundlePath('memory/a.md')).toBe(true);
    expect(isSafeBundlePath('instructions/project/src/api/CLAUDE.md')).toBe(true);
    expect(isSafeBundlePath('memory/../../x')).toBe(false);
  });

  it('reads the ledger: done, in progress from a marker, open, with ids', () => {
    const lines = parseClaudeLedger(
      [
        '#### A2d: Legacy import',
        '- [x] **A2d.4** Secret scan',
        '- [ ] **A2d.5** Inventory',
        '  - partial 2026-11-14: languages done',
        '- [ ] A2d.6 Analysis',
        '- [~] Converter',
        '- [ ] **A2d.7** Report',
        '  - blocked on A2d.6',
        'not a line',
      ].join('\n'),
      'LEDGER.md',
    );
    expect(lines.map((line) => [line.id, line.status])).toEqual([
      ['A2d.4', 'done'],
      ['A2d.5', 'in_progress'],
      ['A2d.6', 'open'],
      [null, 'in_progress'],
      ['A2d.7', 'open'], // control: a detail line without a marker leaves it open
    ]);
    expect(lines[1]).toMatchObject({ phase: 'A2d', text: 'Inventory', source: { path: 'LEDGER.md', line: 3 } });
    expect(lines[1]?.detail).toEqual(['  - partial 2026-11-14: languages done']);
  });

  it('finds plan paths in any spelling of the Claude folder, and nothing else', () => {
    const text =
      'See ~/.claude/plans/a.md and /home/u/.claude/plans/b-c.md, $HOME/.claude/plans/d.md, /srv/claude/plans/e.md, ' +
      '~/.claude/plans/f.txt and ~/.claude/plan/g.md.';
    expect(findPlanReferences(text)).toEqual([
      '$HOME/.claude/plans/d.md',
      '/home/u/.claude/plans/b-c.md',
      '~/.claude/plans/a.md',
    ]);
    expect(findPlanReferences(text, '/srv/claude')).toContain('/srv/claude/plans/e.md');
  });

  it('reads memory frontmatter (type under metadata), and none when there is none', () => {
    const tree = fakeClaudeTree();
    const read = parseClaudeMemoryFrontmatter(tree[`projects/${FAKE_SLUG}/memory/feedback_tests_first.md`] ?? '');
    expect(read.frontmatter).toEqual({
      name: 'Tests first',
      description: 'Write the failing test before the fix',
      type: 'feedback',
    });
    expect(read.body.startsWith('Always add a failing test first.')).toBe(true);
    expect(parseClaudeMemoryFrontmatter('---\nname: "Quoted: yes"\ntype: weird\n---\nbody').frontmatter).toEqual({
      name: 'Quoted: yes',
      description: null,
      type: null,
    });
    expect(parseClaudeMemoryFrontmatter('# no frontmatter\n').frontmatter).toEqual({
      name: null,
      description: null,
      type: null,
    });
  });
});
