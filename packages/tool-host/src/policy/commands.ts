/**
 * Command allow and deny patterns.
 *
 * A command line is split into segments at the shell's control operators (`&&`, `||`, `;`, `|`, `&`, newlines,
 * outside quotes); each segment's words (quotes removed, leading `VAR=value` assignments dropped) joined by one
 * space is what a pattern matches. Patterns: `*` matches anything (spaces included); a trailing `:*` means "this
 * command, with or without arguments" (`pnpm test:*` matches `pnpm test` and `pnpm test --run`, not `pnpm
 * tester`). A pattern starting with `=` is literal: its `*` is a plain character, not a wildcard (`=rm -rf /*:*` is
 * the root-wipe glob itself, with or without more arguments, and does not match `rm -rf /tmp/x`).
 *
 *  - **deny** wins everywhere, in every permission mode: a command is refused (`command_denied`) when any of its
 *    segments, or the whole normalized line, matches a deny pattern.
 *  - **allow** skips the prompt: a command runs without asking when every segment matches an allow pattern (or a
 *    rule the user allowed for the session) and it has no command substitution (`$(…)`, backticks, `<(…)`), which
 *    could hide anything.
 */
import { ToolFailure } from '../protocol/errors.ts';

/** Refused unless a host's config replaces the list (it should extend it). */
/**
 * Running as root. Refused by default; on an SSH machine the person owns and holds at Full they leave the list
 * (server/features/machines/service.ts › sshCommandPolicy; 2026-12-10) and the reviewer screens each one.
 */
export const PRIVILEGE_ESCALATION_PATTERNS: readonly string[] = ['sudo:*', 'su:*', 'doas:*', 'pkexec:*'];

export const DEFAULT_DENY_PATTERNS: readonly string[] = [
  ...PRIVILEGE_ESCALATION_PATTERNS,
  // Literal (`=`): wiping the root or the home folder, with or without more arguments; never a path below them.
  '=rm -rf /:*',
  '=rm -rf /*:*',
  '=rm -fr /:*',
  '=rm -fr /*:*',
  '=rm -rf ~:*',
  '=rm -rf ~/*:*',
  '=rm -fr ~:*',
  '=rm -fr ~/*:*',
  'mkfs*',
  'dd *of=/dev/*',
  'shutdown:*',
  'reboot:*',
  'halt:*',
  'poweroff:*',
  'curl * | *sh*',
  'wget * | *sh*',
  ':(){*',
];

/**
 * Whose deny pattern it is, so a refusal can say where to change it (2026-12-21: a built-in `mkfs*` read like a
 * rule of the machine's, and nothing showed it): the tool host's own default (`DEFAULT_DENY_PATTERNS`), a machine's
 * own rule (its owner's, in Fleet) or a project's (its settings). A plain string pattern has no source.
 */
export type DenySource = 'built-in' | 'machine' | 'project';

export interface DenyRule {
  readonly pattern: string;
  readonly source: DenySource;
}

/** The default deny list, each pattern labelled `built-in`. */
export const BUILT_IN_DENY: readonly DenyRule[] = DEFAULT_DENY_PATTERNS.map((pattern) => ({
  pattern,
  source: 'built-in',
}));

/** Patterns labelled with their source. */
export const denyRules = (patterns: readonly string[], source: DenySource): DenyRule[] =>
  patterns.map((pattern) => ({ pattern, source }));

export interface ParsedCommand {
  /** Each segment's normalized words, joined by one space. */
  readonly segments: readonly string[];
  /** All segments joined by ` | `-style separators as written, normalized (for whole-line patterns). */
  readonly normalized: string;
  /** Contains `$(`, backticks or `<(`/`>(`: never auto-allowed. */
  readonly complex: boolean;
}

const OPERATORS = ['&&', '||', ';;', ';', '|', '&', '\n'] as const;

/** Splits a command line (shell quoting respected; enough for policy, not a full shell parser). */
export function parseCommand(line: string): ParsedCommand {
  const segments: string[][] = [[]];
  const joins: string[] = [];
  let word = '';
  let inWord = false;
  let quote: '"' | "'" | null = null;
  let complex = false;
  const endWord = () => {
    if (inWord) segments.at(-1)?.push(word);
    word = '';
    inWord = false;
  };
  for (let i = 0; i < line.length; i += 1) {
    const char = line.charAt(i);
    if (quote !== null) {
      if (char === quote) quote = null;
      else if (char === '\\' && quote === '"' && i + 1 < line.length) {
        i += 1;
        word += line.charAt(i);
      } else {
        if (quote === '"' && (char === '`' || (char === '$' && line.charAt(i + 1) === '('))) complex = true;
        word += char;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      inWord = true;
      continue;
    }
    if (char === '\\' && i + 1 < line.length) {
      i += 1;
      word += line.charAt(i);
      inWord = true;
      continue;
    }
    if (
      char === '`' ||
      (char === '$' && line.charAt(i + 1) === '(') ||
      ((char === '<' || char === '>') && line.charAt(i + 1) === '(')
    ) {
      complex = true;
    }
    // `2>&1`, `&>file`, `<&3`: redirections, not the background operator.
    const redirection = char === '&' && (/[<>]/.test(line.charAt(i - 1)) || line.charAt(i + 1) === '>');
    const operator = redirection ? undefined : OPERATORS.find((op) => line.startsWith(op, i));
    if (operator !== undefined) {
      endWord();
      joins.push(operator === '\n' ? ';' : operator);
      segments.push([]);
      i += operator.length - 1;
      continue;
    }
    if (char === ' ' || char === '\t' || char === '\r') {
      endWord();
      continue;
    }
    word += char;
    inWord = true;
  }
  endWord();
  const normalizedSegments = segments
    .map((words) => {
      let start = 0;
      while (start < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[start] ?? '')) start += 1;
      return words.slice(start).join(' ');
    })
    .filter((segment, _index, all) => segment !== '' || all.length === 1);
  const normalized = normalizedSegments.reduce(
    (text, segment, index) => (index === 0 ? segment : `${text} ${joins[index - 1] ?? ';'} ${segment}`),
    '',
  );
  return { segments: normalizedSegments, normalized, complex: complex || quote !== null };
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

function patternRegExp(pattern: string): RegExp {
  const literal = pattern.startsWith('=');
  const prefix = pattern.endsWith(':*');
  const text = (prefix ? pattern.slice(0, -2) : pattern).slice(literal ? 1 : 0);
  const normalized = text.trim().replace(/\s+/g, ' ');
  const body = literal ? escapeRegExp(normalized) : normalized.split('*').map(escapeRegExp).join('.*');
  return new RegExp(prefix ? `^${body}(?: .*)?$` : `^${body}$`, 's');
}

export function matchesPattern(text: string, pattern: string): boolean {
  return patternRegExp(pattern).test(text);
}

const WHOSE: Readonly<Record<DenySource, string>> = {
  'built-in':
    "Cuck Code's built-in deny pattern %p (a default, not a rule of this machine or project; on an SSH machine its owner can turn it off in Fleet, under the machine's Commands)",
  machine: "this machine's own deny pattern %p (its owner set it in Fleet, under the machine's Commands)",
  project: "the project's deny pattern %p (its settings)",
};

/** The refusal text: the part of the command, the deny pattern it matches and, when known, whose pattern it is. */
export const denialMessage = (hit: {
  readonly pattern: string;
  readonly segment: string;
  readonly source?: DenySource;
}): string =>
  `the part \`${hit.segment}\` matches ${
    hit.source === undefined
      ? `the deny pattern \`${hit.pattern}\``
      : WHOSE[hit.source].replace('%p', `\`${hit.pattern}\``)
  }`;

/** sudo's and doas's options that take a value (`-u root`), so the command after them is found. */
const VALUE_OPTIONS = new Set(['-u', '-g', '-p', '-C', '-h', '-U', '-r', '-t', '-D', '-R', '-T', '--user', '--group']);

/**
 * The command a running-as-root wrapper runs (`sudo -u root rm -rf /` → `rm -rf /`, `su - root -c rm -rf /` →
 * `rm -rf /`, nested wrappers too), or null when the part is not one.
 */
export function unwrapPrivilege(segment: string): string | null {
  let words = segment.split(' ').filter((word) => word !== '');
  let changed = false;
  for (let depth = 0; depth < 4; depth += 1) {
    const head = words[0];
    if (head === 'sudo' || head === 'doas' || head === 'pkexec') {
      let at = 1;
      while (at < words.length && (words[at] ?? '').startsWith('-')) {
        const option = words[at] ?? '';
        at += VALUE_OPTIONS.has(option) ? 2 : 1;
        if (option === '--') break;
      }
      words = words.slice(at);
      changed = true;
      continue;
    }
    if (head === 'su') {
      const c = words.findIndex((word) => word === '-c' || word === '--command');
      if (c === -1) return changed ? words.join(' ') : null;
      words = words.slice(c + 1);
      changed = true;
      continue;
    }
    break;
  }
  return changed && words.length > 0 ? words.join(' ') : null;
}

export interface CommandPolicyOptions {
  /** Default DEFAULT_DENY_PATTERNS (plain strings: no source; pass BUILT_IN_DENY for labelled ones). */
  readonly deny?: readonly (string | DenyRule)[];
  readonly allow?: readonly string[];
}

export class CommandPolicy {
  readonly #deny: readonly {
    readonly pattern: string;
    readonly source: DenySource | undefined;
    readonly regex: RegExp;
  }[];
  readonly #allow: readonly string[];

  constructor(options: CommandPolicyOptions = {}) {
    this.#deny = (options.deny ?? DEFAULT_DENY_PATTERNS).map((rule) => {
      const { pattern, source } = typeof rule === 'string' ? { pattern: rule, source: undefined } : rule;
      return { pattern, source, regex: patternRegExp(pattern) };
    });
    this.#allow = options.allow ?? [];
  }

  /** The deny patterns, in order. */
  get denyPatterns(): readonly string[] {
    return this.#deny.map((entry) => entry.pattern);
  }

  /** The deny rules, in order (a plain string pattern's has no source). */
  #rules(): (string | DenyRule)[] {
    return this.#deny.map(({ pattern, source }) => (source === undefined ? pattern : { pattern, source }));
  }

  /**
   * The same policy without one built-in copy of each of `patterns` (one labelled `built-in`, or a plain string):
   * a machine's or project's own copy of the same pattern stays, and so does every other pattern.
   */
  withoutBuiltIn(patterns: readonly string[]): CommandPolicy {
    const left = [...patterns];
    const deny = this.#rules().filter((rule) => {
      if (typeof rule !== 'string' && rule.source !== 'built-in') return true;
      const at = left.indexOf(typeof rule === 'string' ? rule : rule.pattern);
      if (at === -1) return true;
      left.splice(at, 1);
      return false;
    });
    return new CommandPolicy({ deny, allow: this.#allow });
  }

  /** The same policy with `rules` added to its deny list. */
  withDeny(rules: readonly DenyRule[]): CommandPolicy {
    return new CommandPolicy({ deny: [...this.#rules(), ...rules], allow: this.#allow });
  }

  /**
   * The same policy without the default's running-as-root patterns (one each of PRIVILEGE_ESCALATION_PATTERNS): a
   * project's own extra deny of one stays, and so does every other pattern.
   */
  withoutPrivilegeEscalation(): CommandPolicy {
    return this.withoutBuiltIn(PRIVILEGE_ESCALATION_PATTERNS);
  }

  /** The deny pattern a command hits, the part of the command it hit and whose pattern it is, or null. */
  deniedBy(
    command: string,
  ): { readonly pattern: string; readonly segment: string; readonly source?: DenySource } | null {
    const parsed = parseCommand(command);
    // The parts first, so the answer names the offending part, not the whole line; then each part with its
    // running-as-root wrapper taken off, so `sudo rm -rf /` is still the root wipe where sudo itself is allowed.
    const unwrapped = parsed.segments.map(unwrapPrivilege).filter((segment): segment is string => segment !== null);
    for (const segment of [...parsed.segments, ...unwrapped, parsed.normalized]) {
      const hit = this.#deny.find((entry) => entry.regex.test(segment));
      if (hit !== undefined)
        return { pattern: hit.pattern, segment, ...(hit.source === undefined ? {} : { source: hit.source }) };
    }
    return null;
  }

  denied(command: string): boolean {
    return this.deniedBy(command) !== null;
  }

  /** Throws `command_denied`. */
  check(command: string): void {
    const hit = this.deniedBy(command);
    if (hit !== null) throw new ToolFailure('command_denied', denialMessage(hit));
  }

  /** Every segment is allowed by the allow list or by `extra` (session rules), and nothing is hidden. */
  allowed(command: string, extra: readonly string[] = []): boolean {
    const parsed = parseCommand(command);
    if (parsed.complex || parsed.segments.length === 0) return false;
    const patterns = [...this.#allow, ...extra];
    return parsed.segments.every((segment) => patterns.some((pattern) => matchesPattern(segment, pattern)));
  }
}

/** Programs whose first argument is a subcommand: their session rule keeps it (`pnpm test:*`, not `pnpm:*`). */
const SUBCOMMAND_PROGRAMS = new Set([
  'pnpm',
  'npm',
  'yarn',
  'bun',
  'npx',
  'pnpx',
  'deno',
  'git',
  'cargo',
  'go',
  'docker',
  'kubectl',
  'make',
  'uv',
  'poetry',
  'pip',
  'dotnet',
  'gradle',
  'mvn',
  'swift',
  'rustup',
]);

/**
 * The rule "allow for this session" adds for a command: the program, plus its subcommand for tools that have them
 * (`echo hi` → `echo:*`, `pnpm test --run` → `pnpm test:*`).
 */
export function sessionRuleFor(command: string): string {
  const first = parseCommand(command).segments[0] ?? '';
  const words = first.split(' ').filter(Boolean);
  const program = words[0] ?? '';
  const subcommand = words[1];
  const head =
    SUBCOMMAND_PROGRAMS.has(program) && subcommand !== undefined && !subcommand.startsWith('-')
      ? [program, subcommand]
      : [program];
  return `${head.join(' ')}:*`;
}
