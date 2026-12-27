/**
 * A stand-in vendor for the analysis subagents (verify-project-import's analysis legs): it answers each subagent by
 * its role (found from the task it was given), reads one project file through the real read tool first, and records
 * every request it was sent, so a check can prove what reached "the vendor". `greedy` roles never finish: they keep
 * calling a tool until the crew stops them, which is what the budget check needs. `standInVendor` is the same play
 * one layer further out: a vendor adapter behind the REAL billed port (A2d.3, A2d.6), so the blocks are the port's.
 */
import type { ModelEvent, ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import type { ModelEvent as WireEvent, ModelRequest as WireRequest } from '../../core/llm/types.ts';
import type { BillingDeps } from '../accounts/billing.ts';
import { sessionOfContext } from '@cuckcode/agent-runtime/subagents';
import type { CodeImportAnalysisRole } from '../../../src/api/contract/index.ts';
import type { AnalysisModel } from './analysis/run.ts';
import { ANALYSIS_ROLES } from './analysis/roles.ts';

const done = (stopReason: 'end_turn' | 'tool_use'): ModelEvent => ({
  type: 'done',
  stopReason,
  modelId: 'stand-in',
  tier: null,
  usage: { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
  hops: [],
});

/** Each role's answer: one JSON object in its role's shape. */
export const ANSWERS: Readonly<Record<CodeImportAnalysisRole, unknown>> = {
  architect: {
    brief: 'A small shop front built with Vite and React.',
    modules: [{ path: 'src', purpose: 'The app' }],
  },
  instructions: { instructions: 'Use pnpm. Keep functions small.', sources: ['CLAUDE.md', '.cursor/rules/style.mdc'] },
  memories: {
    memories: [
      { kind: 'fact', text: 'The shop sells socks.', source: '.serena/memories/core.md:1', confidence: 0.9 },
      { kind: 'procedure', text: 'Release with pnpm build then deploy.', source: 'docs/notes.md:2', confidence: 0.4 },
      {
        kind: 'preference',
        text: 'Prefers small functions.',
        source: '.cursor/rules/style.mdc:1',
        confidence: 0.8,
        personal: true,
      },
    ],
  },
  build: { definitionOfDone: ['vitest run'], notes: 'vite build needs network for its first install.' },
  tasks: { tasks: [{ title: 'Add a checkout page', detail: 'From the backlog.', source: 'TODO.md:1' }] },
  converter: {
    skills: [{ name: 'release', source: '.claude/commands/release.md', body: 'Build, then deploy.' }],
    roles: [],
    hooks: [{ event: 'PreToolUse', command: 'scripts/guard.sh', source: '.claude/settings.json' }],
    mcpServers: [],
  },
};

export interface StandIn {
  readonly analysis: AnalysisModel;
  /** Every request as text: system prompt, messages and tool results. */
  readonly seen: string[];
  /** Calls per role. */
  readonly calls: Map<CodeImportAnalysisRole, number>;
  /** Answers to send instead of ANSWERS (a re-import's changed material). */
  answers: Partial<Record<CodeImportAnalysisRole, unknown>>;
  /** Roles that never answer (they call a tool until the crew stops them). */
  readonly greedy: Set<CodeImportAnalysisRole>;
}

function roleOf(request: ModelRequest): CodeImportAnalysisRole | null {
  const first = JSON.stringify(request.messages[0] ?? '');
  // Compared as JSON text: the message is serialized, so quotes in an ask are escaped there too.
  return ANALYSIS_ROLES.find((role) => first.includes(JSON.stringify(role.ask.slice(0, 60)).slice(1, -1)))?.key ?? null;
}

/** The stand-in: each call costs `priceUsd`; roles in `greedy` never answer. */
export function standIn(options: { readonly priceUsd: number }): StandIn {
  const seen: string[] = [];
  const calls = new Map<CodeImportAnalysisRole, number>();
  const bySession = new Map<string, number>();
  const state: StandIn = {
    seen,
    calls,
    answers: {},
    greedy: new Set(),
    analysis: {
      price: () => options.priceUsd,
      model: {
        async *stream(request) {
          await Promise.resolve();
          seen.push(JSON.stringify({ system: request.system, messages: request.messages }));
          const role = roleOf(request);
          const session = sessionOfContext(request.ledger);
          const n = (bySession.get(session) ?? 0) + 1;
          bySession.set(session, n);
          if (role !== null) calls.set(role, (calls.get(role) ?? 0) + 1);
          if (role !== null && state.greedy.has(role)) {
            // Slow, so an interruption can land while it works.
            await new Promise((resolve) => setTimeout(resolve, 40));
            yield { type: 'tool_use', id: `c${String(n)}`, name: 'list_project_files', input: {} };
            yield done('tool_use');
            return;
          }
          if (n === 1) {
            yield { type: 'tool_use', id: 'c1', name: 'read_project_file', input: { path: 'src/config.ts' } };
            yield done('tool_use');
            return;
          }
          const answer = role === null ? {} : (state.answers[role] ?? ANSWERS[role]);
          yield { type: 'text.delta', text: `Here it is.\n${JSON.stringify(answer)}` };
          yield done('end_turn');
        },
      } satisfies ModelPort,
    },
  };
  return state;
}

// ── the stand-in VENDOR behind the real billed port (blocks.test.ts) ──────────────────────────────────────────────

/** One request the stand-in vendor was sent: as which vendor and model, for which role, and all it held as text. */
export interface VendorCall {
  readonly vendor: string;
  readonly model: string;
  readonly role: CodeImportAnalysisRole | null;
  readonly text: string;
}

export interface StandInVendor {
  /** The billing's vendor adapter for every opened key: the stand-in, whatever the vendor. */
  readonly providerFor: NonNullable<BillingDeps['providerFor']>;
  readonly calls: VendorCall[];
}

function wireRole(request: WireRequest): CodeImportAnalysisRole | null {
  const first = JSON.stringify(request.messages[0] ?? '');
  return ANALYSIS_ROLES.find((role) => first.includes(JSON.stringify(role.ask.slice(0, 60)).slice(1, -1)))?.key ?? null;
}

/**
 * A vendor that plays each analysis subagent over the wire (core/llm's provider shape): its first answer reads one
 * project file through the real read tool, its second is the role's JSON (ANSWERS). Stateless: it decides from the
 * conversation it is sent, as a real vendor would.
 */
export function standInVendor(): StandInVendor {
  const calls: VendorCall[] = [];
  return {
    calls,
    providerFor: (options) => ({
      id: 'stand-in',
      // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
      async *stream(request): AsyncGenerator<WireEvent> {
        const role = wireRole(request);
        calls.push({
          vendor: options.vendor,
          model: request.model,
          role,
          text: JSON.stringify({ system: request.system ?? '', messages: request.messages }),
        });
        const answered = request.messages.some((message) =>
          message.content.some((part) => part.type === 'tool_result'),
        );
        if (!answered) {
          yield {
            type: 'tool_call',
            id: 'c1',
            name: 'read_project_file',
            input: JSON.stringify({ path: 'src/main.ts' }),
          };
          yield { type: 'usage', inputTokens: 40, outputTokens: 10 };
          yield { type: 'done', reason: 'tool_calls' };
          return;
        }
        yield { type: 'text', text: `Here it is.\n${JSON.stringify(role === null ? {} : ANSWERS[role])}` };
        yield { type: 'usage', inputTokens: 60, outputTokens: 40 };
        yield { type: 'done', reason: 'stop' };
      },
    }),
  };
}
