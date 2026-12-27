/**
 * The local tool host: the Node host (packages/tool-host) on the project folder, with the protocol's security model
 * (confinement to the root, protected paths, the command deny list, environment scrubbing, output caps, the
 * permission gate, the audit log), plus the CLI's own rules on top:
 *
 *  - `--disallowedTools`: those tools answer `permission_denied` before the host sees the call, and a whole group
 *    (`commands`, `git`, `tests`, `files`) is left out of the session's toolsets so the agent knows;
 *  - `--allowedTools`: those tools run without asking (the gate's question is answered "allow once" for them);
 *    a command pattern (`cmd.run(pnpm test:*)`) joins the host's allow list;
 *  - the controller that answers the gate's questions: the terminal UI's prompt, or — headless — a refusal that
 *    stops the turn (`no prompt when non-interactive`).
 *
 * Tool names: the protocol's (`fs.edit`, `cmd.run`, `git.commit`, …), a group (`files`, `commands`, `git`,
 * `tests`, `checkpoints`), a family wildcard (`fs.*`), or a command pattern `cmd.run(<pattern>)` /
 * `test.run(<pattern>)` (patterns: packages/tool-host/src/policy/commands.ts).
 */
import { createNodeToolHost, jsonlAuditSink, type NodeToolHost } from '../../tool-host/src/node/index.ts';
import { CommandPolicy, DEFAULT_DENY_PATTERNS } from '../../tool-host/src/policy/commands.ts';
import type { AskController } from '../../tool-host/src/policy/gate.ts';
import { toolError } from '../../tool-host/src/protocol/errors.ts';
import type {
  PermissionDecision,
  PermissionMode,
  PermissionRequest,
} from '../../tool-host/src/protocol/permissions.ts';
import { TOOL_NAMES, type CallEvent, type ToolName, type ToolResult } from '../../tool-host/src/protocol/tools.ts';
import type { CodeToolset, LocalToolHost } from '../../sdk/src/index.ts';
import type { Settings } from './config.ts';
import { say } from './copy.ts';
import { CliError, EXIT } from './exit.ts';

export const TOOL_GROUPS = {
  files: ['fs.read', 'fs.write', 'fs.edit', 'fs.list', 'fs.glob', 'fs.grep', 'fs.stat', 'fs.move', 'fs.delete'],
  commands: ['cmd.run', 'pty.open', 'pty.input', 'pty.resize', 'pty.close'],
  git: ['git.status', 'git.diff', 'git.commit', 'git.branch.list', 'git.branch.create', 'git.branch.switch', 'git.log'],
  tests: ['test.run'],
  checkpoints: ['checkpoint.create', 'checkpoint.restore', 'checkpoint.list'],
} as const satisfies Readonly<Record<string, readonly ToolName[]>>;

const TOOLSETS: readonly CodeToolset[] = ['files', 'commands', 'git', 'tests'];

export interface ToolRules {
  /** Run without asking. */
  readonly allowed: ReadonlySet<ToolName>;
  /** Never run. */
  readonly denied: ReadonlySet<ToolName>;
  /** Command patterns that skip the prompt / are refused. */
  readonly allowCommands: readonly string[];
  readonly denyCommands: readonly string[];
  /** The groups the session's agent may use (a group wholly denied is left out). */
  readonly toolsets: readonly CodeToolset[];
}

const COMMAND_RULE = /^(cmd\.run|test\.run)\((.+)\)$/;

function toolsOf(spec: string): readonly ToolName[] {
  if (spec in TOOL_GROUPS) return TOOL_GROUPS[spec as keyof typeof TOOL_GROUPS];
  if (spec.endsWith('.*')) {
    const family = spec.slice(0, -1);
    const matched = TOOL_NAMES.filter((name) => name.startsWith(family));
    if (matched.length > 0) return matched;
  }
  if ((TOOL_NAMES as readonly string[]).includes(spec)) return [spec as ToolName];
  throw new CliError(EXIT.usage, say('errors.usage', { message: say('errors.unknownTool', { name: spec }) }));
}

/** `--allowedTools` / `--disallowedTools` (already split) as rules; an unknown name is a usage error. */
export function parseToolRules(allowedSpecs: readonly string[], deniedSpecs: readonly string[]): ToolRules {
  const allowed = new Set<ToolName>();
  const denied = new Set<ToolName>();
  const allowCommands: string[] = [];
  const denyCommands: string[] = [];
  for (const [specs, tools, commands] of [
    [allowedSpecs, allowed, allowCommands],
    [deniedSpecs, denied, denyCommands],
  ] as const) {
    for (const spec of specs) {
      const command = COMMAND_RULE.exec(spec);
      if (command) commands.push((command[2] ?? '').trim());
      else for (const tool of toolsOf(spec)) tools.add(tool);
    }
  }
  for (const tool of denied) allowed.delete(tool);
  const toolsets = TOOLSETS.filter((set) => !TOOL_GROUPS[set].every((tool) => denied.has(tool)));
  return { allowed, denied, allowCommands, denyCommands, toolsets };
}

/** Who answers the gate's questions (swapped as the UI comes and goes). */
export type PermissionController = (request: PermissionRequest, signal: AbortSignal) => Promise<PermissionDecision>;

export interface LocalHost {
  readonly host: NodeToolHost;
  /** What the agent's tool requests run on: the host behind the CLI's rules. */
  readonly tools: LocalToolHost;
  readonly rules: ToolRules;
  /** Returns the unsubscribe function. */
  observe(observer: ResultObserver): () => void;
  setController(controller: PermissionController | undefined): void;
  setMode(mode: PermissionMode): void;
  readonly mode: PermissionMode;
  dispose(): Promise<void>;
}

export interface LocalHostOptions {
  readonly root: string;
  readonly settings: Settings;
  readonly mode: PermissionMode;
  readonly allowBypass: boolean;
  readonly rules: ToolRules;
  /** One JSON line per decided call (null: none). */
  readonly auditFile: string | null;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** Hears each call's result (stream-json's `tool_result` lines). */
export type ResultObserver = (callId: string, tool: string, result: ToolResult) => void;

export async function createLocalHost(options: LocalHostOptions): Promise<LocalHost> {
  const { settings, rules } = options;
  let controller: PermissionController | undefined;
  const ask: AskController = async (request, signal) => {
    if (rules.allowed.has(request.tool)) return 'allow_once';
    if (!controller) return 'deny';
    return controller(request, signal);
  };
  const host = await createNodeToolHost({
    root: options.root,
    permissions: {
      mode: options.mode,
      allowBypass: options.allowBypass,
      commands: new CommandPolicy({
        allow: [...settings.allowCommands, ...rules.allowCommands],
        deny: [...DEFAULT_DENY_PATTERNS, ...settings.denyCommands, ...rules.denyCommands],
      }),
      ask,
    },
    protectedPaths: [...settings.protectedPaths],
    tests: {
      ...(settings.testCommand === null ? {} : { command: settings.testCommand }),
      ...(settings.junitPath === null ? {} : { junitPath: settings.junitPath }),
    },
    git: { runHooks: settings.runGitHooks },
    envPassthrough: [...settings.envPassthrough],
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(options.auditFile === null ? {} : { audit: jsonlAuditSink(options.auditFile) }),
  });
  const observers = new Set<ResultObserver>();
  const tools: LocalToolHost = {
    async call(call, context) {
      const result: ToolResult = (rules.denied as ReadonlySet<string>).has(call.tool)
        ? { ok: false, error: toolError('permission_denied', 'disallowed by --disallowedTools', { reason: 'policy' }) }
        : await host.call(call, {
            ...(context?.signal === undefined ? {} : { signal: context.signal }),
            ...(context?.onEvent === undefined ? {} : { onEvent: (event: CallEvent) => context.onEvent?.(event) }),
          });
      for (const observer of observers) observer(call.id, call.tool, result);
      return result;
    },
  };
  return {
    host,
    tools,
    rules,
    observe(observer) {
      observers.add(observer);
      return () => observers.delete(observer);
    },
    setController(next) {
      controller = next;
    },
    setMode(mode) {
      host.permissions.setMode(mode);
    },
    get mode() {
      return host.permissions.mode;
    },
    dispose: () => host.dispose(),
  };
}
