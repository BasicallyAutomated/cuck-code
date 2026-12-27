/** The session's fixed lines as the design draws them: the header, the status bar, the prompt bar, the window title. */
import { describe, expect, it } from 'vitest';
import type { PermissionRequest } from '../../tool-host/src/protocol/permissions.ts';
import { brand } from '../../../brand/brand.config.ts';
import type { BrandTerminal } from '../../../brand/types.ts';
import { APP_NAME } from '../src/brand.ts';
import { createPainter, stripAnsi } from '../src/terminal/colors.ts';
import { visibleWidth } from '../src/terminal/layout.ts';
import {
  compactCount,
  editorLines,
  headerLine,
  inputBar,
  modelName,
  statusBar,
  statusFacts,
} from '../src/tui/chrome.ts';
import { EMPTY_EDITOR } from '../src/tui/editor.ts';
import { permissionLines } from '../src/tui/PermissionPrompt.tsx';
import { homeRelative, remoteName, serverLabel, shortVersion, titleEscape, windowTitle } from '../src/tui/title.ts';

/** The brand's terminal tones, typed wide (a brand file may leave them out). */
const TERMINAL = brand.terminal as BrandTerminal | undefined;

const plain = createPainter({ level: 0 });
const truecolor = createPainter({ level: 3 });

describe('the header and the status bar', () => {
  it('names the version, project, server and model after the brand mark', () => {
    const facts = { version: '0.1', project: 'acme/api', server: 'sandbox', model: 'Sonnet 5.5' };
    expect(headerLine(facts, plain)).toBe(
      `<●> ${APP_NAME.toUpperCase()}   0.1 · project acme/api · server sandbox · Sonnet 5.5`,
    );
    // The tag eye: its corners dim in the default ink, only its iris in the accent; the name bold, never coloured.
    const accent = TERMINAL?.dark.accent ?? '';
    const rgb = [1, 3, 5].map((at) => Number.parseInt(accent.slice(at, at + 2), 16)).join(';');
    const eye = `\u001B[2m<\u001B[22m\u001B[38;2;${rgb}m●\u001B[39m\u001B[2m>\u001B[22m`;
    expect(headerLine(facts, truecolor)).toContain(`${eye} \u001B[1m${APP_NAME.toUpperCase()}\u001B[22m   `);
    // A terminal without the glyphs: the same eye in ASCII.
    expect(headerLine(facts, createPainter({ level: 0, unicode: false }))).toMatch(/^<o> /);
    expect(shortVersion('0.1.0')).toBe('0.1');
    expect(shortVersion('0.1.3')).toBe('0.1.3');
    expect(serverLabel('mock')).toBe('mock');
    expect(serverLabel('https://sandbox.example:8443/api')).toBe('sandbox.example:8443');
  });

  it('shows the model by its name, the server default when none was asked for', () => {
    const models = {
      defaultModelId: 'm1',
      models: [
        { id: 'm1', name: 'Sonnet 5.5', description: '', tags: [], available: true },
        { id: 'm2', name: 'Swift', description: '', tags: [], available: true },
      ],
    };
    expect(modelName(models, null)).toBe('Sonnet 5.5');
    expect(modelName(models, 'm2')).toBe('Swift');
    expect(modelName(models, 'gone')).toBe('gone');
    expect(modelName(null, null)).toBe('auto');
    // A real engine: the picked model, else the one that answered, else auto — never the chat picker's default.
    expect(modelName(models, null, { answered: null })).toBe('auto');
    expect(modelName(models, null, { answered: 'anthropic/claude-haiku-5-5' })).toBe('anthropic/claude-haiku-5-5');
  });

  it('puts the labelled model, mode, project, tokens and cost left and the keys right, on one full-width row', () => {
    const left = statusFacts(
      {
        model: 'Sonnet 5.5',
        mode: 'ask',
        project: 'acme/api',
        usage: { inputTokens: 16_000, outputTokens: 2_200, costMicros: 40_000 },
      },
      plain,
    );
    expect(left).toBe('MODEL Sonnet 5.5   MODE Ask first   PROJECT acme/api   TOKENS 18.2k   COST $0.04');
    expect(compactCount(950)).toBe('950');
    expect(compactCount(18_200)).toBe('18.2k');
    expect(compactCount(412_000)).toBe('412k');
    expect(compactCount(1_250_000)).toBe('1.3M');
    const row = statusBar(left, 'Ctrl+Y copy · Ctrl+C stop · ↑ history', truecolor, 130);
    expect(visibleWidth(row)).toBe(130);
    expect(stripAnsi(row)).toMatch(/^ MODEL Sonnet 5\.5 .* Ctrl\+Y copy · Ctrl\+C stop · ↑ history $/);
    // Labels muted; Ask first in the default ink, other modes in the warning colour, bypass in the danger colour;
    // on a narrow terminal the keys give way.
    const warning = TERMINAL?.dark.warning ?? '';
    const warn = `38;2;${[1, 3, 5].map((at) => Number.parseInt(warning.slice(at, at + 2), 16)).join(';')}m`;
    expect(statusFacts({ model: 'x', mode: 'ask', project: 'p', usage: null }, truecolor)).toContain('\u001B[38;2;');
    expect(statusFacts({ model: 'x', mode: 'ask', project: 'p', usage: null }, truecolor)).not.toContain(warn);
    expect(statusFacts({ model: 'x', mode: 'auto', project: 'p', usage: null }, truecolor)).toContain(warn);
    expect(stripAnsi(statusBar(left, 'Ctrl+Y copy', plain, 40))).not.toContain('Ctrl+Y');
  });

  it('draws the prompt as a filled bar with the short placeholder, or plain lines without tints', () => {
    expect(editorLines(EMPTY_EDITOR, plain)).toEqual(['›  Ask, or /help']);
    expect(editorLines(null, plain)).toEqual(['› Answer the question above']);
    expect(inputBar(EMPTY_EDITOR, plain, 40)).toBe('›  Ask, or /help');
    const bar = inputBar(EMPTY_EDITOR, truecolor, 40).split('\n');
    expect(bar).toHaveLength(3);
    expect(stripAnsi(bar[0] ?? '')).toBe('▄'.repeat(40));
    expect(bar[1]).toContain('\u001B[48;2;');
  });
});

describe('the permission question', () => {
  it('names the action, the exact line, the single-key answers and the mode', () => {
    const request: PermissionRequest = {
      requestId: 'r',
      callId: 'c',
      tool: 'cmd.run',
      category: 'execute',
      target: 'pnpm vitest run packages/parse',
      cwd: '.',
      sessionRule: 'pnpm vitest:*',
      options: ['allow_once', 'allow_session', 'deny'],
    };
    expect(permissionLines(request, 'ask', plain, 100)).toEqual([
      'ALLOW COMMAND   pnpm vitest run packages/parse',
      '[y] once  [a] for this session (pnpm vitest:*)  [n] no  (Ask first mode)',
    ]);
    // A target too long for the label's line goes under it.
    expect(permissionLines(request, 'ask', plain, 40).slice(0, 2)).toEqual([
      'ALLOW COMMAND',
      'pnpm vitest run packages/parse',
    ]);
    expect(permissionLines({ ...request, options: ['allow_once', 'deny'] }, 'ask', plain, 100).at(-1)).toBe(
      '[y] once  [n] no  (Ask first mode)',
    );
  });
});

describe('the window title', () => {
  it('is the command, the ~-relative folder, and the host over SSH', () => {
    expect(windowTitle('/home/me/projects/acme/api', {}, '/home/me', 'build-box.lan')).toBe(
      'cuck — ~/projects/acme/api',
    );
    expect(windowTitle('/home/me/projects/acme/api', { SSH_CONNECTION: '1 2 3 4' }, '/home/me', 'build-box.lan')).toBe(
      'cuck — ~/projects/acme/api — ssh build-box',
    );
    expect(homeRelative('/srv/x', '/home/me')).toBe('/srv/x');
    expect(titleEscape('a\u0007b')).toBe('\u001B]2;ab\u0007');
  });

  it('names a project after its git remote, never after a local path remote', () => {
    expect(remoteName('git@github.com:acme/api.git\n')).toBe('acme/api');
    expect(remoteName('https://git.example/team/acme/api')).toBe('acme/api');
    expect(remoteName('/home/me/mirror/api')).toBeNull();
  });
});
