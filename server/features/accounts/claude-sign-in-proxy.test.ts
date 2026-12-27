/**
 * The sign-in proxy's code and progress endpoints (2026-11-24), driven straight against held sign-ins with a fake
 * program (a screen fed by hand, and the writes recorded): whose sign-in answers, when a code is refused, how it is
 * typed, that it never reaches the logs, and that a held sign-in is let go of. The real Claude Code never runs here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppServices } from '../../core/module.ts';
import { HttpError } from '../../core/errors.ts';
import { SignInScreen } from './claude-sign-in-screen.ts';
import {
  afterOutput,
  ENDED_GRACE_MS,
  holdSignIn,
  MAX_HELD_PER_USER,
  releaseSignIn,
  sendSignInCode,
  signInProgress,
  STALL_MS,
  type ProxyHooks,
} from './claude-terminal.ts';
import type { Actor } from './service.ts';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const OTHER_ACCOUNT = '22222222-2222-4222-8222-222222222222';
const TERMINAL = '33333333-3333-4333-8333-333333333333';
const URL = 'https://claude.ai/oauth/authorize?code=true&client_id=x&response_type=code&state=abc';
const CODE = 'GoodCode-123_abc.~XYZ#stateValue';
const NO_GAPS = { key: 0, enter: 0 } as const;

const actor = (userId: string): Actor => ({ userId, orgId: 'org', manager: false, roleId: 'member' });
const OWNER = actor('owner');

let clock = 0;
let services: AppServices;
let writes: string[];
const screens = new Map<string, SignInScreen>();

/** A held sign-in whose program is a screen fed by hand; every write to it is recorded. */
function hold(
  options: { action?: 'sign-in' | 'sign-out'; terminalId?: string; userId?: string; waiting?: boolean } = {},
): ProxyHooks {
  const action = options.action ?? 'sign-in';
  const proxy: ProxyHooks = { screen: new SignInScreen(action) };
  proxy.write = (data) => {
    writes.push(data);
  };
  if (options.waiting !== false)
    proxy.screen.write(`Use the url below to sign in:\n${URL}\n\nPaste code here if prompted > `);
  screens.set(options.terminalId ?? TERMINAL, proxy.screen);
  holdSignIn(services, {
    terminalId: options.terminalId ?? TERMINAL,
    accountId: ACCOUNT,
    userId: options.userId ?? OWNER.userId,
    action,
    proxy,
  });
  return proxy;
}

const statusOf = async (run: () => unknown): Promise<string> => {
  try {
    await run();
    return 'ok';
  } catch (error) {
    return error instanceof HttpError ? error.code : String(error);
  }
};

beforeEach(() => {
  clock = 1_000_000;
  writes = [];
  services = { now: () => new Date(clock) } as Pick<AppServices, 'now'> as AppServices;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('who may read or send', () => {
  it('another person’s sign-in, or one of another account of the same person, is not found', async () => {
    hold();
    expect(await statusOf(() => signInProgress(services, actor('intruder'), ACCOUNT, TERMINAL))).toBe('not_found');
    expect(await statusOf(() => signInProgress(services, OWNER, OTHER_ACCOUNT, TERMINAL))).toBe('not_found');
    expect(
      await statusOf(() => sendSignInCode(services, actor('intruder'), ACCOUNT, TERMINAL, { code: CODE }, NO_GAPS)),
    ).toBe('not_found');
    expect(
      await statusOf(() => sendSignInCode(services, OWNER, OTHER_ACCOUNT, TERMINAL, { code: CODE }, NO_GAPS)),
    ).toBe('not_found');
    expect(writes).toEqual([]);
    // The owner, on the right account, reads it.
    expect(signInProgress(services, OWNER, ACCOUNT, TERMINAL).stage).toBe('waiting-for-code');
  });

  it('a terminal nobody holds is not found', async () => {
    expect(await statusOf(() => signInProgress(services, OWNER, ACCOUNT, TERMINAL))).toBe('not_found');
  });
});

describe('when a code is refused', () => {
  it('while Claude Code is still starting (no link, no prompt)', async () => {
    hold({ waiting: false });
    expect(await statusOf(() => sendSignInCode(services, OWNER, ACCOUNT, TERMINAL, { code: CODE }, NO_GAPS))).toBe(
      'conflict',
    );
    expect(writes).toEqual([]);
  });

  it('while a code is being checked', async () => {
    const proxy = hold();
    await sendSignInCode(services, OWNER, ACCOUNT, TERMINAL, { code: CODE }, NO_GAPS);
    expect(proxy.screen.stage).toBe('checking');
    writes = [];
    expect(await statusOf(() => sendSignInCode(services, OWNER, ACCOUNT, TERMINAL, { code: CODE }, NO_GAPS))).toBe(
      'conflict',
    );
    expect(writes).toEqual([]);
  });

  it('on a sign-out terminal', async () => {
    hold({ action: 'sign-out' });
    expect(await statusOf(() => sendSignInCode(services, OWNER, ACCOUNT, TERMINAL, { code: CODE }, NO_GAPS))).toBe(
      'conflict',
    );
    expect(writes).toEqual([]);
  });

  it('a second send while the first is being typed', async () => {
    hold();
    const first = sendSignInCode(services, OWNER, ACCOUNT, TERMINAL, { code: CODE }, { key: 1, enter: 1 });
    const second = await statusOf(() =>
      sendSignInCode(services, OWNER, ACCOUNT, TERMINAL, { code: 'another-code' }, NO_GAPS),
    );
    await first;
    expect(second).toBe('conflict');
    // Only the first code was typed, once.
    expect(writes.join('')).toBe(`${CODE}\r`);
  });

  it.each([
    ['a line break', 'abc\ndef'],
    ['an escape', 'abc\u001b[2Jdef'],
    ['a space inside', 'abc def'],
    ['a carriage return', 'abcd\rrm'],
    ['too short', 'ab'],
  ])('a code with %s', async (_name, code) => {
    hold();
    expect(await statusOf(() => sendSignInCode(services, OWNER, ACCOUNT, TERMINAL, { code }, NO_GAPS))).toBe(
      'validation',
    );
    expect(writes).toEqual([]);
  });
});

describe('sending a code', () => {
  it('types it one character per write, then Enter alone, trimmed', async () => {
    hold();
    const answer = await sendSignInCode(services, OWNER, ACCOUNT, TERMINAL, { code: `  ${CODE}  ` }, NO_GAPS);
    expect(writes).toEqual([...Array.from(CODE), '\r']);
    expect(answer.stage).toBe('checking');
  });

  it('never reaches the logs, and is masked in the lines while it is typed', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => undefined),
    );
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const proxy = hold();
    // Claude Code echoes each key on a line of its own while the code is typed: a progress read sees no code.
    proxy.write = (data) => {
      writes.push(data);
      if (data !== '\r') proxy.screen.write(`\r\u001b[2K${writes.join('')}`);
    };
    const seen: string[] = [];
    const sending = sendSignInCode(services, OWNER, ACCOUNT, TERMINAL, { code: CODE }, { key: 1, enter: 1 });
    for (let poll = 0; poll < 5; poll += 1) {
      await new Promise((resolve) => setTimeout(resolve, 3));
      seen.push(...signInProgress(services, OWNER, ACCOUNT, TERMINAL).lines);
    }
    const answer = await sending;
    seen.push(...answer.lines);
    await statusOf(() => sendSignInCode(services, OWNER, ACCOUNT, TERMINAL, { code: 'bad code' }, NO_GAPS));
    const calls: readonly (readonly unknown[])[] = [
      ...spies.flatMap((spy) => spy.mock.calls),
      ...stdout.mock.calls,
      ...stderr.mock.calls,
    ];
    const logged = calls
      .flat()
      .map((value) => String(value))
      .join('\n');
    expect(logged).not.toContain(CODE.slice(0, 8));
    expect(seen.join('\n')).not.toMatch(/Good|Code-|stateValue/);
  });
});

describe('the stage', () => {
  it('says unreadable after a minute with nothing to read, and moves on when the screen does', () => {
    const proxy = hold({ waiting: false });
    proxy.screen.write('Select login method:\n❯ 1. Claude account\n  2. Anthropic Console\n');
    expect(signInProgress(services, OWNER, ACCOUNT, TERMINAL).stage).toBe('starting');
    clock += STALL_MS + 1;
    expect(signInProgress(services, OWNER, ACCOUNT, TERMINAL).stage).toBe('unreadable');
    proxy.screen.write(`${URL}\nPaste code here if prompted > `);
    expect(signInProgress(services, OWNER, ACCOUNT, TERMINAL).stage).toBe('waiting-for-code');
  });

  it('says unreadable when a code gets no answer it can read for a minute', async () => {
    hold();
    await sendSignInCode(services, OWNER, ACCOUNT, TERMINAL, { code: CODE }, NO_GAPS);
    expect(signInProgress(services, OWNER, ACCOUNT, TERMINAL).stage).toBe('checking');
    clock += STALL_MS + 1;
    expect(signInProgress(services, OWNER, ACCOUNT, TERMINAL).stage).toBe('unreadable');
  });

  it('reading the progress writes nothing; a "Press Enter" after success is pressed from the output itself', async () => {
    const proxy = hold();
    await sendSignInCode(services, OWNER, ACCOUNT, TERMINAL, { code: CODE }, NO_GAPS);
    writes = [];
    proxy.screen.write('\r\nLogin successful. Press Enter to continue…\r\n');
    signInProgress(services, OWNER, ACCOUNT, TERMINAL);
    signInProgress(services, OWNER, ACCOUNT, TERMINAL);
    expect(writes).toEqual([]);
    afterOutput(proxy);
    afterOutput(proxy);
    expect(writes).toEqual(['\r']);
  });
});

describe('held sign-ins', () => {
  it('are let go of when closed, and a grace after the program ends', () => {
    vi.useFakeTimers();
    const proxy = hold();
    releaseSignIn(services, TERMINAL);
    expect(() => signInProgress(services, OWNER, ACCOUNT, TERMINAL)).toThrow(HttpError);

    hold({ terminalId: OTHER_ACCOUNT });
    proxy.screen.exit(0);
    const ended = hold({ terminalId: TERMINAL });
    ended.screen.exit(0);
    ended.onExit?.();
    expect(signInProgress(services, OWNER, ACCOUNT, TERMINAL).exited).toBe(true);
    vi.advanceTimersByTime(ENDED_GRACE_MS + 1);
    expect(() => signInProgress(services, OWNER, ACCOUNT, TERMINAL)).toThrow(HttpError);
    // The other one, still running, is held.
    expect(signInProgress(services, OWNER, ACCOUNT, OTHER_ACCOUNT).stage).toBe('waiting-for-code');
  });

  it('are bounded per person: nobody else’s sign-in is pushed out, and ended ones go first', () => {
    const victim = hold({ terminalId: TERMINAL, userId: 'victim' });
    const id = (n: number): string => `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`;
    for (let n = 0; n < 50; n += 1) hold({ terminalId: id(n), userId: 'busy' });
    expect(signInProgress(services, actor('victim'), ACCOUNT, TERMINAL).stage).toBe(victim.screen.stage);

    // The busy person's own: at most the cap, their newest kept.
    const held = Array.from({ length: 50 }, (_, n) => n).filter((n) => signInStatus(actor('busy'), id(n)) === 'ok');
    expect(held).toHaveLength(MAX_HELD_PER_USER);
    expect(held.at(-1)).toBe(49);

    // An ended one goes before a running one.
    const runner = actor('runner');
    for (let n = 0; n < MAX_HELD_PER_USER; n += 1) hold({ terminalId: id(100 + n), userId: 'runner' });
    const ended = signInScreenOf(id(105));
    ended.exit(1);
    hold({ terminalId: id(200), userId: 'runner' });
    expect(signInStatus(runner, id(105))).toBe('not_found');
    expect(signInStatus(runner, id(100))).toBe('ok');
  });
});

/** Whether the person can read the sign-in `terminalId` of ACCOUNT. */
function signInStatus(who: Actor, terminalId: string): string {
  try {
    signInProgress(services, who, ACCOUNT, terminalId);
    return 'ok';
  } catch (error) {
    return error instanceof HttpError ? error.code : String(error);
  }
}

function signInScreenOf(terminalId: string): SignInScreen {
  const screen = screens.get(terminalId);
  if (screen === undefined) throw new Error(`no screen for ${terminalId}`);
  return screen;
}
