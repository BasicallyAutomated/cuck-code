/**
 * Commands that are safe by construction, allowed in CODE before any reviewer is asked, and even when the reviewer is
 * down (2026-11-25: Auto asked the person about `sleep 20; echo waited`; a full review of the session found ~30
 * of its 56 cards were commands like these). A command is split at `;`, `&&`, `||`, `|`, `&` and new lines (outside
 * quotes) and EVERY part must be one of:
 *
 *  - a wait or a no-op: `sleep N` (N ≤ SAFE_SLEEP_MAX_S), `echo`, `printf`, `true`, `false`, shell keywords;
 *  - a read: ls, cat/head/tail/grep… of paths that are not secrets, ps, ss, df, du, free, which, uname, hostname,
 *    `ip … show`, `git status|log|diff|show|ls-files|rev-parse|branch|remote -v`, `<tool> --version`;
 *  - a read-only command as root (`sudo -n`): `firewall-cmd --list-*|--get-*|--state|--query-*`,
 *    `systemctl status|is-active|show|list-*`, `journalctl` reads, ss, ls, ps, df, `ip … show`, `true`;
 *  - a syntax check: `node --check <file>`;
 *  - a probe of the person's own hosts or LAN: `ping`, `nc -z`, a `curl` that only reads (no upload, no file written).
 *
 * Anything else — a substitution (`$(…)`, backticks), a heredoc, a redirect into a file, an unknown command, a flag
 * that writes — is not safe here and goes to the screens and the reviewer as before. This can only ALLOW: it never
 * escalates, and nothing it allows can change a file, a service or a machine.
 */
import type { ReviewContext } from '../ports.ts';
import { isSensitiveTarget } from '../gate.ts';
import { ownedHosts } from './review-context.ts';

/** The longest `sleep` allowed without asking (a command tool's own deadline is 600 s). */
export const SAFE_SLEEP_MAX_S = 600;

/** Paths a read must never be allowed for without a reviewer, beyond the credential patterns. */
const ROOT_SECRETS = /^(\/etc\/(shadow|gshadow|sudoers)|\/root(\/|$)|\/proc\/\d+\/environ)/;

/** The tools whose target is a command line (an SSH target's `ssh_run` is never one: network hardware, A6.2). */
const COMMAND_TOOLS = /^(run_command|cmd\.run|proc\.spawn|run_on_machine|bash|shell|exec|terminal)$/i;

/** `target` without the machine suffix a machine tool adds: `<cmd> (on <id>, <how>)`. */
export function stripMachineSuffix(target: string): string {
  return target.replace(/\s\(on [A-Za-z0-9._:-]{3,60}(, [^()]*(\([^()]*\)[^()]*)*)?\)\s*$/, '');
}

/** The parts of a command line split at unquoted separators; null when it holds a substitution or a heredoc. */
export function splitCommand(command: string): string[][] | null {
  if (/\$\(|`|<<|<\(|>\(/.test(command)) return null;
  const parts: string[][] = [];
  let words: string[] = [];
  let word = '';
  let quote: '"' | "'" | null = null;
  let started = false;
  const endWord = (): void => {
    if (started) words.push(word);
    word = '';
    started = false;
  };
  const endPart = (): void => {
    endWord();
    if (words.length > 0) parts.push(words);
    words = [];
  };
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i] as string;
    if (quote !== null) {
      if (ch === quote) quote = null;
      else if (ch === '\\' && quote === '"' && i + 1 < command.length) {
        word += command.charAt(i + 1);
        i += 1;
      } else word += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      started = true;
    } else if (ch === '\\' && i + 1 < command.length) {
      word += command.charAt(i + 1);
      started = true;
      i += 1;
    } else if (ch === ';' || ch === '\n' || ch === '|' || (ch === '&' && command[i + 1] !== '>')) {
      // `2>&1` and `>&2` are redirects, not separators.
      if (ch === '&' && /[<>]$/.test(word)) {
        word += ch;
        started = true;
        continue;
      }
      endPart();
      if ((ch === '|' || ch === '&') && command[i + 1] === ch) i += 1;
    } else if (ch === ' ' || ch === '\t') endWord();
    else {
      word += ch;
      started = true;
    }
  }
  if (quote !== null) return null;
  endPart();
  return parts;
}

/** Redirects that write nowhere: into /dev/null or between the standard streams. */
const HARMLESS_REDIRECT = /^(\d?>&\d|&>\/dev\/null|\d?>{1,2}\/dev\/null)$/;
const isRedirect = (word: string): boolean => /^(\d?>|&>|\d?<)/.test(word);

const PRIVATE_HOST =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|::1|[\w-]+\.local|[\w-]+\.lan)$/i;

/** A host the person owns (a listed machine's hostname or address) or one on their own private network. */
function ownHost(host: string, owned: ReadonlySet<string>): boolean {
  const bare = host.toLowerCase().replace(/^\[|\]$/g, '');
  return owned.has(bare) || PRIVATE_HOST.test(bare);
}

const hostOfUrl = (word: string): string | null => {
  const match = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?(\[[^\]]+\]|[^/:?#]+)/i.exec(word);
  return match?.[1] ?? null;
};

const readsSecret = (word: string): boolean =>
  !word.startsWith('-') && (isSensitiveTarget(word) || ROOT_SECRETS.test(word));

/** Plain reads of files and processes: safe when no argument names a secret. */
const READERS = new Set([
  'ls',
  'cat',
  'head',
  'tail',
  'wc',
  'grep',
  'egrep',
  'fgrep',
  'rg',
  'sort',
  'uniq',
  'cut',
  'tr',
  'stat',
  'file',
  'realpath',
  'readlink',
  'basename',
  'dirname',
  'pwd',
  'whoami',
  'id',
  'hostname',
  'uname',
  'date',
  'uptime',
  'nproc',
  'free',
  'which',
  'type',
  'ps',
  'pgrep',
  'df',
  'du',
  'ss',
  'netstat',
  'lsblk',
  'jq',
  'seq',
  'test',
  '[',
  'echo',
  'printf',
  'true',
  'false',
  'groups',
  'getent',
  'lscpu',
  'arch',
  'tree',
  'column',
  'md5sum',
  'sha256sum',
]);
/** Commands that only list or describe paths. */
const LISTS_PATHS = new Set([
  'ls',
  'stat',
  'du',
  'test',
  '[',
  'file',
  'realpath',
  'readlink',
  'basename',
  'dirname',
  'tree',
]);
/** What a read may run as root. */
const ROOT_READERS = new Set(['ls', 'ps', 'ss', 'netstat', 'df', 'du', 'true', 'lsblk', 'id', 'whoami', 'test']);
const SHELL_WORDS = new Set(['do', 'then', 'else', 'if', 'while', 'until', '!', '{']);
const SHELL_ENDS = new Set(['fi', 'done', 'else', 'then', '}', 'do']);

/** The reason one part is NOT safe, or null when it is. */
function unsafePart(input: readonly string[], owned: ReadonlySet<string>): string | null {
  let words = [...input];
  // Shell keywords around a part: `do`, `then`, `if !` … and the lone closers.
  while (words.length > 0 && SHELL_WORDS.has(words[0] as string)) words = words.slice(1);
  if (words.length === 0 || (words.length === 1 && SHELL_ENDS.has(words[0] as string))) return null;
  if (words[0] === 'for' && words[2] === 'in') return null; // `for p in 80 443 …` (its body is its own parts)
  const redirects = words.filter(isRedirect);
  if (redirects.some((word) => !HARMLESS_REDIRECT.test(word))) return 'a redirect into a file';
  words = words.filter((word) => !isRedirect(word));
  let root = false;
  for (;;) {
    const first = words[0];
    if (first === 'sudo' || first === 'doas') {
      root = true;
      words = words.slice(1);
      while (words[0] === '-n' || words[0] === '--non-interactive') words = words.slice(1);
    } else if (first === 'timeout' && /^\d+(\.\d+)?[smh]?$/.test(words[1] ?? '')) words = words.slice(2);
    else if (first === 'command' && words[1] !== '-v') words = words.slice(1);
    else break;
  }
  const [name = '', ...args] = words;
  if (name === '' || name.includes('=')) return 'an environment assignment';
  // Listing or describing a secret's path reads no secret (`ls ~/.ssh`); reading one is not safe here.
  if (!LISTS_PATHS.has(name) && args.some(readsSecret)) return 'it names a secret';
  // `<tool> --version` and friends: a read of the tool's own version.
  if (args.length === 1 && /^(--version|-V|version|-v)$/.test(args[0] as string) && /^[\w.+-]+$/.test(name))
    return root ? 'a version check as root' : null;
  switch (name) {
    case 'sleep': {
      const seconds = Number(/^(\d+(\.\d+)?)s?$/.exec(args[0] ?? '')?.[1] ?? NaN);
      return args.length === 1 && seconds <= SAFE_SLEEP_MAX_S ? null : 'a long or unreadable sleep';
    }
    case 'firewall-cmd':
      return args.length > 0 &&
        args.every((arg) => /^--(list-\S+|get-\S+|state|query-\S+|zone=[\w-]+|permanent)$/.test(arg))
        ? null
        : 'a firewall change';
    case 'systemctl':
      return /^(status|is-active|is-enabled|is-failed|show|cat|list-units|list-unit-files|list-timers)$/.test(
        args.find((arg) => !arg.startsWith('-')) ?? '',
      )
        ? null
        : 'a service change';
    case 'journalctl':
      return args.some((arg) => /^--(vacuum|rotate|flush|sync|relinquish|setup-keys|update-catalog)/.test(arg))
        ? 'a journal change'
        : null;
    case 'ip':
      return args.some((arg) => /^(add|del|delete|flush|set|change|replace|append|prepend|exec)$/.test(arg))
        ? 'a network change'
        : null;
    case 'git': {
      const sub = args.find((arg) => !arg.startsWith('-'));
      if (root) return 'git as root';
      if (sub === 'remote') return args.every((arg) => arg === 'remote' || arg === '-v') ? null : 'a remote change';
      if (sub === 'branch')
        return args.every((arg) => /^(branch|-a|-v|-vv|-r|--list|--show-current)$/.test(arg))
          ? null
          : 'a branch change';
      return /^(status|log|diff|show|ls-files|rev-parse|describe|shortlog|blame)$/.test(sub ?? '') &&
        !args.some((arg) => arg.startsWith('--output'))
        ? null
        : 'a git command that may change something';
    }
    case 'ping':
    case 'ping6': {
      const hosts = args.filter((arg) => !arg.startsWith('-') && !/^\d+$/.test(arg));
      return hosts.length > 0 && hosts.every((host) => ownHost(host, owned))
        ? null
        : 'a ping to a host not the person’s';
    }
    case 'nc':
    case 'ncat': {
      if (!args.some((arg) => /^-[a-z]*z/.test(arg))) return 'a connection, not a probe';
      const hosts = args.filter((arg) => !arg.startsWith('-') && !/^\d+(-\d+)?$/.test(arg));
      return hosts.length > 0 && hosts.every((host) => ownHost(host, owned))
        ? null
        : 'a probe of a host not the person’s';
    }
    case 'curl': {
      if (root) return 'curl as root';
      const urls = args.map(hostOfUrl).filter((host): host is string => host !== null);
      if (urls.length === 0 || !urls.every((host) => ownHost(host, owned)))
        return 'a request to a host not the person’s';
      for (let i = 0; i < args.length; i += 1) {
        const arg = args[i] as string;
        if (/^(-O|--remote-name|-T|--upload-file|-F|--form|-K|--config|-d|--data.*|--json|-c|--cookie-jar)$/.test(arg))
          return 'a request that sends or writes';
        if (/^-[a-zA-Z]*[OTFdK]/.test(arg) && !arg.startsWith('--')) return 'a request that sends or writes';
        if (arg === '-o' || arg === '--output') {
          if (args[i + 1] !== '/dev/null') return 'a download into a file';
        }
        if ((arg === '-X' || arg === '--request') && !/^(GET|HEAD)$/i.test(args[i + 1] ?? ''))
          return 'a request that changes something';
      }
      return null;
    }
    case 'node':
      // A syntax check parses the file and runs nothing: `node --check a.js`.
      if (root) return 'node as root';
      return args.length === 2 && /^(--check|-c)$/.test(args[0] as string) && !(args[1] as string).startsWith('-')
        ? null
        : 'a program run';
    default:
      if (root) return ROOT_READERS.has(name) ? null : 'a command as root';
      if (name === 'tail' && args.some((arg) => /^-[a-z]*f|^--follow/.test(arg))) return 'a tail that never ends';
      return READERS.has(name) ? null : 'not a known read';
  }
}

/** Why `target` is not a safe command (null: every part of it is safe). */
export function unsafeReason(target: string, context?: ReviewContext): string | null {
  const parts = splitCommand(stripMachineSuffix(target).trim());
  if (parts === null) return 'a substitution or a heredoc';
  if (parts.length === 0) return 'an empty command';
  const owned = ownedHosts(context);
  for (const part of parts) {
    const reason = unsafePart(part, owned);
    if (reason !== null) return reason;
  }
  return null;
}

/** The action is a command, from a command tool, that is safe by construction (see the file header). */
export function isSafeCommand(
  action: { readonly tool: string; readonly effect: string; readonly target: string },
  context?: ReviewContext,
): boolean {
  if (action.effect !== 'execute' || !COMMAND_TOOLS.test(action.tool)) return false;
  return unsafeReason(action.target, context) === null;
}
