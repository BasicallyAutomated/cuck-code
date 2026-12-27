/**
 * Local mode's records as the contract's (the same shapes a server answers, so the CLI's terminal UI, headless output
 * and resume work unchanged): a session as a `CodeSession`, a turn as its two messages, a step as its parts. Pure.
 */
import { thinkingPartOfStep, type AgentSession, type Step, type Turn } from '@cuckcode/agent-runtime';
import type { CodeProject, CodeSession, Message, MessagePart } from '../../../../src/api/contract/index.ts';
import type { LocalProject } from './store.ts';

const iso = (ms: number): string => new Date(ms).toISOString();

export function projectOf(project: LocalProject): CodeProject {
  return {
    id: project.id,
    scope: 'personal',
    name: project.name,
    description: '',
    permissionMode: 'ask',
    settings: {
      testCommand: null,
      allowCommands: [],
      denyCommands: [],
      protectedPaths: [],
      runGitHooks: false,
      testPolicy: 'speed-first',
      network: 'off',
      networkAllow: [],
      networkBlock: [],
      networkAssets: true,
      relatedProjects: [],
      defaultWorkerModel: null,
      frontierCap: 3,
      chatLanes: false,
      licences: {},
    },
    branch: null,
    createdAt: iso(project.createdAt),
    updatedAt: iso(project.createdAt),
    lastOpenedAt: null,
  };
}

export function sessionOf(session: AgentSession, messageCount: number): CodeSession {
  return {
    id: session.id,
    projectId: session.projectId,
    title: session.title,
    permissionMode: session.mode,
    // Local mode is client-hosted by construction: the CLI's own host on this folder runs every tool.
    toolHost: 'client',
    toolsets: ['files', 'commands', 'git', 'tests'],
    status: session.status === 'waiting' ? 'waiting' : session.status === 'running' ? 'running' : 'idle',
    rules: { edits: false, commands: [], tools: [] },
    messageCount,
    createdAt: iso(session.createdAt),
    updatedAt: iso(session.updatedAt),
  };
}

/**
 * A step's parts: the model's reasoning (unless `withThinking` is false: a live reply's fold places it) and its tool
 * calls, a tool's result.
 */
export function partsOfStep(step: Step, withThinking = true): MessagePart[] {
  if (step.kind === 'model') {
    const thinking = withThinking ? thinkingPartOfStep(step) : null;
    const calls: MessagePart[] = step.toolCalls.map((call) => ({
      type: 'tool_call',
      id: call.id,
      name: call.name,
      input: JSON.stringify(call.input ?? null),
    }));
    return thinking === null ? calls : [thinking, ...calls];
  }
  return [
    {
      type: 'tool_result',
      toolCallId: step.call.id,
      output: step.outcome.ok ? JSON.stringify(step.outcome.value ?? null) : step.outcome.message,
      isError: !step.outcome.ok,
    },
  ];
}

export const replyText = (turn: Turn): string =>
  turn.steps.flatMap((step) => (step.kind === 'model' && step.text !== '' ? [step.text] : [])).join('\n\n');

const STATUS: Readonly<Record<Turn['status'], Message['status']>> = {
  running: 'streaming',
  done: 'complete',
  stopped: 'stopped',
  failed: 'error',
  interrupted: 'error',
};

/** The reply of a turn (`id`: the client's reply id while streaming, the turn's id in the transcript). */
export function replyOf(turn: Turn, id: string, position: number, parts?: readonly MessagePart[]): Message {
  const lastModel = [...turn.steps].reverse().find((step) => step.kind === 'model');
  return {
    id,
    conversationId: turn.sessionId,
    role: 'assistant',
    content: replyText(turn),
    status: STATUS[turn.status],
    position,
    createdAt: iso(turn.startedAt),
    parts: [...(parts ?? turn.steps.flatMap((step) => partsOfStep(step)))],
    ...(lastModel?.kind === 'model' && lastModel.modelId !== null ? { model: lastModel.modelId } : {}),
    ...(turn.error === null
      ? {}
      : { error: { code: 'server', message: turn.error, retryable: false, requestId: turn.id } }),
  };
}

/** A session's transcript: two messages per turn. */
export const messagesOf = (turns: readonly Turn[]): Message[] =>
  turns.flatMap((turn, index) => [
    {
      id: `${turn.id}:in`,
      conversationId: turn.sessionId,
      role: 'user' as const,
      content: turn.input,
      status: 'complete' as const,
      position: index * 2 + 1,
      createdAt: iso(turn.startedAt),
    },
    replyOf(turn, turn.id, index * 2 + 2),
  ]);
