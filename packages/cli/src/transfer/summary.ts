/**
 * What the person sees before anything is sent: each part's count and size, what the secret scan removed (by place,
 * never the value) and what the bounds left out.
 */
import {
  CLAUDE_TRANSFER_PATHS as P,
  claudeTransferShortId,
  type ClaudeTransferCut,
  type ClaudeTransferExclusionReason,
  type ClaudeTransferItemKind,
  type ClaudeTransferRedaction,
  type ClaudeWorkflowRun,
} from '../../../../src/api/contract/index.ts';
import { say } from '../copy.ts';
import type { ExportedBundle } from './export.ts';
import { inheritedId } from './inherited.ts';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type CutKey =
  'transfer.cutFile' | 'transfer.cutCount' | 'transfer.cutTurns' | 'transfer.cutResult' | 'transfer.cutTurn';
const CUT_COPY: Readonly<Record<ClaudeTransferCut, CutKey>> = {
  file_too_large: 'transfer.cutFile',
  over_count: 'transfer.cutCount',
  turns_cut: 'transfer.cutTurns',
  result_cut: 'transfer.cutResult',
  turn_cut: 'transfer.cutTurn',
};

/** Where a redaction was, as a person reads it: `memory/x.md:7`, `transcripts/s.json turns[2].text`. */
export const placeOf = (redaction: ClaudeTransferRedaction): string =>
  redaction.line !== null
    ? `${redaction.path}:${String(redaction.line)}`
    : `${redaction.path} ${redaction.field ?? ''}`.trim();

type ExclusionKey =
  | 'transfer.leftPattern'
  | 'transfer.leftPicked'
  | 'transfer.leftPartOff'
  | 'transfer.leftParentNotPicked'
  | 'transfer.leftMissing';
const EXCLUSION_COPY: Readonly<Record<ClaudeTransferExclusionReason, ExclusionKey>> = {
  pattern: 'transfer.leftPattern',
  picked: 'transfer.leftPicked',
  part_off: 'transfer.leftPartOff',
  parent_not_picked: 'transfer.leftParentNotPicked',
  missing: 'transfer.leftMissing',
};
type KindKey =
  | 'transfer.kindMemory'
  | 'transfer.kindPlan'
  | 'transfer.kindTranscript'
  | 'transfer.kindWorkflowRun'
  | 'transfer.kindLedger'
  | 'transfer.kindInherited';
const KIND_COPY: Readonly<Record<ClaudeTransferItemKind, KindKey>> = {
  memory: 'transfer.kindMemory',
  plan: 'transfer.kindPlan',
  transcript: 'transfer.kindTranscript',
  workflow_run: 'transfer.kindWorkflowRun',
  ledger: 'transfer.kindLedger',
  inherited_instructions: 'transfer.kindInherited',
};

/** Every packed item with its short id (what `--exclude` takes), by part (D11). */
export function itemLines(bundle: ExportedBundle): string[] {
  const names = [...bundle.files.keys()].sort();
  const lines: string[] = [];
  const list = (kind: ClaudeTransferItemKind, ids: readonly string[]): void => {
    if (ids.length === 0) return;
    lines.push(say('transfer.itemsOf', { kind: say(KIND_COPY[kind]), count: ids.length }));
    for (const id of ids) lines.push(say('transfer.item', { short: claudeTransferShortId(kind, id), id }));
  };
  const base = (name: string): string => name.slice(name.lastIndexOf('/') + 1);
  list('memory', names.filter((name) => name.startsWith(`${P.memoryDir}/`) && !name.endsWith('/MEMORY.md')).map(base));
  list('plan', names.filter((name) => name.startsWith(`${P.plansDir}/`)).map(base));
  list(
    'transcript',
    names.filter((name) => name.startsWith(`${P.transcriptsDir}/`)).map((name) => base(name).replace(/\.json$/, '')),
  );
  list(
    'workflow_run',
    names
      .filter((name) => name.startsWith(`${P.workflowsDir}/`) && name.endsWith('/run.json'))
      .map((name) => name.split('/')[1] ?? ''),
  );
  return lines;
}

/** Parent folder offers, inherited instructions, exclusions, foreign notes and the repo's git (D11–D14). */
export function choiceLines(bundle: ExportedBundle): string[] {
  const { manifest } = bundle;
  const lines: string[] = [];
  for (const parent of bundle.parents) {
    const ref = manifest.sources?.find((source) => source.slug === parent.slug);
    const count = (kind: string) => parent.items.filter((item) => item.kind === kind).length;
    lines.push(
      say('transfer.parentOffer', {
        chats: count('transcript'),
        notes: count('memory'),
        runs: count('workflow_run'),
        path: parent.path,
        included: ref?.included === true ? say('transfer.siblingIncluded') : '',
      }),
    );
    for (const item of parent.items)
      lines.push(
        say('transfer.parentItem', {
          kind: say(KIND_COPY[item.kind]),
          short: claudeTransferShortId(item.kind, item.id),
          reasons: item.reasons.join(', '),
        }),
      );
  }
  if (bundle.parents.some((parent) => manifest.sources?.find((s) => s.slug === parent.slug)?.included !== true))
    lines.push(say('transfer.parentHint'));
  for (const one of manifest.inheritedInstructions ?? [])
    lines.push(
      say(one.oversized ? 'transfer.inheritedOversized' : 'transfer.inherited', {
        file: one.file,
        path: one.original,
        id: inheritedId(one.depth),
        bytes: formatBytes(one.bytes),
      }),
    );
  const excluded = (manifest.excluded ?? []).filter((one) => one.reason !== 'parent_not_picked');
  if (excluded.length > 0) {
    lines.push(say('transfer.leftOut', { count: excluded.length }));
    for (const one of excluded)
      lines.push(
        say(EXCLUSION_COPY[one.reason], {
          kind: say(KIND_COPY[one.kind]),
          short: claudeTransferShortId(one.kind, one.id),
          pattern: one.pattern ?? '',
        }),
      );
  }
  if ((manifest.foreign ?? []).length > 0) {
    lines.push(say('transfer.foreign'));
    for (const one of manifest.foreign ?? [])
      lines.push(say('transfer.foreignAt', { note: one.path, other: one.otherRepo }));
    lines.push(say('transfer.foreignHint'));
  }
  const git = manifest.git;
  if (git !== undefined) {
    const commit = git.head.commit.slice(0, 12);
    const branch = git.head.branch ?? say('transfer.gitDetached');
    if (git.history.mode === 'kept') lines.push(say('transfer.gitKept', { branch, commit, ...git.history }));
    else {
      lines.push(
        say(git.history.reason === 'secret_found' ? 'transfer.gitHeadOnlySecret' : 'transfer.gitHeadOnly', {
          branch,
          commit,
          reason: git.history.reason ?? '',
        }),
      );
    }
    for (const finding of git.history.findings)
      lines.push(
        say('transfer.gitFinding', { commit: finding.commit.slice(0, 12), path: finding.path, rule: finding.rule }),
      );
    if (git.history.mode === 'head_only' && git.history.reason === 'secret_found')
      lines.push(say('transfer.gitKeepHint'));
    if (bundle.git?.secretAtHead === true) lines.push(say('transfer.gitSecretAtHead'));
    if (git.uncommitted !== null) lines.push(say('transfer.uncommittedCarried', git.uncommitted));
    else if (manifest.choices?.uncommitted === false) lines.push(say('transfer.uncommittedSkipped'));
    for (const finding of bundle.git?.uncommittedRefused ?? [])
      lines.push(say('transfer.uncommittedRefused', { path: finding.path, rule: finding.rule }));
    if (git.nestedIn !== null) lines.push(say('transfer.nestedIn', { outer: git.nestedIn }));
  }
  return lines;
}

export function summaryLines(bundle: ExportedBundle, sourceDir: string): string[] {
  const { manifest, files } = bundle;
  const sizeUnder = (prefix: string): string =>
    formatBytes(
      manifest.files.filter((file) => file.path.startsWith(prefix)).reduce((sum, file) => sum + file.bytes, 0),
    );
  const runs = [...files]
    .filter(([name]) => name.startsWith(`${P.workflowsDir}/`) && name.endsWith('/run.json'))
    .map(([, text]) => JSON.parse(text) as ClaudeWorkflowRun);
  const agents = runs.flatMap((run) => run.agents);
  const { counts, parts } = manifest;
  const lines = [
    say('transfer.title', { path: manifest.source.projectPath }),
    say('transfer.source', { dir: sourceDir }),
  ];
  if (manifest.sources?.[0]?.included === false) lines.push(say('transfer.noOwnFolder'));
  const missing = (part: string): string => say('transfer.partMissing', { part });
  lines.push(
    parts.memory
      ? say('transfer.partMemory', { count: counts.memoryFiles, bytes: sizeUnder(`${P.memoryDir}/`) })
      : missing(P.memoryDir),
    parts.instructions
      ? say('transfer.partInstructions', { count: counts.instructionFiles, bytes: sizeUnder(`${P.instructionsDir}/`) })
      : missing('CLAUDE.md'),
  );
  if (parts.userInstructions) lines.push(say('transfer.partUser'));
  lines.push(
    parts.plans
      ? say('transfer.partPlans', { count: counts.plans, bytes: sizeUnder(`${P.plansDir}/`) })
      : missing(P.plansDir),
    ...manifest.plans.flatMap((plan) =>
      plan.rebuilt === undefined
        ? []
        : [
            say('transfer.planRebuilt', {
              name: plan.path.slice(plan.path.lastIndexOf('/') + 1),
              writes: plan.rebuilt.writes,
              applied: plan.rebuilt.editsApplied,
              skipped: plan.rebuilt.editsSkipped,
            }),
          ],
    ),
    parts.ledger ? say('transfer.partLedger', counts.ledger) : missing('LEDGER'),
    parts.workflows
      ? say('transfer.partWorkflows', {
          runs: counts.workflowRuns,
          agents: counts.agents,
          live: agents.filter((agent) => agent.state === 'live').length,
          never: agents.filter((agent) => agent.state === 'never_started').length,
        })
      : missing(P.workflowsDir),
    parts.transcripts
      ? say('transfer.partTranscripts', {
          turns: counts.turns,
          sessions: counts.transcripts,
          bytes: sizeUnder(`${P.transcriptsDir}/`),
        })
      : missing(P.transcriptsDir),
    say('transfer.bundle', { files: files.size, bytes: formatBytes(bundle.zip.length) }),
  );
  lines.push(...itemLines(bundle));
  const siblings = (manifest.sources ?? []).filter(
    (source) => source.kind === 'subfolder' || source.kind === 'worktree',
  );
  if (siblings.length > 0) {
    lines.push(say('transfer.siblings', { count: siblings.length }));
    for (const sibling of siblings) {
      const shared = {
        slug: sibling.slug,
        transcripts: sibling.transcripts,
        memory: sibling.memoryFiles,
        included: sibling.included ? say('transfer.siblingIncluded') : '',
      };
      lines.push(
        sibling.kind === 'subfolder'
          ? say('transfer.siblingSubfolder', { ...shared, area: sibling.area ?? '' })
          : say('transfer.siblingWorktree', { ...shared, path: sibling.path }),
      );
    }
    if (siblings.some((sibling) => !sibling.included)) lines.push(say('transfer.siblingsHint'));
  }
  lines.push(...choiceLines(bundle));
  const redactions = JSON.parse(files.get(P.redactions) ?? '[]') as ClaudeTransferRedaction[];
  if (redactions.length === 0) lines.push(say('transfer.noSecrets'));
  else {
    lines.push(say('transfer.secrets', { count: redactions.length }));
    for (const redaction of redactions)
      lines.push(say('transfer.secretAt', { place: placeOf(redaction), rule: redaction.rule }));
  }
  if (manifest.truncated.length > 0) {
    lines.push(say('transfer.cuts'));
    for (const cut of manifest.truncated)
      lines.push(
        say('transfer.cutAt', {
          path: cut.path,
          what: say(CUT_COPY[cut.reason], { kept: cut.kept, total: cut.total }),
        }),
      );
  }
  return lines;
}
