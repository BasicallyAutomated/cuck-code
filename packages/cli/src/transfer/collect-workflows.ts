/**
 * The bundle's workflow runs: each `<session>/subagents/workflows/<run>/journal.jsonl` (lines `{type: "started",
 * agentId, label, …}` and `{type: "result", agentId, result}`), the newest runs first up to the bound. An agent is
 * `done` with a result, `live` when it started and had none (it is NOT running after the transfer), `never_started`
 * when the script names its label and the journal never does (best effort: string-literal labels only). The script is
 * read as text, never run; its `export const meta` gives the run's name and description.
 */
import path from 'node:path';
import {
  CLAUDE_TRANSFER_PATHS as P,
  type ClaudeWorkflowAgent,
  type ClaudeWorkflowRun,
  type ClaudeWorkflowRunState,
  type ClaudeTransferSourceKind,
} from '../../../../src/api/contract/index.ts';
import type { BundleDraft } from './draft.ts';
import { byteLength, entries, fileFacts, jsonLine, linesForward, readHead, stringOf, timestampOf } from './read.ts';

export interface FoundRun {
  readonly sessionId: string;
  readonly runId: string;
  readonly runDir: string;
  readonly sessionDir: string;
  readonly mtimeMs: number;
}

const RUN_ID = /^[A-Za-z0-9._-]+$/;
const LABEL_CALL = /\bagent\s*\(\s*(['"`])((?:(?!\1)[^\\$\n])+)\1/g;
const LABEL_FIELD = /\blabel\s*:\s*(['"`])((?:(?!\1)[^\\$\n])+)\1/g;
const META_FIELD = (field: string): RegExp => new RegExp(`\\b${field}\\s*:\\s*(['"\`])((?:(?!\\1)[^\\\\\\n])*)\\1`);

/** A field of the script's `export const meta = { … }` (read as text), or null. */
export function metaField(script: string | null, field: string): string | null {
  const at = script?.search(/export\s+const\s+meta\b/) ?? -1;
  if (script === null || at < 0) return null;
  return META_FIELD(field).exec(script.slice(at, at + 4000))?.[2] ?? null;
}

export async function findRuns(projectDir: string): Promise<FoundRun[]> {
  const runs: FoundRun[] = [];
  for (const sessionId of (await entries(projectDir)).folders) {
    if (sessionId === 'memory') continue;
    const sessionDir = path.join(projectDir, sessionId);
    const workflows = path.join(sessionDir, 'subagents', 'workflows');
    for (const runId of (await entries(workflows)).folders) {
      if (!RUN_ID.test(runId)) continue;
      const runDir = path.join(workflows, runId);
      const journal = await fileFacts(path.join(runDir, 'journal.jsonl'));
      if (journal !== null) runs.push({ sessionId, runId, runDir, sessionDir, mtimeMs: journal.mtimeMs });
    }
  }
  return runs.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.runId < b.runId ? -1 : 1));
}

/** A label from the agent's `agent-<id>.meta.json`, when the journal gave none. */
async function metaLabel(runDir: string, agentId: string): Promise<string | null> {
  if (!RUN_ID.test(agentId)) return null;
  const absolute = path.join(runDir, `agent-${agentId}.meta.json`);
  if ((await fileFacts(absolute)) === null) return null;
  return stringOf(jsonLine((await readHead(absolute, 64 * 1024)).text)?.['label']);
}

/** The run's script (`<session>/workflows/scripts/<name>-<run>.js`), or null. */
async function findScript(sessionDir: string, runId: string): Promise<string | null> {
  const folder = path.join(sessionDir, 'workflows', 'scripts');
  const name = (await entries(folder)).files.find((file) => file === `${runId}.js` || file.endsWith(`-${runId}.js`));
  return name === undefined ? null : path.join(folder, name);
}

/** The run file's `status` (`<session>/workflows/<run>.json`), a hint for a run whose agents all finished. */
async function runStatus(sessionDir: string, runId: string): Promise<string | null> {
  const absolute = path.join(sessionDir, 'workflows', `${runId}.json`);
  const facts = await fileFacts(absolute);
  if (facts === null || facts.size > 8 * 1024 * 1024) return null;
  return stringOf(jsonLine((await readHead(absolute, facts.size)).text)?.['status']);
}

export function scriptLabels(script: string): string[] {
  const found: { label: string; at: number }[] = [];
  for (const pattern of [LABEL_CALL, LABEL_FIELD])
    for (const match of script.matchAll(pattern))
      if (match[2] !== undefined) found.push({ label: match[2], at: match.index });
  const labels: string[] = [];
  for (const { label } of found.sort((a, b) => a.at - b.at)) if (!labels.includes(label)) labels.push(label);
  return labels;
}

function runState(agents: readonly ClaudeWorkflowAgent[], status: string | null): ClaudeWorkflowRunState {
  if (agents.length === 0) return 'unknown';
  if (agents.some((agent) => agent.state === 'live')) return 'was_running';
  if (status !== null && /run|progress|active|start|pend/i.test(status)) return 'was_running';
  return agents.some((agent) => agent.state === 'done') ? 'finished' : 'unknown';
}

interface JournalAgent {
  agentId: string;
  label: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  result: string | null;
}

async function readJournal(runDir: string): Promise<JournalAgent[]> {
  const agents = new Map<string, JournalAgent>();
  for await (const line of linesForward(path.join(runDir, 'journal.jsonl'))) {
    const event = jsonLine(line);
    const agentId = stringOf(event?.['agentId']);
    if (event === null || agentId === null) continue;
    const at = timestampOf(event['at'] ?? event['timestamp'] ?? event['time']);
    const known = agents.get(agentId) ?? { agentId, label: null, startedAt: null, finishedAt: null, result: null };
    agents.set(agentId, known);
    if (event['type'] === 'started') {
      known.label ??= stringOf(event['label']);
      known.startedAt ??= at;
    } else if (event['type'] === 'result') {
      const result = event['result'];
      known.result = typeof result === 'string' ? result : JSON.stringify(result ?? null);
      known.finishedAt = at;
    }
  }
  return [...agents.values()];
}

/** Packs the newest runs; returns how many runs and agents it packed. */
export async function collectWorkflows(
  draft: BundleDraft,
  projectDir: string,
  /** A parent folder's runs (D12): the tag each run carries, and the runs matched to the repo. */
  from?: {
    readonly source: { readonly slug: string; readonly kind: ClaudeTransferSourceKind; readonly area: string | null };
    readonly only: ReadonlySet<string>;
  },
): Promise<{ readonly runs: number; readonly agents: number }> {
  const all = (await findRuns(projectDir)).filter(
    (run) =>
      (from === undefined || from.only.has(run.runId)) &&
      !draft.files.has(`${P.workflowsDir}/${run.runId}/run.json`) &&
      draft.chooser.keeps('workflow_run', run.runId, from?.source.slug ?? null),
  );
  const kept = all.slice(0, draft.bounds.maxWorkflowRuns);
  if (kept.length < all.length) draft.cut(P.workflowsDir, 'over_count', kept.length, all.length);
  let agentCount = 0;
  for (const found of kept) {
    const folder = `${P.workflowsDir}/${found.runId}`;
    const runFile = `${folder}/run.json`;
    const scriptPath = await findScript(found.sessionDir, found.runId);
    const script =
      scriptPath === null ? null : await draft.packFile(`${folder}/script.js`, scriptPath, draft.bounds.maxFileBytes);
    const agents: ClaudeWorkflowAgent[] = [];
    for (const entry of await readJournal(found.runDir)) {
      const label = entry.label ?? (await metaLabel(found.runDir, entry.agentId)) ?? entry.agentId;
      let result: string | null = null;
      let resultTruncated = false;
      const resultBytes = entry.result === null ? 0 : byteLength(entry.result);
      if (entry.result !== null) {
        const packed = draft.packField(
          runFile,
          `agents[${String(agents.length)}].result`,
          entry.result,
          draft.bounds.maxResultBytes,
        );
        result = packed.text;
        resultTruncated = packed.cut;
        if (packed.cut) draft.cut(runFile, 'result_cut', byteLength(packed.text), resultBytes);
      }
      agents.push({
        agentId: entry.agentId,
        label,
        state: entry.result === null ? 'live' : 'done',
        startedAt: entry.startedAt,
        finishedAt: entry.result === null ? null : entry.finishedAt,
        result,
        resultBytes,
        resultTruncated,
      });
    }
    if (script !== null && agents.length > 0)
      for (const label of scriptLabels(script))
        if (!agents.some((agent) => agent.label === label))
          agents.push({
            agentId: null,
            label,
            state: 'never_started',
            startedAt: null,
            finishedAt: null,
            result: null,
            resultBytes: 0,
            resultTruncated: false,
          });
    const run: ClaudeWorkflowRun = {
      runId: found.runId,
      sessionId: found.sessionId,
      name: metaField(script, 'name'),
      description: metaField(script, 'description'),
      script: script === null ? null : `${folder}/script.js`,
      state: runState(agents, await runStatus(found.sessionDir, found.runId)),
      agents,
      ...(from === undefined ? {} : { source: from.source }),
    };
    draft.json(runFile, run);
    agentCount += agents.length;
  }
  return { runs: kept.length, agents: agentCount };
}
