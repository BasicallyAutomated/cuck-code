/**
 * Signing a Claude account in (or out) from the page (A4e.5; 2026-11-20; docs/w0/A0.7): Settings › Claude Code
 * accounts opens a terminal on THIS machine that runs exactly Claude Code's own `claude auth login --claudeai` (or
 * `claude auth logout`) under the account's own config folder, and nothing else: no shell, so the person can do
 * nothing in it but complete Anthropic's own sign-in (its link, then the code Anthropic shows them).
 *
 * This server takes no part in the sign-in. The keystrokes go to the binary like any terminal's (held in memory for a
 * reconnect, never stored or logged), and what Claude Code writes in that folder is never opened here: the badge
 * afterwards is Claude Code's own `auth status` (./claude-launch.ts). The environment is BUILT (the engines'
 * allowlist plus the account's folders), so no key or token of the host's reaches it.
 *
 * A real TTY through script(1) where the machine has it (util-linux on Linux, the serve image; the BSD one on macOS),
 * else plain pipes (the sign-in prints its link either way).
 *
 * The sign-in PROXY (2026-11-24): while it runs,
 * what the program prints is also read as plain text (./claude-sign-in-screen.ts), so the card shows Claude Code's link
 * and stage; the code the person pastes in the card's field is typed into the program here, one character at a time
 * then Enter, straight to its stdin (`sendSignInCode`), never through the page's terminal. The code passes through this
 * process's memory on its way and is never logged, kept or answered. The terminal stays as a fallback on the card.
 */
import type {
  ClaudeSignInProgress,
  CodeTerminal,
  OpenClaudeSignInTerminalRequest,
  SendClaudeSignInCodeRequest,
} from '../../../src/api/contract/index.ts';
import { CLAUDE_SIGN_IN_CODE_MAX } from '../../../src/api/worker/http/accounts.ts';
import { conflict, HttpError, notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { launchOf, removeTtyFile, startCommandTerminal, ttyFileFor } from '../code/command-terminal.ts';
import type { OpenedTerminal, TerminalSink } from '../code/execution.ts';
import { liveOf } from '../code/module.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { claudeCodeInstall } from '../engines/claude-install.ts';
import { ENV_ALLOWLIST, ensureAccountFolders } from '../engines/sign-in.ts';
import { ownClaudeAccount } from './claude.ts';
import { SIGN_IN_COLS, SignInScreen } from './claude-sign-in-screen.ts';
import type { AccountsEnv, Actor } from './service.ts';

/** The terminal's key in the code module's live work (its realtime channel's project part). */
export const signInTerminalKey = (accountId: string): string => `claude-sign-in.${accountId}`;

/** Claude Code's own sign-in and sign-out (the CLI's `<command> claude sign-in` runs the same login). */
export const SIGN_IN_ARGS: Readonly<Record<OpenClaudeSignInTerminalRequest['action'], readonly string[]>> = {
  'sign-in': ['auth', 'login', '--claudeai'],
  'sign-out': ['auth', 'logout'],
};

export { SIGN_IN_COLS };

/** What the proxy needs of the running program: its output read as a screen, and a way to type into it. */
export interface ProxyHooks {
  readonly screen: SignInScreen;
  write?: (data: string) => void;
  /** Enter already answered a "Press Enter to continue" after success. */
  enterSent?: boolean;
  /** The program ended (the held sign-in is let go of after a grace). */
  onExit?: () => void;
}

/** Output reached the screen: Claude Code may end its success with "Press Enter to continue", which is pressed for it. */
export function afterOutput(proxy: ProxyHooks): void {
  if (proxy.screen.wantsEnterAfterSuccess && proxy.enterSent !== true && proxy.write !== undefined) {
    proxy.enterSent = true;
    proxy.write('\r');
  }
}

/** The program, its output read as the proxy's screen too (./claude-sign-in-screen.ts). */
function startTerminal(
  launch: ReturnType<typeof launchOf>,
  cwd: string,
  env: Readonly<Record<string, string>>,
  sink: TerminalSink,
  proxy: ProxyHooks,
  ttyFile: string | null,
): OpenedTerminal {
  return startCommandTerminal(
    'claude',
    launch,
    cwd,
    env,
    sink,
    {
      output: (text) => {
        proxy.screen.write(text);
        afterOutput(proxy);
      },
      exit: (code) => {
        proxy.screen.exit(code);
        proxy.onExit?.();
      },
      // The screen first: the program may draw at the new width before stty itself has returned.
      resized: (cols) => {
        proxy.screen.resize(cols);
      },
      writer: (write) => {
        proxy.write = write;
      },
    },
    ttyFile,
  );
}

/** Opens the sign-in (or sign-out) terminal for one of the person's own Claude subscriptions. */
export async function openSignInTerminal(
  services: AppServices,
  env: AccountsEnv,
  actor: Actor,
  accountId: string,
  request: OpenClaudeSignInTerminalRequest,
): Promise<CodeTerminal> {
  const row = await ownClaudeAccount(env, actor, accountId);
  if (row.kind !== 'claude-subscription')
    throw validation('An Anthropic key account has nothing to sign in: Claude Code runs on the key itself.');
  const install = await claudeCodeInstall(services);
  if (!install.installed)
    throw new HttpError('unavailable', 'Claude Code isn’t installed on this machine: install it, then try again.');
  const folders = await ensureAccountFolders(enginesRoot(services), actor.orgId, row.id);
  const childEnv: Record<string, string> = {};
  for (const name of ENV_ALLOWLIST) {
    const value = process.env[name];
    if (value !== undefined) childEnv[name] = value;
  }
  childEnv['TERM'] = 'xterm-256color';
  childEnv['DISABLE_AUTOUPDATER'] = '1';
  childEnv['CLAUDE_CONFIG_DIR'] = folders.config;
  childEnv['HOME'] = folders.home;
  childEnv['USERPROFILE'] = folders.home;
  // Where script(1)'s shell names its TTY (a private folder of this sign-in's, removed when it ends).
  const ttyFile = ttyFileFor('cc-sign-in-');
  const launch = launchOf(
    services.config.CLAUDE_CODE_BINARY,
    SIGN_IN_ARGS[request.action],
    { cols: SIGN_IN_COLS, rows: request.rows },
    process.env,
    ttyFile,
  );
  if (!launch.resizable) removeTtyFile(ttyFile);
  const proxy: ProxyHooks = { screen: new SignInScreen(request.action, SIGN_IN_COLS) };
  const view = await liveOf(services).openTerminal(
    signInTerminalKey(row.id),
    actor.userId,
    { cols: SIGN_IN_COLS, rows: request.rows },
    (sink) =>
      Promise.resolve(startTerminal(launch, folders.home, childEnv, sink, proxy, launch.resizable ? ttyFile : null)),
  );
  holdSignIn(services, {
    terminalId: view.id,
    accountId: row.id,
    userId: actor.userId,
    action: request.action,
    proxy,
  });
  return view;
}

// ── the proxy ───────────────────────────────────────────────────────────────────────────────────────

interface HeldSignIn {
  readonly terminalId: string;
  readonly accountId: string;
  readonly userId: string;
  readonly action: OpenClaudeSignInTerminalRequest['action'];
  readonly proxy: ProxyHooks;
  /** When it was opened, and when its code was sent: a stage that does not move on is said to be unreadable. */
  readonly openedAt: number;
  sentAt: number | null;
  /** The code is being typed: a second one is refused until it is done. */
  sending: boolean;
}

/** The sign-ins this process holds, per server (a restart ends them, like the terminals themselves). */
const held = new WeakMap<AppServices, Map<string, HeldSignIn>>();
/** At most this many per person: past it, their ended ones go first, then their oldest. */
export const MAX_HELD_PER_USER = 8;
/** How long an ended sign-in's answer stays readable (the card reads its last stage), then it is let go of. */
export const ENDED_GRACE_MS = 2 * 60_000;
/** How long Claude Code may show nothing the card can read (no link yet, or no answer to the code). */
export const STALL_MS = 60_000;

function heldOf(services: AppServices): Map<string, HeldSignIn> {
  let map = held.get(services);
  if (map === undefined) {
    map = new Map();
    held.set(services, map);
  }
  return map;
}

/**
 * Holds a sign-in the card may read and send a code to (`openSignInTerminal` calls it for each terminal it opens; the
 * tests hold a stand-in through it). It is let go of when the person closes it, or a grace after the program ends.
 */
export function holdSignIn(
  services: AppServices,
  entry: Pick<HeldSignIn, 'terminalId' | 'accountId' | 'userId' | 'action' | 'proxy'>,
): void {
  const map = heldOf(services);
  map.set(entry.terminalId, {
    ...entry,
    openedAt: services.now().getTime(),
    sentAt: null,
    sending: false,
  });
  entry.proxy.onExit = () => {
    setTimeout(() => {
      map.delete(entry.terminalId);
    }, ENDED_GRACE_MS).unref();
  };
  // Bounded per person, so nobody's sign-ins push anyone else's out: their own ended ones go first.
  const others = [...map.values()].filter(
    (other) => other.userId === entry.userId && other.terminalId !== entry.terminalId,
  );
  const order = [
    ...others.filter((other) => other.proxy.screen.exited),
    ...others.filter((other) => !other.proxy.screen.exited),
  ];
  for (const out of order.slice(0, Math.max(0, others.length + 1 - MAX_HELD_PER_USER))) map.delete(out.terminalId);
}

/** Lets go of a sign-in at once (the person closed it). */
export function releaseSignIn(services: AppServices, terminalId: string): void {
  held.get(services)?.delete(terminalId);
}

function heldSignIn(services: AppServices, actor: Actor, accountId: string, terminalId: string): HeldSignIn {
  const entry = held.get(services)?.get(terminalId);
  // Another person's sign-in, or one of another account, is not found (as the terminal itself is).
  if (entry?.userId !== actor.userId || entry.accountId !== accountId) throw notFound('The terminal');
  return entry;
}

function progressOf(services: AppServices, entry: HeldSignIn): ClaudeSignInProgress {
  const screen = entry.proxy.screen;
  const now = services.now().getTime();
  let stage: ClaudeSignInProgress['stage'] = entry.sending ? 'checking' : screen.stage;
  // A screen the card cannot read (a menu, an answer in words it does not know): the person is sent to the terminal.
  if (!screen.exited) {
    if (stage === 'starting' && now - entry.openedAt > STALL_MS) stage = 'unreadable';
    if (stage === 'checking' && entry.sentAt !== null && now - entry.sentAt > STALL_MS) stage = 'unreadable';
  }
  return {
    terminalId: entry.terminalId,
    accountId: entry.accountId,
    action: entry.action,
    stage,
    url: screen.url,
    promptSeen: screen.promptSeen,
    lines: screen.lines(),
    exited: screen.exited,
    exitCode: screen.exitCode,
  };
}

/** What the person's sign-in terminal shows (its link and stage). Reading it changes nothing. */
export function signInProgress(
  services: AppServices,
  actor: Actor,
  accountId: string,
  terminalId: string,
): ClaudeSignInProgress {
  return progressOf(services, heldSignIn(services, actor, accountId, terminalId));
}

/** A code Anthropic's page shows: letters, digits and the few marks its codes carry (`<code>#<state>`). */
const CODE_SHAPE = /^[A-Za-z0-9._~#=+/:-]+$/;
const CODE_MIN = 4;
/** The gap between typed characters, and before Enter (each its own write, as a person's keys arrive). */
export const KEY_GAP_MS = 4;
export const ENTER_GAP_MS = 150;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Types the code into Claude Code, then Enter. Each character is its own write (Claude Code 2.1.105–2.1.107 dropped a
 * paste at this prompt while it took typed keys; anthropics/claude-code#47669), and Enter is `\r`, what a terminal's
 * Enter key sends to a program in raw mode (Ink). The code is never logged, kept or echoed back: an error names no part
 * of it.
 */
export async function sendSignInCode(
  services: AppServices,
  actor: Actor,
  accountId: string,
  terminalId: string,
  request: SendClaudeSignInCodeRequest,
  gaps: { readonly key: number; readonly enter: number } = { key: KEY_GAP_MS, enter: ENTER_GAP_MS },
): Promise<ClaudeSignInProgress> {
  const entry = heldSignIn(services, actor, accountId, terminalId);
  const code = request.code.trim();
  if (code.length < CODE_MIN || code.length > CLAUDE_SIGN_IN_CODE_MAX)
    throw validation(`The code must be ${String(CODE_MIN)} to ${String(CLAUDE_SIGN_IN_CODE_MAX)} characters long.`);
  if (!CODE_SHAPE.test(code))
    throw validation('The code has a character a sign-in code never has (only letters, digits and -._~#=+/:).');
  const screen = entry.proxy.screen;
  if (
    entry.action !== 'sign-in' ||
    entry.sending ||
    screen.stage !== 'waiting-for-code' ||
    entry.proxy.write === undefined
  )
    throw conflict('Claude Code isn’t waiting for a code in this terminal.');
  const write = entry.proxy.write;
  entry.sending = true;
  screen.sending();
  try {
    for (const char of code) {
      if (screen.exited) break;
      write(char);
      await wait(gaps.key);
    }
    await wait(gaps.enter);
    screen.submitted();
    entry.sentAt = services.now().getTime();
    if (!screen.exited) write('\r');
  } finally {
    entry.sending = false;
  }
  return progressOf(services, entry);
}

/** Ends the person's sign-in terminal (closing the dialog, or Cancel). */
export function closeSignInTerminal(
  services: AppServices,
  actor: Actor,
  accountId: string,
  terminalId: string,
): Promise<CodeTerminal> {
  const closing = liveOf(services).closeTerminal(signInTerminalKey(accountId), actor.userId, terminalId);
  // Only the person's own sign-in of this account is let go of: the close itself refuses anyone else's.
  return closing.then((view) => {
    const entry = held.get(services)?.get(terminalId);
    if (entry?.userId === actor.userId && entry.accountId === accountId) releaseSignIn(services, terminalId);
    return view;
  });
}
