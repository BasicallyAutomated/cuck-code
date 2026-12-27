/**
 * The command line, parsed and checked before anything runs (a bad flag exits 2 with the reason and no side
 * effect). `node:util` parseArgs, strict: an unknown flag is an error, not a guess.
 *
 *   <command> [prompt]                       interactive (the prompt, if any, is sent first)
 *   <command> -p "<prompt>" [--output-format text|json|stream-json]   headless
 *   <command> doctor
 *   <command> config list | get <key> | set <key> <value> | unset <key>  [--global|--project|--local]
 */
import { parseArgs } from 'node:util';
import { PERMISSION_MODES, type PermissionMode } from '../../tool-host/src/protocol/permissions.ts';

/** The modes the CLI offers: not `auto`, whose reviewer is the agent runtime's (the CLI would only run it as `ask`). */
const CLI_MODES = PERMISSION_MODES.filter((mode): mode is Exclude<PermissionMode, 'auto'> => mode !== 'auto');
import { say } from './copy.ts';
import { CliError, EXIT } from './exit.ts';
import type { Scope } from './config.ts';

export const OUTPUT_FORMATS = ['text', 'json', 'stream-json'] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

export const MOCK_WORKSPACES = ['sample', 'copy', 'in-place'] as const;
export type MockWorkspace = (typeof MOCK_WORKSPACES)[number];

/** What every mode shares: where, against what, how loud. */
export interface CommonOptions {
  /** `--root`, else the current folder (resolved later). */
  readonly root: string | null;
  readonly server: string | null;
  /** `--mock`: the in-process mock server, no network. */
  readonly mock: boolean;
  readonly mockWorkspace: MockWorkspace;
  readonly yes: boolean;
  readonly verbose: boolean;
}

export interface RunOptions extends CommonOptions {
  /** The prompt: headless (`-p`), or the first message of an interactive session. */
  readonly prompt: string | null;
  readonly headless: boolean;
  readonly outputFormat: OutputFormat;
  /** Null: the setting's (default ask). */
  readonly permissionMode: PermissionMode | null;
  readonly allowBypass: boolean;
  readonly allowedTools: readonly string[];
  readonly disallowedTools: readonly string[];
  readonly continue: boolean;
  readonly resume: string | null;
  readonly maxTurns: number | null;
  readonly model: string | null;
  /** `--add-dir` (repeatable): more folders the agent may work in (./features/directories.ts). */
  readonly addDirs: readonly string[];
  /** `--append-system-prompt` / `--append-system-prompt-file`: the person's own text for the session (./features/standing.ts). */
  readonly appendSystemPrompt: string | null;
  readonly appendSystemPromptFile: string | null;
  /** `--output-style`: null takes the setting's. */
  readonly outputStyle: string | null;
}

export type ParsedArgs =
  | { readonly kind: 'help' }
  | { readonly kind: 'version' }
  | { readonly kind: 'run'; readonly options: RunOptions }
  | { readonly kind: 'doctor'; readonly options: CommonOptions }
  | { readonly kind: 'env'; readonly options: CommonOptions }
  | {
      readonly kind: 'config';
      readonly action: 'list' | 'get' | 'set' | 'unset';
      readonly key: string | null;
      readonly value: string | null;
      readonly scope: Scope | undefined;
      readonly options: CommonOptions;
    };

const SUBCOMMANDS = ['doctor', 'config', 'env'] as const;
/**
 * Commands that are gone (L.11: there is no sign-in, the app acts as the one local person). Named on their own they
 * exit 2 as an unknown command, never run as a prompt.
 */
const RETIRED_COMMANDS: readonly string[] = ['login', 'logout'];
const CONFIG_ACTIONS = ['list', 'get', 'set', 'unset'] as const;

const usage = (message: string): CliError => new CliError(EXIT.usage, say('errors.usage', { message }));

function choice<T extends string>(flag: string, value: string | undefined, choices: readonly T[], fallback: T): T;
function choice<T extends string>(flag: string, value: string | undefined, choices: readonly T[]): T | null;
function choice<T extends string>(
  flag: string,
  value: string | undefined,
  choices: readonly T[],
  fallback?: T,
): T | null {
  if (value === undefined) return fallback ?? null;
  if ((choices as readonly string[]).includes(value)) return value as T;
  throw usage(say('errors.badChoice', { flag, choices: choices.join(', '), value }));
}

/**
 * Tool lists: comma-separated, repeatable; a comma inside parentheses belongs to a command pattern
 * (`cmd.run(pnpm test:*)`).
 */
export function splitToolList(values: readonly string[]): string[] {
  const items: string[] = [];
  for (const value of values) {
    let depth = 0;
    let current = '';
    for (const char of value) {
      if (char === '(') depth += 1;
      if (char === ')') depth = Math.max(0, depth - 1);
      if (char === ',' && depth === 0) {
        items.push(current);
        current = '';
      } else current += char;
    }
    items.push(current);
  }
  return items.map((item) => item.trim()).filter((item) => item !== '');
}

export function parseCliArgs(argv: readonly string[]): ParsedArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        print: { type: 'string', short: 'p' },
        'output-format': { type: 'string' },
        'permission-mode': { type: 'string' },
        'allow-bypass': { type: 'boolean', default: false },
        allowedTools: { type: 'string', multiple: true, default: [] },
        disallowedTools: { type: 'string', multiple: true, default: [] },
        continue: { type: 'boolean', short: 'c', default: false },
        resume: { type: 'string', short: 'r' },
        'max-turns': { type: 'string' },
        model: { type: 'string' },
        'add-dir': { type: 'string', multiple: true, default: [] },
        'append-system-prompt': { type: 'string' },
        'append-system-prompt-file': { type: 'string' },
        'output-style': { type: 'string' },
        root: { type: 'string' },
        server: { type: 'string' },
        mock: { type: 'boolean', default: false },
        'mock-workspace': { type: 'string' },
        yes: { type: 'boolean', short: 'y', default: false },
        verbose: { type: 'boolean', default: false },
        global: { type: 'boolean', default: false },
        project: { type: 'boolean', default: false },
        local: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
        version: { type: 'boolean', short: 'v', default: false },
      },
    });
  } catch (error) {
    const code = (error as { code?: string }).code;
    const message = error instanceof Error ? error.message : String(error);
    const flag = /'(-[^']+)'/.exec(message)?.[1] ?? message;
    if (code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') throw usage(say('errors.unknownOption', { name: flag }));
    if (code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') throw usage(say('errors.missingValue', { flag }));
    throw usage(message);
  }
  const { values, positionals } = parsed;
  if (values.help) return { kind: 'help' };
  if (values.version) return { kind: 'version' };

  const common: CommonOptions = {
    root: values.root ?? null,
    server: values.server ?? null,
    mock: values.mock,
    mockWorkspace: choice('--mock-workspace', values['mock-workspace'], MOCK_WORKSPACES, 'sample'),
    yes: values.yes,
    verbose: values.verbose,
  };

  const [first, ...rest] = positionals;
  if (first !== undefined && RETIRED_COMMANDS.includes(first) && values.print === undefined) {
    throw usage(say('errors.unknownCommand', { name: positionals.join(' ') }));
  }
  const subcommand = SUBCOMMANDS.find((name) => name === first);
  if (subcommand === 'config') {
    const action = choice('config', rest[0] ?? 'list', CONFIG_ACTIONS, 'list');
    const scopes = (['global', 'project', 'local'] as const).filter((scope) => values[scope]);
    if (scopes.length > 1)
      throw usage(
        say('errors.badChoice', { flag: '--global|--project|--local', choices: 'one', value: scopes.join(' ') }),
      );
    const key = rest[1] ?? null;
    const value = rest.slice(2).join(' ') || null;
    if (action !== 'list' && key === null) throw usage(say('errors.missingValue', { flag: `config ${action}` }));
    if (action === 'set' && value === null)
      throw usage(say('errors.missingValue', { flag: `config set ${key ?? ''}` }));
    return { kind: 'config', action, key, value, scope: scopes[0], options: common };
  }
  if (subcommand !== undefined) {
    if (rest.length > 0) throw usage(say('errors.unknownCommand', { name: rest.join(' ') }));
    return { kind: subcommand, options: common };
  }

  const headless = values.print !== undefined;
  if (headless && positionals.length > 0) throw usage(say('errors.unknownCommand', { name: positionals.join(' ') }));
  const prompt = headless ? (values.print ?? '') : positionals.length > 0 ? positionals.join(' ') : null;
  if (headless && prompt === '') throw usage(say('errors.noPrompt'));
  if (values['append-system-prompt'] !== undefined && values['append-system-prompt-file'] !== undefined)
    throw usage(say('errors.appendBoth'));
  const outputFormat = choice('--output-format', values['output-format'], OUTPUT_FORMATS, 'text');
  if (!headless && values['output-format'] !== undefined)
    throw usage(say('errors.printOnly', { flag: '--output-format' }));
  const permissionMode = choice('--permission-mode', values['permission-mode'], CLI_MODES);
  if (permissionMode === 'bypass' && !values['allow-bypass']) throw usage(say('errors.bypassFlag'));
  if (values.continue && values.resume !== undefined) throw usage(say('errors.continueAndResume'));
  let maxTurns: number | null = null;
  if (values['max-turns'] !== undefined) {
    const raw = values['max-turns'];
    maxTurns = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
    if (!Number.isSafeInteger(maxTurns) || maxTurns < 1)
      throw usage(say('errors.badNumber', { flag: '--max-turns', value: raw }));
  }
  return {
    kind: 'run',
    options: {
      ...common,
      prompt,
      headless,
      outputFormat,
      permissionMode,
      allowBypass: values['allow-bypass'],
      allowedTools: splitToolList(values.allowedTools),
      disallowedTools: splitToolList(values.disallowedTools),
      continue: values.continue,
      resume: values.resume ?? null,
      maxTurns,
      model: values.model ?? null,
      addDirs: values['add-dir'],
      appendSystemPrompt: values['append-system-prompt'] ?? null,
      appendSystemPromptFile: values['append-system-prompt-file'] ?? null,
      outputStyle: values['output-style'] ?? null,
    },
  };
}
