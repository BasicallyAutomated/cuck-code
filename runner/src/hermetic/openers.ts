/**
 * Which commands open a browser or a desktop app (A3.29). The PATH shims (./shims.ts) stand in for the names; the
 * in-process guard (./preload.ts) and the fake opener tests use (tests/support/hermetic) classify a spawn with
 * `openerTarget`, which also catches the absolute paths and the shell built-ins a PATH shim cannot.
 */

/** Names the shims replace on PATH. Each one, run, opens a window on somebody's desktop. */
export const OPENER_NAMES: readonly string[] = [
  'xdg-open',
  'open',
  'sensible-browser',
  'x-www-browser',
  'www-browser',
  'gnome-open',
  'kde-open',
  'kde-open5',
  'kfmclient',
  'exo-open',
  'wslview',
  'firefox',
  'chromium',
  'chromium-browser',
  'google-chrome',
  'google-chrome-stable',
  'microsoft-edge',
  'brave-browser',
];

/** Opener names that only exist as programs on Windows (no shim: the guard catches them). */
const WINDOWS_OPENERS = new Set(['explorer', 'rundll32', 'msedge', 'chrome']);

const base = (command: string): string => {
  const name = command.split(/[\\/]/).pop() ?? command;
  return name.toLowerCase().replace(/\.(exe|cmd|bat|com)$/, '');
};

const SHELL = new Set(['sh', 'bash', 'dash', 'zsh', 'cmd', 'powershell', 'pwsh']);

/** Splits a shell line into words, roughly (quotes kept together); enough to find a command name. */
function words(line: string): string[] {
  return [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '');
}

/** The command name a shell line starts with, after `exec`, `env VAR=x` and `nohup`. */
function firstCommand(line: string): { readonly name: string; readonly rest: string[] } | null {
  const parts = words(line.trim());
  while (parts.length > 0) {
    const head = parts[0] ?? '';
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(head) || ['exec', 'env', 'nohup', 'setsid', 'command'].includes(head)) {
      parts.shift();
      continue;
    }
    return { name: head, rest: parts.slice(1) };
  }
  return null;
}

/**
 * The target a spawn would open ("xdg-open https://x"), or null when it is not an opener. `shell` is the spawn's
 * own `shell` option (a whole line in `command`); a shell started explicitly (`sh -c '…'`) is followed one level.
 */
export function openerTarget(command: string, args: readonly string[] = [], shell = false): string | null {
  if (shell) {
    const first = firstCommand([command, ...args].join(' '));
    return first === null ? null : openerTarget(first.name, first.rest, false);
  }
  const name = base(command);
  const line = [name, ...args].join(' ').slice(0, 300);
  if (OPENER_NAMES.includes(name) || WINDOWS_OPENERS.has(name)) {
    if (name === 'rundll32' && !args.some((arg) => /url\.dll|shell32/i.test(arg))) return null;
    if (name === 'explorer' && args.length === 0) return null;
    return line;
  }
  if (name === 'gio' && args[0] === 'open') return line;
  if (name === 'start' && args.length > 0) return line;
  if (SHELL.has(name)) {
    if (name === 'cmd') {
      const at = args.findIndex((arg) => /^\/[ck]$/i.test(arg));
      const inner = at === -1 ? '' : args.slice(at + 1).join(' ');
      if (/(^|[\s&|(])start(\s|$)/i.test(inner)) return line;
      return inner === '' ? null : openerTarget(inner, [], true);
    }
    if (name === 'powershell' || name === 'pwsh') {
      return args.some((arg) => /start-process|\bstart\b|invoke-item|\bii\b/i.test(arg)) ? line : null;
    }
    const at = args.indexOf('-c');
    const inner = at === -1 ? undefined : args[at + 1];
    return inner === undefined ? null : openerTarget(inner, [], true);
  }
  return null;
}
