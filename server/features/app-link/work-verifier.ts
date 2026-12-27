/**
 * The verifier of handed-off work (P.6, P.7; DESIGN § Plan in Launch Site, item 4: "the session cannot finish its own
 * task"). When the agent's turn ends, a SEPARATE checker session in the same project, read-only (`plan` mode), is given
 * the task, its definition of done (the hand-off's acceptance notes, plus the project's stored definition of done when
 * it has one) and the agent's own report, and must answer with a verdict line:
 *
 *   VERDICT: PASS — <why>      or      VERDICT: FAIL — <what is missing>
 *
 * Anything else (no verdict, a turn that errored or never ended) is a FAIL: work is never reported done unchecked.
 * The checker session is started through the sessions' own API (./ops/sessions.ts › startSession, the Code API as the
 * local person), like every session the link starts.
 */
import type { DoneDefinition } from '../../../packages/agent-runtime/src/contract/done.ts';
import type { AppServices } from '../../core/module.ts';
import { definitionReader } from '../done-definitions/service.ts';
import type { EventRelay } from './events.ts';
import { startSession } from './ops/sessions.ts';
import { waitForTurn, type TurnWait } from './work-turns.ts';
import type { StoredWork } from './work-store.ts';

export interface WorkVerdict {
  readonly pass: boolean;
  /** The verifier's own words (its verdict line and why), for the report and for the agent's next try. */
  readonly why: string;
  /** The checker's session, when one ran. */
  readonly checkerSessionId: string | null;
}

export interface WorkVerifier {
  verify(work: StoredWork, agentReport: string, signal: AbortSignal): Promise<WorkVerdict>;
}

/** The marker the checker must answer with (also how a test's scripted model recognises a checker turn). */
export const VERDICT_MARKER = 'VERDICT:';

/** A verdict line: it must START the line (an instruction that only quotes one, as in the prompt, never counts). */
const VERDICT = /^\s*[*_>`#-]*\s*VERDICT:\s*(PASS|FAIL)\b[\s—–:*-]*(.*)$/i;

/** The verdict in a checker's answer; a missing or unreadable one is a FAIL. */
export function readVerdict(text: string): { readonly pass: boolean; readonly why: string } {
  const lines = text.split('\n');
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const match = VERDICT.exec(lines[index] ?? '');
    if (match !== null) {
      const pass = (match[1] ?? '').toUpperCase() === 'PASS';
      return { pass, why: (match[2] ?? '').trim() || (pass ? 'the checker agreed' : 'the checker disagreed') };
    }
  }
  return { pass: false, why: 'the checker gave no verdict' };
}

function storedChecks(definition: DoneDefinition | null): string[] {
  if (definition === null || definition.checks.length === 0) return [];
  const required = new Set(definition.required);
  return definition.checks.map((check) => {
    const must = required.has(check.id) ? 'required' : 'reported only';
    switch (check.kind) {
      case 'tests':
        return `- ${check.id} (tests, ${must}): ${check.command ?? 'the project’s own test command'}`;
      case 'build':
        return `- ${check.id} (build, ${must}): ${check.command}`;
      case 'command':
        return `- ${check.id} (${check.label}, ${must}): \`${check.command}\` exits ${String(check.expectExit)}`;
      case 'preview':
        return `- ${check.id} (preview, ${must}): ${check.path} answers ${String(check.expectStatus)}`;
      case 'invariants':
        return `- ${check.id} (invariants, ${must})`;
    }
  });
}

/** What the checker is asked. */
export function checkerPrompt(work: StoredWork, agentReport: string, checks: readonly string[]): string {
  return [
    `You are the verifier of a task another agent worked on in this project: ${work.title}`,
    '',
    'You did not do the work and you change nothing: read the project and, where you can, run its checks.',
    '',
    'The definition of done:',
    work.goal.trim() === '' ? '(none given beyond the task itself)' : work.goal.trim(),
    ...(checks.length === 0 ? [] : ['', 'The project’s own definition of done:', ...checks]),
    '',
    'What the agent reported (its own words, not evidence):',
    agentReport.trim() === '' ? '(nothing)' : agentReport.trim().slice(0, 8000),
    '',
    `End your answer with exactly one line: "${VERDICT_MARKER} PASS — <why>" when every part of the definition of done`,
    `is met, or "${VERDICT_MARKER} FAIL — <what is missing>" when any part is not.`,
  ].join('\n');
}

/** The real verifier: a read-only checker session (see above). */
export function checkerVerifier(services: AppServices, relay: EventRelay, wait: () => TurnWait): WorkVerifier {
  const definitions = definitionReader(services);
  return {
    async verify(work, agentReport, signal) {
      const checks = storedChecks(await definitions(work.projectId));
      const started = await startSession(services, relay, {
        projectId: work.projectId,
        title: `Verify: ${work.title}`.slice(0, 200),
        permissionMode: 'plan',
        prompt: checkerPrompt(work, agentReport, checks),
      });
      if (started.messageId === null) {
        return { pass: false, why: 'the checker did not start', checkerSessionId: started.sessionId };
      }
      const ended = await waitForTurn(services, started.sessionId, started.messageId, wait(), signal);
      if (ended === null)
        return { pass: false, why: 'the checker did not finish', checkerSessionId: started.sessionId };
      if (ended.status === 'error') {
        return { pass: false, why: 'the checker’s turn failed', checkerSessionId: started.sessionId };
      }
      return { ...readVerdict(ended.text), checkerSessionId: started.sessionId };
    },
  };
}
