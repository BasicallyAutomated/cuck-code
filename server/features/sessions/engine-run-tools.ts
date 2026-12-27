/**
 * Every tool this app's own agent has in a session, lent to a Claude Code run of it (2026-11-22: a Claude
 * Code session, then).
 *
 * The run's tool set is built from the SAME catalogue and ports a turn of this app's agent gets in that session
 * (./service.ts › `engineRunToolsFor` builds the runtime as a reply would: the swarm and the room, the crew, the
 * machines and their screens, fleet notes, tests and test runs, previews, runs, lanes, deploys, schedules, written
 * tools, skills, knowledge bases …), minus what Claude Code does itself and a few tools that only make sense inside this
 * app's own loop (both lists below, each with its reason). Nothing is listed by name: a tool a folder adds later is lent
 * by itself.
 *
 * Each call goes through this app's own gate, as the same tool would in a turn of the agent (`runTool`, the loop's
 * tool step: the input checked by its schema, its `prepare`, the plan and cross-machine checks, then `decide` under the
 * session's mode as it is NOW). A read runs; an action in Plan is refused; Auto-edit runs edits and asks for the rest;
 * Ask asks; Bypass runs. "Asks" is a card in the session (the run's `ask`), and nothing runs before the person allows
 * it. Auto is Claude Code's own classifier (2026-11-28): a run started in Auto pre-allows only the reads, so the
 * classifier judges every tool here that changes something before calling it, and the gate takes that verdict
 * (`engineJudges`); a screen's own escalation still asks. A run calls no reviewer model of this app (that would bill the
 * API pools from a session on a Claude account), so in Auto the gate takes the engine as the judge, also on a run switched
 * to Auto mid-reply (its tools were pre-allowed and judged by nobody: the switch still takes effect at the next call).
 * A run that cannot ask (`ask: null`) refuses such an action and says so. A tool the
 * host gates (`gatedBy: 'host'`) asks back through the run's tool host, answered by the same gate (`answerHost`). The
 * session's plans and the project's invariants hold too (the runtime's harness, as in a turn of the agent): while a
 * plan of the session is open, nothing runs before it is approved; and the runtime's allow and deny rules, if any.
 *
 * Because each tool gates itself, Claude Code does not ask about them a second time (../engines/tools-bridge.ts
 * pre-allows a tool that `gatesItself`). A picture a tool returns (`screenshot_page`, a worker's screen) reaches the run
 * as image content, never as base64 in the text.
 */
import { randomUUID } from 'node:crypto';
import type { HookDelivery } from '../engines/tools-bridge.ts';
import { newWatch, type ActionRequest, type AgentSession, type RuntimeEvent } from '@cuckcode/agent-runtime';
import type { RuntimePorts } from '@cuckcode/agent-runtime/ports';
import { NO_REVIEWER } from '../../../packages/agent-runtime/src/gate.ts';
import { answerHost } from '../../../packages/agent-runtime/src/gate/host.ts';
import type { Harness } from '../../../packages/agent-runtime/src/planning/harness.ts';
import { SKILLS_FOLDER } from '../../../packages/agent-runtime/src/skills/tool.ts';
import type { ToolRules } from '../../../packages/agent-runtime/src/tools/shared/rules.ts';
import { runTool, Stopped } from '../../../packages/agent-runtime/src/loop/tool-step.ts';
import { FIND_TOOLS } from '../../../packages/agent-runtime/src/tools/catalogue.ts';
import type { AnyAgentTool } from '../../../packages/agent-runtime/src/tools/types.ts';
import type { PermissionDecision } from '../../../packages/tool-host/src/protocol/index.ts';
import type { BridgedImage, BridgedTool } from '../engines/tools-bridge.ts';
import { REPORT_ISSUE } from '../../../packages/agent-runtime/src/tools/capability-gaps/index.ts';
import { brand } from '../../../brand/brand.config.ts';
import { claudeParentPrompt } from './claude-parent.ts';

/** The folders Claude Code does itself, with what it uses instead: never lent (its own tools and prompts do it). */
export const CLAUDE_CODE_DOES_ITSELF: Readonly<Record<string, string>> = {
  files: 'reading, writing, editing and finding files (its Read, Write, Edit, Glob and Grep)',
  shell: 'commands and background processes (its Bash)',
  git: 'git (through its Bash)',
  web: 'the web (its WebFetch and WebSearch)',
  todo: 'its todo list (TodoWrite)',
  notebooks: 'notebooks (its NotebookEdit, and Read)',
  images: 'looking at a picture file in the project (its Read shows images)',
};

/** Folders of this app's agent that are not lent for another reason, each said. */
export const NOT_LENT: Readonly<Record<string, string>> = {
  ask: '`ask_user` parks a turn of this app’s loop until the person answers, which a Claude Code run cannot do; the `/mcp` tool `ask_human` is lent instead',
  planning:
    'the plan tools hold this app’s loop to an approved plan; Claude Code’s own edits never pass that gate, and it plans itself (its plan mode)',
  'co-edit':
    'a crew’s live shared copy of a file; Claude Code’s Edit writes the file itself, so its edits would go around the shared copy',
  checks: 'the check budget of this app’s own reviewer and verifier, which a Claude Code run does not spend',
  instructions: 'Claude Code reads the instruction files itself (CLAUDE.md, and AGENTS.md through its Read)',
  catalogue:
    '`find_tools` answers what this app’s loop offers, not what the run has (Claude Code finds its tools itself)',
  'test-guard':
    'test protection and reproduction-first hold this app’s loop to its tests; Claude Code’s own edits pass none of those seams yet (the CLAUDE lane’s hooks), so the tools would describe a hold that is not there',
};

/**
 * Tools of a lent folder that are still not lent, each with its reason. `run_with_credentials` (credentials,
 * 2026-11-24 review): a command given a credential can write its value to a file (`env > x`, or a tool's own config or
 * debug log), and Claude Code's own Read, Grep and Bash work on the same project and machine and are never scrubbed by
 * this app, so the value would reach the Claude transcript. A Claude Code run is lent `list_credentials` and
 * `http_request` only (an http request writes nothing to disk, and every result is scrubbed at the loop's result
 * boundary).
 */
export const NOT_LENT_TOOLS: Readonly<Record<string, string>> = {
  run_with_credentials:
    'a command given a credential can leave its value in a file that Claude Code’s own Read, Grep and Bash then return unscrubbed into its transcript',
};

/**
 * Lent tools that Claude Code has a tool of its own beside (its Task/Agent, LSP, CronCreate, Skill): their
 * descriptions open with whose they are, so the model picks one on purpose. By tool name first, then by folder.
 */
export const LENT_NOTES: {
  readonly byName: Readonly<Record<string, string>>;
  readonly byFolder: Readonly<Record<string, string>>;
} = {
  byName: {
    start_subagent:
      'This app’s crew, not your own Task/Agent tool: the member is shown in the session’s crew card, and its actions are asked as the session’s cards with its name. It runs as Claude Code on this project’s account, unless you name its `model` (parent by request) or set `harness: "cuck-code"`: then this app’s own agent runs it (not your Claude plan), on `model` or, with none, the project’s default worker model (list_models marks it). `harness: "claude-code"` keeps it on Claude Code, with `model` naming a Claude Code model (fable, opus, sonnet, haiku, opusplan or a claude-… id). ',
    wait_for_subagent: 'Waits for a member of this app’s crew (started with start_subagent, not your own Task tool). ',
    message_subagent:
      'Sends a follow-up to a worker of this app’s crew (started with start_subagent), not to your own Task agents; its card counts the round. ',
  },
  byFolder: {
    lsp: 'This app’s language server on the session’s own checkout (where this app’s other tools act), not your LSP tool. ',
    schedule:
      'This app’s scheduled runs: the app starts them later on its server, after this run has ended (unlike your own CronCreate, which lives only in this run). ',
    [SKILLS_FOLDER]: 'This project’s skill library in the app (not your own Skill tool’s skills). ',
  },
};

/** A lent tool's description, with whose it is when Claude Code has one of its own beside it (`LENT_NOTES`). */
export function lentDescription(tool: Pick<AnyAgentTool, 'name' | 'folder' | 'description'>): string {
  const note = LENT_NOTES.byName[tool.name] ?? LENT_NOTES.byFolder[tool.folder] ?? '';
  return `${note}${tool.description}`;
}

/** Asks the session's person about one action (a card in the session); `escalation`: why the gate asks, if it says. */
export type RunAsker = (
  action: ActionRequest,
  escalation: string | null,
  signal: AbortSignal,
) => Promise<PermissionDecision>;

/** What one run asks for: whose tools, where its parts go, and who answers its cards. */
export interface EngineRunToolsRequest {
  /** The session the run answers (a crew member's own session for a crew run). */
  readonly session: AgentSession;
  /** The reply's session (the same as `session`, except for a crew run). */
  readonly root: AgentSession;
  /** The reply the run belongs to: its cards and parts go there. */
  readonly runKey: string;
  /** The message the run answers (what the gate's reviewer request names as the task). */
  readonly task: string;
  /** Where a tool's parts go (a crew card, the choices a tool proposes). */
  readonly emit: (event: RuntimeEvent) => void;
  /** Who answers a card; null: an action the person must allow is refused instead (never run unasked). */
  readonly ask: RunAsker | null;
  /**
   * The reply's own run (true), or a crew member's (false). Like a subagent of this app's agent, a crew member gets no
   * coordination directory, lanes, background tests or crew of its own; the reply's run gets all of them.
   */
  readonly reply: boolean;
  /** Names the run is lent already (the `/mcp` tools): the same tool is not lent twice. */
  readonly taken: ReadonlySet<string>;
  /**
   * The run was started in Auto, so Claude Code's own classifier judged each of this app's tools that change something
   * before calling it (an Auto run pre-allows only the reads, ../engines/claude-code.ts): the tool's gate takes that
   * verdict instead of asking the person (2026-11-28: Auto on Claude Code is its classifier, nothing else).
   * No longer read by the gate: a run switched to Auto mid-reply stops asking at its next call too.
   */
  readonly engineJudges?: boolean;
  /**
   * The reply run's own model as a catalogue id (`anthropic/claude-opus-5-5`), read live: its calls go through the
   * Claude account, never the crew's meter, so the crew prices its worker-spend estimate's parent-alone figure at it.
   * Absent (a crew member's run), or null before the run says: no estimate yet.
   */
  readonly parentModel?: () => string | null;
  /**
   * What the run puts before a lent tool's name (Claude Code: `mcp__app__`), so its prompt names the tools as the run
   * sees them. Absent: the bare names.
   */
  readonly toolPrefix?: string;
}

export interface EngineRunTools {
  readonly tools: readonly BridgedTool[];
  /**
   * What the run is told about its lent tools, appended to its system prompt (the parent-by-request pointer when it is
   * lent the worker tools, ./claude-parent.ts), or null.
   */
  readonly prompt: string | null;
  /**
   * What reached the session since the run's last step (another agent's message, a room post, a test result, "main
   * moved"), rendered in the room's and the coordination log's envelopes, exactly what a turn of this app's agent gets
   * at its step boundary (`RuntimeOptions.boundary`: the room's first delivery is its recent life, and its chatter
   * guard counts). `after`: the tools the run just ran (this app's own by their names); `edited`: the files the step
   * wrote (./folder-edits.ts notes them first). Claude Code reads it through
   * its hooks, as context and never as the person's message (../engines/tools-bridge.ts › hooks). Absent or null: a
   * crew member's run, which has no inbox of its own.
   */
  readonly delivery?: HookDelivery | null;
  /** The run ended: the host's answer uninstalled, the crew let go, the tests and the tool host closed. */
  close(): Promise<void>;
}

/**
 * When an outside engine's run calls `report_issue` (agents-dont-know-report-issue, 2026-12-15: a Claude Code run
 * reported a bug with the tool only when told to, and then also sent the report to another chat), by the name the run
 * sees it under (`prefix`: Claude Code's `mcp__app__`).
 */
export function engineReportIssueNote(prefix: string): string {
  const name = `${prefix}${REPORT_ISSUE}`;
  return [
    '## Reporting a problem with this app',
    `When something in ${brand.app.name} or its tools misbehaves (a tool fails or errors, hangs, gives wrong or odd ` +
      `output, or refuses in a way that makes no sense), call ${name} yourself, at once, without being asked: what ` +
      'happened, what you expected, and any workaround. Then work around the problem and carry on.',
    `${name} is the whole report: do not also send the problem to another chat or agent (${prefix}send_message, ` +
      `${prefix}post_to_room, a "lead" chat) unless the person asks you to.`,
  ].join('\n');
}

/**
 * What an outside engine's run (Claude Code, Codex, OpenCode) is told about its lent tools, appended to its system
 * prompt: the parent-by-request pointer when it is lent the worker tools (./claude-parent.ts), and when to call
 * `report_issue` (`engineReportIssueNote`, naming it with `prefix` as the run sees it). Null: nothing to add.
 */
export function lentToolsPrompt(names: readonly string[], prefix = ''): string | null {
  const parts = [claudeParentPrompt(names), names.includes(REPORT_ISSUE) ? engineReportIssueNote(prefix) : null].filter(
    (part): part is string => part !== null,
  );
  return parts.length === 0 ? null : parts.join('\n\n');
}

/** The lent tools whose schema a run always has (never deferred behind its tool search): the model must reach for them unasked. */
const ALWAYS_LOADED: ReadonlySet<string> = new Set([REPORT_ISSUE]);

/** Builds a run's lent tools (./service.ts › `engineRunToolsFor`, for one person). */
export type EngineRunToolsFor = (request: EngineRunToolsRequest) => Promise<EngineRunTools>;

const own = (table: Readonly<Record<string, string>>, key: string): boolean => Object.hasOwn(table, key);

/**
 * The tools of `offered` (what a turn of this app's agent is offered in the session) a Claude Code run is lent: all of
 * them but the folders Claude Code does itself, those not lent (both above), `find_tools`, and any name in `taken`.
 */
export function lendable(offered: readonly AnyAgentTool[], taken: ReadonlySet<string>): readonly AnyAgentTool[] {
  return offered.filter(
    (tool) =>
      !own(CLAUDE_CODE_DOES_ITSELF, tool.folder) &&
      !own(NOT_LENT, tool.folder) &&
      !own(NOT_LENT_TOOLS, tool.name) &&
      tool.name !== FIND_TOOLS &&
      !taken.has(tool.name),
  );
}

/** The picture a tool's value carries (`{ image: { mediaType, data } }`, what `screenshot_page` returns), or null. */
export function imageOf(value: unknown): BridgedImage | null {
  if (typeof value !== 'object' || value === null) return null;
  const image = (value as { readonly image?: unknown }).image;
  if (typeof image !== 'object' || image === null) return null;
  const { mediaType, data } = image as { readonly mediaType?: unknown; readonly data?: unknown };
  return typeof mediaType === 'string' && typeof data === 'string' ? { mediaType, data } : null;
}

/** What a run's gate works with: the runtime's ports (the session's store reads the mode), and the tools offered. */
export interface RunGate {
  readonly ports: RuntimePorts;
  readonly session: AgentSession;
  readonly turnId: string;
  readonly task: string;
  /** Every tool the session is offered (the gate looks a call's tool up among them). */
  readonly offered: readonly AnyAgentTool[];
  readonly emit: (event: RuntimeEvent) => void;
  readonly ask: RunAsker | null;
  /** See `EngineRunToolsRequest.engineJudges`. */
  readonly engineJudges?: boolean | undefined;
  /** The runtime's harness: the session's open plan and the project's invariants hold for a lent call too. */
  readonly harness?: Harness | undefined;
  /** The runtime's allow and deny rules (A2.14), if any. */
  readonly rules?: ToolRules | undefined;
}

const RECENT = 10;

/**
 * `tools` as the run's bridge serves them, each call through the session's own gate (see the header). Installs the
 * gate's answer to the tool host's own permission requests for the run; `uninstall` takes it off.
 */
export function lendTools(
  gate: RunGate,
  tools: readonly AnyAgentTool[],
): { readonly tools: readonly BridgedTool[]; uninstall(): void } {
  const watch = newWatch();
  const recent: string[] = [];
  // The calls whose gate wanted the person while this run cannot ask: their refusal says so, not "the person said no".
  const unasked = new WeakSet<AbortSignal>();
  const io = {
    emit: gate.emit,
    askPerson(action: ActionRequest, escalation: string | null, signal: AbortSignal): Promise<PermissionDecision> {
      // Auto with no reviewer model (a run calls none): the engine is the judge. On a run started in Auto its
      // classifier already judged this call; on one switched to Auto mid-reply the tool was pre-allowed, so nobody did,
      // and the call runs all the same (owner turns 681/686/695: the switch takes effect at the next tool call, not at
      // the end of the reply). A screen's escalation (a reason of its own) still asks.
      if (escalation === NO_REVIEWER) return Promise.resolve('allow_once');
      // Otherwise the person is asked; the card names no missing reviewer.
      if (gate.ask !== null) return gate.ask(action, escalation === NO_REVIEWER ? null : escalation, signal);
      unasked.add(signal);
      return Promise.resolve('deny');
    },
  };
  const uninstall =
    gate.ports.toolHost?.onPermissionRequest(
      answerHost({
        ports: gate.ports,
        rules: gate.rules,
        current: gate.session,
        io,
        task: gate.task,
        watch,
        ...(gate.harness === undefined ? {} : { harness: gate.harness }),
      }),
    ) ?? (() => undefined);
  const bridged = tools.map((tool): BridgedTool => ({
    name: tool.name,
    description: lentDescription(tool),
    inputSchema: tool.inputJsonSchema,
    readOnly: tool.readOnly,
    gatesItself: true,
    ...(ALWAYS_LOADED.has(tool.name) ? { alwaysLoad: true } : {}),
    async call(input, signal) {
      // One signal per call: the gate's question is known to be this call's.
      const local = new AbortController();
      const stop = (): void => {
        local.abort(signal.reason);
      };
      if (signal.aborted) stop();
      else signal.addEventListener('abort', stop, { once: true });
      try {
        const step = await runTool({
          ports: gate.ports,
          tools: gate.offered,
          rules: gate.rules,
          harness: gate.harness,
          journal: null,
          session: gate.session,
          call: { id: `cc_${randomUUID()}`, name: tool.name, input: input ?? {} },
          io,
          turnId: gate.turnId,
          signal: local.signal,
          recent: [...recent],
          task: gate.task,
          watch,
        });
        recent.push(step.line);
        if (recent.length > RECENT) recent.shift();
        const outcome = step.outcome;
        if (!outcome.ok)
          return {
            ok: false,
            message: unasked.has(local.signal)
              ? `${tool.name} needs the person's approval in this session's mode, which this run cannot ask for: ask them to allow it in the app, or to switch the session to a mode that runs it.`
              : `${outcome.reason}: ${outcome.message}`,
          };
        const image = imageOf(outcome.value);
        if (image === null) return { ok: true, value: outcome.value };
        const { image: _image, ...rest } = outcome.value as Record<string, unknown>;
        return { ok: true, value: rest, images: [image] };
      } catch (error) {
        if (error instanceof Stopped) return { ok: false, message: 'stopped: the run ended' };
        throw error;
      } finally {
        signal.removeEventListener('abort', stop);
      }
    },
  }));
  return { tools: bridged, uninstall };
}
