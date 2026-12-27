/**
 * The sign-in proxy's screen model (2026-11-24): Claude Code's sign-in output, as an Ink program draws it, read
 * back as its link, its stage and a few plain lines. The byte streams below are written the way Ink writes (colours,
 * a hidden cursor, a redraw that erases the previous frame line by line), with the prompt text Claude Code is reported
 * to print (; anthropics/claude-code#47745). They are NOT recordings of the real binary,
 * which this repo never runs.
 */
import { describe, expect, it } from 'vitest';
import { findUrl, isOAuthUrl, SignInScreen } from './claude-sign-in-screen.ts';

const URL =
  'https://claude.ai/oauth/authorize?code=true&client_id=9d1c250a-e61b-44d9-88ed-5944d1962f5e&response_type=code' +
  '&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&scope=org%3Acreate_api_key+user%3Aprofile' +
  '+user%3Ainference&code_challenge=Zb3l0xq0dS1yVd5lH6sQ6l3m8n0p2r4t6v8x0z2B4D6&code_challenge_method=S256' +
  '&state=Qm9vbGVhbkZhbHNlVHJ1ZU9yYW5nZUJhbmFuYUNoZXJyeQ';
const ESC = '\u001b';
const colour = (text: string): string => `${ESC}[38;2;215;119;87m${text}${ESC}[39m`;
/** Ink's log-update: erase the previous frame (`lines` lines), then the new one. */
const erase = (lines: number): string => `${ESC}[2K${ESC}[1A`.repeat(lines - 1) + `${ESC}[2K${ESC}[G`;
/** Wraps text at `width` the way Ink's own layout does (a hard line break, no hyphen). */
const wrap = (text: string, width: number): string =>
  text.match(new RegExp(`.{1,${String(width)}}`, 'g'))?.join('\n') ?? '';

const frame = (input: string): string =>
  `${colour('Browser didn’t open? Use the url below to sign in:')}\n\n${URL}\n\nPaste code here if prompted > ${input}`;

describe('SignInScreen', () => {
  it('finds the link through colours, a hidden cursor and Ink redraws, and asks for the code', () => {
    const screen = new SignInScreen('sign-in');
    screen.write(`${ESC}[?25l${ESC}[?2004h${frame('')}`);
    for (const typed of ['a', 'ab', 'abc']) screen.write(erase(5) + frame(typed));
    expect(screen.url).toBe(URL);
    expect(screen.stage).toBe('waiting-for-code');
    expect(screen.promptSeen).toBe(true);
    // One frame on the screen, not four: the redraws replaced it.
    expect(screen.lines().filter((line) => line.startsWith('Paste code'))).toHaveLength(1);
    // What was typed at the prompt never shows.
    expect(screen.lines().join('\n')).not.toContain('abc');
  });

  it('joins a link the program wrapped at its width', () => {
    const screen = new SignInScreen('sign-in', 80);
    screen.write(
      `Browser didn't open? Use the url below to sign in:\n${wrap(URL, 80)}\n\nPaste code here if prompted > `,
    );
    expect(screen.url).toBe(URL);
    // The rows the link was wrapped over are not shown again as lines.
    expect(screen.lines()).toEqual([
      "Browser didn't open? Use the url below to sign in:",
      'Paste code here if prompted >',
    ]);
  });

  it('does not repeat the short last piece of a wrapped link among the lines', () => {
    const link = URL.slice(0, 165);
    const screen = new SignInScreen('sign-in', 80);
    screen.write(`Sign in:\n${wrap(link, 80)}\nPaste code here if prompted > `);
    expect(screen.url).toBe(link);
    expect(screen.lines()).toEqual(['Sign in:', 'Paste code here if prompted >']);
  });

  it('joins a link wrapped inside a padded box', () => {
    const screen = new SignInScreen('sign-in', 80);
    const boxed = wrap(URL, 76)
      .split('\n')
      .map((line) => `  ${line}  `)
      .join('\n');
    screen.write(`Use the url below to sign in:\n${boxed}\nPaste code here if prompted > `);
    expect(screen.url).toBe(URL);
  });

  it('joins a link wrapped inside a bordered box, borders and padding stripped', () => {
    // A box narrower than the terminal: the right border at the same column on every row says the row is filled.
    const rows = wrap(URL, 60)
      .split('\n')
      .map((line) => `│ ${line.padEnd(60)} │`);
    const screen = new SignInScreen('sign-in', 200);
    screen.write(`╭${'─'.repeat(62)}╮\n${rows.join('\n')}\n╰${'─'.repeat(62)}╯\nPaste code here if prompted > `);
    expect(screen.url).toBe(URL);
  });

  it('does not glue a word onto a link that ends its row without filling it', () => {
    const screen = new SignInScreen('sign-in');
    screen.write(`${URL}\nWaiting...\nPaste code here if prompted > `);
    expect(screen.url).toBe(URL);
    // Wrapped exactly at a narrow width, a word on the next row is still not part of it unless the row was full.
    expect(findUrl([URL, 'Waiting...'], true, [], 1000)?.url).toBe(URL);
    expect(findUrl([URL.slice(0, 80), URL.slice(80)], true, [], 80)?.url).toBe(URL);
  });

  it('keeps the whole link when a narrower redraw cannot be joined back', () => {
    const screen = new SignInScreen('sign-in');
    screen.write(`Use the url below to sign in:\n${URL}\nPaste code here if prompted > `);
    expect(screen.url).toBe(URL);
    // The page's terminal is shown at 70 columns; Ink draws again inside a box this screen cannot read as one.
    screen.resize(70);
    screen.write(`${ESC}[2J${ESC}[H  ${wrap(URL, 60).split('\n').join('  \n  ')}\nPaste code here if prompted > `);
    expect(screen.url).toBe(URL);
  });

  it('holds a link split across two writes until it is whole', () => {
    const screen = new SignInScreen('sign-in');
    const half = Math.floor(URL.length / 2);
    screen.write(`Use the url below to sign in:\n${URL.slice(0, half)}`);
    expect(screen.url).toBeNull();
    expect(screen.stage).toBe('starting');
    screen.write(`${URL.slice(half)}\nPaste code here if prompted > `);
    expect(screen.url).toBe(URL);
  });

  it('holds an escape sequence split across two writes', () => {
    const screen = new SignInScreen('sign-in');
    screen.write(`${ESC}[38;2;2`);
    screen.write(`15;119;87m${URL}${ESC}`);
    screen.write(`[39m\n`);
    expect(screen.url).toBe(URL);
    // The link is the card's own field: its row is not repeated among the lines.
    expect(screen.lines()).toEqual([]);
  });

  it('takes an OSC 8 hyperlink’s target, whatever its text', () => {
    const screen = new SignInScreen('sign-in');
    screen.write(`${ESC}]8;;${URL}${ESC}\\Sign in with Claude${ESC}]8;;${ESC}\\\n`);
    expect(screen.url).toBe(URL);
    expect(screen.lines()).toEqual(['Sign in with Claude']);
  });

  it('a new link after a clear replaces the old one, a hyperlink’s target included', () => {
    const fresh = URL.replace('state=', 'state=NEW');
    const screen = new SignInScreen('sign-in');
    screen.write(`${ESC}]8;;${URL}${ESC}\\Sign in${ESC}]8;;${ESC}\\\n`);
    expect(screen.url).toBe(URL);
    screen.write(`${ESC}[2J${ESC}[HPress Enter to retry\n${ESC}]8;;${fresh}${ESC}\\Sign in${ESC}]8;;${ESC}\\\n`);
    expect(screen.url).toBe(fresh);
    // Printed as text after a clear, too.
    const again = URL.replace('state=', 'state=AGAIN');
    screen.write(`${ESC}[2J${ESC}[H${again}\n`);
    expect(screen.url).toBe(again);
    // With no clear between them, the latest still wins: a hyperlink's, then a printed one's.
    const later = URL.replace('state=', 'state=LATER');
    const linked = new SignInScreen('sign-in');
    linked.write(`${ESC}]8;;${URL}${ESC}\\Sign in${ESC}]8;;${ESC}\\\n`);
    linked.write(`Retrying\n${ESC}]8;;${later}${ESC}\\Sign in${ESC}]8;;${ESC}\\\n`);
    expect(linked.url).toBe(later);
    const printed = new SignInScreen('sign-in');
    printed.write(`${URL}\nRetrying\n${later}\n`);
    expect(printed.url).toBe(later);
  });

  it('prefers an Anthropic OAuth page over any other link, whichever comes first', () => {
    const screen = new SignInScreen('sign-in');
    screen.write(`Docs: https://docs.example.com/claude-code.\n${URL}\n`);
    expect(screen.url).toBe(URL);
    screen.write(`See also https://status.example.com\n`);
    expect(screen.url).toBe(URL);
    const plain = new SignInScreen('sign-in');
    plain.write('Visit https://example.invalid/login?x=1.\n');
    expect(plain.url).toBe('https://example.invalid/login?x=1');
  });

  it('does not join the prompt onto a link that ends its line', () => {
    expect(findUrl([URL, 'Paste code here if prompted > '], true)?.url).toBe(URL);
    expect(isOAuthUrl('https://console.anthropic.com/oauth/authorize?x')).toBe(true);
    expect(isOAuthUrl('https://claude.ai.evil.example/oauth/authorize')).toBe(false);
  });

  it('reads the answer to the code: signed in, or failed', () => {
    const good = new SignInScreen('sign-in');
    good.write(frame(''));
    good.submitted();
    expect(good.stage).toBe('checking');
    good.write(`\r\n${colour('Login successful. Press Enter to continue…')}\n`);
    expect(good.stage).toBe('signed-in');
    expect(good.wantsEnterAfterSuccess).toBe(true);
    good.exit(0);
    expect(good.wantsEnterAfterSuccess).toBe(false);

    const bad = new SignInScreen('sign-in');
    bad.write(frame(''));
    bad.submitted();
    bad.write('\r\nOAuth error: Invalid code\n');
    expect(bad.stage).toBe('failed');

    const quiet = new SignInScreen('sign-in');
    quiet.write(frame(''));
    quiet.submitted();
    quiet.exit(1);
    expect(quiet.stage).toBe('failed');
  });

  it('counts only what follows the code as its answer', () => {
    const screen = new SignInScreen('sign-in');
    // An error before the code (a failed browser launch) is not the code's answer.
    screen.write('error: could not open a browser\n');
    screen.write(frame(''));
    expect(screen.stage).toBe('waiting-for-code');
    screen.submitted();
    expect(screen.stage).toBe('checking');
  });

  it('an account already signed in is not read as signed in before its code: only an answer after the prompt is', () => {
    const screen = new SignInScreen('sign-in');
    screen.write(`You are currently logged in as a@b.c\n${frame('')}`);
    expect(screen.stage).toBe('waiting-for-code');
    // Finished with no code (a browser on this machine completed it): its own success line, after the prompt.
    screen.write('\r\nLogin successful.\n');
    expect(screen.stage).toBe('signed-in');
    const quiet = new SignInScreen('sign-in');
    quiet.write(frame(''));
    quiet.exit(0);
    expect(quiet.stage).toBe('signed-in');
  });

  it('a menu with no link stays starting (the server says unreadable after a while)', () => {
    const screen = new SignInScreen('sign-in');
    screen.write('Select login method:\n❯ 1. Claude account with subscription\n  2. Anthropic Console account\n');
    expect(screen.stage).toBe('starting');
    expect(screen.url).toBeNull();
  });

  it('masks a code-like line from the first typed character, and lets the screen go once it ended', () => {
    const screen = new SignInScreen('sign-in');
    screen.write('Paste code here if prompted >\n');
    screen.sending();
    screen.write('SECRETcode123#state');
    expect(screen.lines()).toEqual(['Paste code here if prompted >', '••••••••']);
    screen.submitted();
    screen.write('\nLogin successful.\n');
    screen.exit(0);
    expect(screen.stage).toBe('signed-in');
    expect(screen.lines().join('\n')).not.toContain('SECRET');
    // Nothing written after the end changes the answer.
    screen.write('OAuth error: late\n');
    expect(screen.stage).toBe('signed-in');
  });

  it('a program that ends before a code is sent failed', () => {
    const screen = new SignInScreen('sign-in');
    screen.write(frame(''));
    screen.exit(1);
    expect(screen.stage).toBe('failed');
  });

  it('a code echoed on a line of its own shows as dots once sent', () => {
    const screen = new SignInScreen('sign-in');
    screen.write('Paste code here if prompted >\n');
    screen.write('abcDEF123-xyz#state456\n');
    screen.submitted();
    expect(screen.lines()).toEqual(['Paste code here if prompted >', '••••••••']);
  });

  it('a sign-out finishes on its own', () => {
    const screen = new SignInScreen('sign-out');
    expect(screen.stage).toBe('starting');
    screen.write('Successfully logged out from your Anthropic account.\n');
    expect(screen.stage).toBe('signed-out');
    const failed = new SignInScreen('sign-out');
    failed.exit(2);
    expect(failed.stage).toBe('failed');
  });

  it('keeps a bounded screen whatever the program prints', () => {
    const screen = new SignInScreen('sign-in');
    for (let index = 0; index < 2_000; index += 1) screen.write(`line ${String(index)}\n`);
    screen.write(`${URL}\n`);
    expect(screen.url).toBe(URL);
    expect(screen.lines()).toHaveLength(6);
  });

  it('a malformed escape does not hold the rest back', () => {
    const screen = new SignInScreen('sign-in');
    screen.write(`${ESC}[3\n${URL}\n`);
    expect(screen.url).toBe(URL);
  });
});
