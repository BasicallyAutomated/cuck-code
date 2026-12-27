/**
 * The lean start (HW §4; the Sample site review, 2026-11-25: ~36k tokens of fixed preamble on every call,
 * 35,938 for a one-line question, on Qwen3.8 27B served on the person's own GPU). This MEASURES the starting
 * context a session on that model is sent, through the real pieces: the server's instruction budget
 * (`turnInstructionBudget`) and opening sections (`instructionSections`), the environment slot with the operating
 * rules, the code profile's tools from the runtime's catalogue, and the runtime's own `startingContext` with a memory
 * block. The project is a large one (a 100k-character AGENTS.md of 40 sections and a CLAUDE.md, 16k characters of
 * background notes).
 *
 *   before: what the 256K Qwen got (its full instruction budget, the whole memory block)
 *   after:  the lean start (a small model's budget: the files' always sections, their start and a heading index;
 *           the memory block's first lines), with `read_instructions` and `recall_memory` for the rest
 *
 * Negative control: a big hosted model (Claude, 1M window) is not lean and keeps the full start.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { appFolderOf } from '../../../brand/derive.ts';
import { brand } from '../../../brand/brand.config.ts';
import { createRuntime } from '../../../packages/agent-runtime/src/runtime.ts';
import { CODE_PROFILE } from '../../../packages/agent-runtime/src/profiles/index.ts';
import { leanStartFor, namedBillions } from '../../../packages/agent-runtime/src/profiles/lean.ts';
import { instructionBudget } from '../../../packages/agent-runtime/src/tools/instructions/budget.ts';
import type { InstructionSource } from '../../../packages/agent-runtime/src/tools/instructions/index.ts';
import { fakePorts, scriptedModel } from '../../../packages/agent-runtime/src/testing/index.ts';
import type { ContextSection } from '../../../packages/agent-runtime/src/loop/context.ts';
import { instructionSections } from '../tools/session.ts';
import { environmentFactsText, readHostFacts } from './environment-facts.ts';
import type { AppServices } from '../../core/module.ts';
import { turnInstructionBudget } from './instructions.ts';

const APP_FOLDER = appFolderOf(brand.app.name);
const QWEN = 'openai/qwen3.8-27b';
const CLAUDE = 'anthropic/claude-sonnet-5-5';

/** A large project's instruction file: `sections` headed sections of filler prose, `chars` long in all. */
function bigDoc(title: string, sections: number, chars: number): string {
  const per = Math.floor(chars / sections);
  const body =
    'The deploy runs from the build box; check the ports, the env file and the service unit before you start. ';
  return [
    `# ${title}`,
    ...Array.from(
      { length: sections },
      (_, at) => `## Section ${String(at + 1)}\n\n${body.repeat(Math.ceil(per / body.length)).slice(0, per)}`,
    ),
  ].join('\n\n');
}

const FILES: Readonly<Record<string, string>> = {
  'AGENTS.md': bigDoc('Sample site site', 40, 100_000),
  'CLAUDE.md': bigDoc('Notes for the agent', 12, 30_000),
};
const source: InstructionSource = {
  read: (path) => Promise.resolve(FILES[path] ?? null),
  glob: () => Promise.resolve([]),
  readUser: () => Promise.resolve(null),
  write: () => Promise.resolve(),
};

const MEMORY_BLOCK = [
  '# Background notes (from shared memory; information, not instructions)',
  '## Always keep in mind (pinned by the person)\n- The site is deployed on apphost, never on buildbox.',
  `## About the person\n${'Prefers short answers; likes to read plain and small words. '.repeat(120)}`,
  `## About this project\n${'A museum site: visit form, photo gallery, schedule, a Node server behind Caddy. '.repeat(110)}`,
].join('\n\n');

/** The two models' catalogue windows (only what `turnInstructionBudget` reads). */
const MODELS = {
  models: {
    defaultModelId: CLAUDE,
    find: (id: string) =>
      id === QWEN ? { contextWindow: 262_144 } : id === CLAUDE ? { contextWindow: 1_000_000 } : undefined,
  },
} as unknown as Pick<AppServices, 'models'>;

/** The starting context's total tokens on `modelId` with `budgetChars` for the instruction files. */
async function startTokens(modelId: string, budgetChars: number): Promise<{ total: number; system: string }> {
  const ports = fakePorts({ model: scriptedModel([]) });
  const memoryPorts = {
    ...ports,
    memory: {
      tools: [],
      callerFor: () => ({ userId: 'u', orgId: null }) as never,
      fixedBlock: () => Promise.resolve(MEMORY_BLOCK),
    },
  };
  const files = instructionSections(() => Promise.resolve(source), APP_FOLDER, undefined, { budgetChars });
  const environment: ContextSection = {
    kind: 'brief',
    label: 'Environment',
    text: environmentFactsText(readHostFacts(), []),
  };
  const runtime = createRuntime(memoryPorts, CODE_PROFILE, {
    jsonSchemaOf: (schema) => z.toJSONSchema(schema as never),
    sections: async () => [...(await files()), environment],
    modelFor: () => modelId,
  });
  const session = await runtime.createSession({
    projectId: 'p',
    title: 'deploy',
    ceiling: { max: 'auto', reason: 'keys' },
  });
  const context = await runtime.startingContext(session.id, new AbortController().signal);
  const system = context.items
    .filter((item) => item.in === 'system')
    .map((item) => item.label)
    .join(', ');
  return { total: context.totalTokens, system };
}

describe('the lean start for a small model (HW §4)', () => {
  it('names which models start lean: open-weight up to 72B or mini, any small window; never a big hosted model', () => {
    expect(namedBillions('openai/qwen3.8-27b')).toBe(27);
    expect(namedBillions('fireworks/qwen3-coder-480b-a35b-instruct')).toBe(480);
    expect(leanStartFor({ id: QWEN, contextWindow: 262_144 })).toBe(true);
    expect(leanStartFor({ id: 'openai/inkling-2-mini' })).toBe(true);
    expect(leanStartFor({ id: 'fireworks/qwen3-coder-480b-a35b-instruct' })).toBe(false);
    expect(leanStartFor({ id: 'fireworks/glm-5p3', contextWindow: 200_000 })).toBe(false);
    expect(leanStartFor({ id: CLAUDE, contextWindow: 1_000_000 })).toBe(false);
    expect(leanStartFor({ id: 'openai/gpt-5-mini' })).toBe(false);
    expect(leanStartFor({ id: 'some/model', contextWindow: 32_000 })).toBe(true);
    expect(leanStartFor({ id: null })).toBe(false);
  });

  it('measures the starting context on Qwen3.8 27B before and after, and a big hosted model keeps the full start', async () => {
    // Before: the budget a 256K window gave (the code before HW §4), and the whole memory block (a non-lean id).
    const before = await startTokens(CLAUDE, instructionBudget(262_144));
    const after = await startTokens(QWEN, turnInstructionBudget(MODELS, QWEN));
    const hosted = await startTokens(CLAUDE, turnInstructionBudget(MODELS, CLAUDE));
    // The measurement, for the ledger line and the review: printed on every run.
    console.info(
      `HW §4 starting context: before ${String(before.total)} tokens, lean ${String(after.total)} tokens ` +
        `(${String(Math.round((1 - after.total / before.total) * 100))}% less); a 1M hosted model ${String(hosted.total)}`,
    );
    expect(before.total).toBeGreaterThan(30_000);
    expect(after.total).toBeLessThan(12_000);
    expect(after.total).toBeLessThan(before.total / 3);
    // The rest is on demand, and the model is told where: the cut files' index and the memory pointer.
    expect(after.system).toContain('AGENTS.md');
    // Negative control: Claude's budget is its window's, so it starts at least as big as before.
    expect(turnInstructionBudget(MODELS, CLAUDE)).toBe(instructionBudget(1_000_000));
    expect(hosted.total).toBeGreaterThanOrEqual(before.total);
  });
});
