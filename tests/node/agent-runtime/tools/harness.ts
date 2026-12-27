/** A runtime over a REAL Node tool host in a temp project: the parity tools run for real, the model is scripted. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  CODE_PROFILE,
  createRuntime,
  inProcessToolHost,
  type ActionRequest,
  type AgentRuntime,
  type AgentSession,
  type ModeCeiling,
  type RuntimeEvent,
  type SurfaceProfile,
  type TurnIo,
} from '@cuckcode/agent-runtime';
import type { RuntimeOptions } from '@cuckcode/agent-runtime';
import { fakePorts, manualClock, scriptedModel, type ScriptedReply } from '@cuckcode/agent-runtime/testing';
import type { AgentToolContext, AnyAgentTool } from '@cuckcode/agent-runtime/tools';
import type { RuntimePorts } from '@cuckcode/agent-runtime/ports';
import { createNodeToolHost, type NodeToolHost } from '../../../../packages/tool-host/src/node/index.ts';
import type { PermissionDecision, PermissionMode } from '../../../../packages/tool-host/src/protocol/index.ts';

export const CEILING: ModeCeiling = { max: 'bypass', reason: 'keys' };

export interface Rig {
  readonly root: string;
  readonly host: NodeToolHost;
  readonly ports: RuntimePorts;
  readonly runtime: AgentRuntime;
  readonly model: ReturnType<typeof scriptedModel>;
  readonly events: RuntimeEvent[];
  readonly asked: ActionRequest[];
  readonly io: TurnIo;
  session(mode?: 'ask' | 'bypass' | 'plan' | 'acceptEdits'): Promise<AgentSession>;
  /** Runs one tool as a model call would, outside a turn. */
  run(name: string, input: unknown, session: AgentSession): ReturnType<AnyAgentTool['execute']>;
  cleanup(): Promise<void>;
}

export async function rig(
  options: {
    readonly files?: Readonly<Record<string, string>>;
    readonly replies?: readonly ScriptedReply[];
    readonly answer?: PermissionDecision;
    readonly mode?: PermissionMode;
    readonly runtime?: Partial<RuntimeOptions>;
    readonly profile?: Partial<SurfaceProfile>;
    readonly ports?: Partial<RuntimePorts>;
  } = {},
): Promise<Rig> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cc11-'));
  for (const [name, content] of Object.entries(options.files ?? {})) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), content);
  }
  const answer = options.answer ?? 'allow_once';
  const host = await createNodeToolHost({
    root,
    permissions: { mode: options.mode ?? 'bypass', allowBypass: true, ask: () => Promise.resolve(answer) },
  });
  const model = scriptedModel(options.replies ?? []);
  const ports = fakePorts({ model, toolHost: inProcessToolHost(host), clock: manualClock(1_000), ...options.ports });
  const profile: SurfaceProfile = { ...CODE_PROFILE, maxStepsPerTurn: 12, ...options.profile };
  const runtime = createRuntime(ports, profile, { jsonSchemaOf: () => ({}), ...options.runtime });
  const events: RuntimeEvent[] = [];
  const asked: ActionRequest[] = [];
  const io: TurnIo = {
    emit: (event) => events.push(event),
    askPerson: (request) => {
      asked.push(request);
      return Promise.resolve(answer);
    },
  };
  return {
    root,
    host,
    ports,
    runtime,
    model,
    events,
    asked,
    io,
    session: (mode = 'bypass') => runtime.createSession({ projectId: 'p1', title: 't', mode, ceiling: CEILING }),
    async run(name, input, session) {
      const tool = runtime.catalogue.get(name);
      if (tool === undefined) throw new Error(`no tool ${name}`);
      const checked = await tool.input['~standard'].validate(input);
      if (checked.issues !== undefined)
        return { ok: false, reason: 'invalid', message: checked.issues.map((i) => i.message).join('; ') };
      const context: AgentToolContext = {
        session,
        ports,
        ledger: session.ledger,
        signal: new AbortController().signal,
        emitPart: () => undefined,
      };
      return tool.execute(context, checked.value);
    },
    async cleanup() {
      await host.dispose();
      await rm(root, { recursive: true, force: true });
    },
  };
}
