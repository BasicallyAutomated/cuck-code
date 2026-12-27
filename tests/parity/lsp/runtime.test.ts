/**
 * Diagnostics after the agent's edits reach the model by default (A5.4, PARITY "Built-in LSP integration giving
 * diagnostics to the model by default"): a scripted model plants a type error with `edit_file` on a real Node tool
 * host running the real TypeScript server, and the tool result in the model's NEXT request carries the error. With
 * the setting off (`LSP_SETTINGS`) the same turn carries none, and a host with no language server adds nothing. The
 * `lsp_*` tools themselves answer through the host, and a host without a server is a `gap`, never an empty answer.
 */
import { rm } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CODE_PROFILE,
  createRuntime,
  inProcessToolHost,
  type AgentSession,
  type ModeCeiling,
  type TurnIo,
} from '@cuckcode/agent-runtime';
import { done, fakePorts, manualClock, scriptedModel, type ScriptedReply } from '@cuckcode/agent-runtime/testing';
import { attachHostExtension } from '../../../packages/agent-runtime/src/tools/agents/extension.ts';
import { LSP_SETTINGS } from '../../../packages/agent-runtime/src/tools/lsp/after-edit.ts';
import { materialize } from '../../../packages/tool-host/conformance/factories.ts';
import { createNodeToolHost, type NodeToolHost } from '../../../packages/tool-host/src/node/index.ts';
import { AT, hasLanguageServer, lspFixture, MAIN_BROKEN_FROM, MAIN_BROKEN_TO, typescriptSpec } from './fixture.ts';

const SLOW = 120_000;
const CEILING: ModeCeiling = { max: 'bypass', reason: 'keys' };
const run = hasLanguageServer() ? describe : describe.skip;

const io: TurnIo = { emit: () => undefined, askPerson: () => Promise.resolve('allow_once') };

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
}, SLOW);

async function project(withServer: boolean): Promise<NodeToolHost> {
  const { root, base } = await materialize(lspFixture());
  const host = await createNodeToolHost({
    root,
    permissions: { mode: 'bypass', allowBypass: true },
    lsp: withServer ? { servers: [typescriptSpec()] } : false,
  });
  cleanups.push(async () => {
    await host.dispose();
    await rm(base, { recursive: true, force: true });
  });
  return host;
}

/** One turn: the model calls `tool` with `input`, then ends. Answers the tool result the model got next. */
async function turnWith(
  host: NodeToolHost,
  tool: string,
  input: unknown,
  options: { readonly diagnosticsAfterEdits?: boolean } = {},
): Promise<string> {
  const replies: ScriptedReply[] = [
    [{ type: 'tool_use', id: 'c1', name: tool, input }, done('tool_use')],
    [{ type: 'text.delta', text: 'done' }, done('end_turn')],
  ];
  const model = scriptedModel(replies);
  const ports = fakePorts({ model, toolHost: inProcessToolHost(host), clock: manualClock(1_000) });
  if (options.diagnosticsAfterEdits !== undefined)
    attachHostExtension(ports, LSP_SETTINGS, { diagnosticsAfterEdits: options.diagnosticsAfterEdits, waitMs: 20_000 });
  const runtime = createRuntime(ports, CODE_PROFILE, { jsonSchemaOf: () => ({}) });
  const session: AgentSession = await runtime.createSession({
    projectId: 'p1',
    title: 't',
    mode: 'bypass',
    ceiling: CEILING,
  });
  await runtime.runTurn(session.id, 'go', io, new AbortController().signal);
  const next = model.requests[1];
  if (next === undefined) throw new Error('the model was not called again after the tool');
  const results = next.messages.flatMap((message) => message.content).filter((part) => part.type === 'tool_result');
  const last = results.at(-1);
  if (last?.type !== 'tool_result') throw new Error('no tool result in the next request');
  return last.content;
}

const plant = { path: 'src/main.ts', old_string: MAIN_BROKEN_FROM, new_string: MAIN_BROKEN_TO };

run('diagnostics after an edit (Node host, TypeScript server)', () => {
  it(
    'the planted type error is in the tool result the model reads next',
    async () => {
      const host = await project(true);
      const content = await turnWith(host, 'edit_file', plant, { diagnosticsAfterEdits: true });
      const parsed = JSON.parse(content) as {
        result: { path: string };
        diagnostics: { problems: string[]; errors: number; pending: string[] };
      };
      expect(parsed.result.path).toBe('src/main.ts');
      expect(parsed.diagnostics.pending).toEqual([]);
      expect(parsed.diagnostics.errors).toBeGreaterThanOrEqual(1);
      expect(
        parsed.diagnostics.problems.some((line) => line.startsWith('src/main.ts:7:') && line.includes('2345')),
      ).toBe(true);
    },
    SLOW,
  );

  it(
    'is on by default: no setting attached, the error still rides along',
    async () => {
      const host = await project(true);
      const content = await turnWith(host, 'edit_file', plant);
      expect(content).toContain('2345');
    },
    SLOW,
  );

  it(
    'turned off, the same edit carries no diagnostics',
    async () => {
      const host = await project(true);
      const content = await turnWith(host, 'edit_file', plant, { diagnosticsAfterEdits: false });
      expect(content).not.toContain('2345');
      expect(content).not.toContain('diagnostics');
      expect(JSON.parse(content)).toMatchObject({ path: 'src/main.ts' });
    },
    SLOW,
  );

  it(
    'the lsp tools answer through the host',
    async () => {
      const host = await project(true);
      const content = await turnWith(host, 'lsp_definition', AT.addInTotal);
      expect(JSON.parse(content)).toMatchObject({
        server: 'typescript',
        locations: [{ path: 'src/math.ts', range: { start: { line: 1, column: 17 } } }],
      });
    },
    SLOW,
  );
});

describe('diagnostics after an edit: a host with no language server', () => {
  it(
    'adds nothing to the edit, and the lsp tools answer a gap',
    async () => {
      const host = await project(false);
      const edited = await turnWith(host, 'edit_file', plant);
      expect(edited).not.toContain('diagnostics');
      const asked = JSON.parse(await turnWith(host, 'lsp_symbols', { path: 'src/main.ts' })) as {
        error: string;
        message: string;
      };
      expect(asked.error).toBe('gap');
      expect(asked.message).toContain('no language server');
    },
    SLOW,
  );
});
