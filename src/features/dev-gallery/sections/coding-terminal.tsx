/**
 * The "Coding terminal" gallery section: Terminal (a sample shell that echoes each typed line, its output showing the
 * brand's ANSI palette and a link; a read-only build log) and OutputLog (short, long while streaming, empty).
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useMemo, useRef } from 'react';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import { OutputLog, Stack, Terminal, type TerminalHandle } from '@cuckcode/ui';

/** Terminal control sequences (formatting, not text): SGR colours and the reset. */
const ESC = '\u001b[';
const RESET = `${ESC}0m`;
const color = (code: number, text: string): string => `${ESC}${String(code)}m${text}${RESET}`;
const NEWLINE = '\r\n';
const SWATCH = '██';
const ANSI_CODES = [0, 1, 2, 3, 4, 5, 6, 7] as const;

/** The sample shell's greeting: the palette (normal and bright), a link, then the prompt. */
function greeting(): string {
  const prompt = color(36, t('gallery.codingTerminal.terminal.prompt'));
  const row = (base: number, name: string): string =>
    `${ANSI_CODES.map((code) => color(base + code, SWATCH)).join(' ')}  ${name}`;
  return [
    t('gallery.codingTerminal.terminal.welcome'),
    t('gallery.codingTerminal.terminal.palette'),
    row(30, t('gallery.codingTerminal.terminal.normal')),
    row(90, t('gallery.codingTerminal.terminal.bright')),
    t('gallery.codingTerminal.terminal.link'),
    prompt,
  ].join(NEWLINE);
}

/** A terminal wired to a tiny line-echoing "shell" (what a PTY would do, minus the program). */
function EchoTerminal() {
  const ref = useRef<TerminalHandle>(null);
  const line = useRef('');
  const initialOutput = useMemo(() => greeting(), []);
  const onInput = (data: string): void => {
    const terminal = ref.current;
    if (terminal === null) return;
    for (const char of data) {
      if (char === '\r') {
        const typed = line.current;
        line.current = '';
        terminal.write(NEWLINE);
        if (typed !== '') terminal.write(t('gallery.codingTerminal.terminal.echo', { line: typed }) + NEWLINE);
        terminal.write(color(36, t('gallery.codingTerminal.terminal.prompt')));
      } else if (char === '\u007f') {
        if (line.current !== '') {
          line.current = line.current.slice(0, -1);
          terminal.write('\b \b');
        }
      } else if (char >= ' ') {
        line.current += char;
        terminal.write(char);
      }
    }
  };
  return (
    <Terminal
      ref={ref}
      label={t('gallery.codingTerminal.terminal.label')}
      initialOutput={initialOutput}
      onInput={onInput}
      height="rows"
      rows={9}
    />
  );
}

function buildLog(): string {
  return [
    t('gallery.codingTerminal.terminal.buildStart'),
    t('gallery.codingTerminal.terminal.buildCompile'),
    color(33, t('gallery.codingTerminal.terminal.buildWarning')),
    color(32, t('gallery.codingTerminal.terminal.buildDone')),
  ].join(NEWLINE);
}

function testOutput(): string {
  return [
    t('gallery.codingTerminal.outputLog.run'),
    color(32, t('gallery.codingTerminal.outputLog.passFormat')),
    color(31, t('gallery.codingTerminal.outputLog.failMath')),
    t('gallery.codingTerminal.outputLog.expected'),
    color(1, t('gallery.codingTerminal.outputLog.summary')),
  ].join('\n');
}

/** Forty build steps: enough that the log folds to its tail. */
function longLog(): string {
  const total = 40;
  return Array.from({ length: total }, (_, index) =>
    t('gallery.codingTerminal.outputLog.step', { step: String(index + 1), total: String(total) }),
  ).join('\n');
}

export function CodingTerminalSection() {
  const build = useMemo(() => buildLog(), []);
  const tests = useMemo(() => testOutput(), []);
  const long = useMemo(() => longLog(), []);
  return (
    <GallerySection name="coding-terminal" title={t('gallery.codingTerminal.title')}>
      <Stack gap="6">
        <Specimen caption={t('gallery.codingTerminal.terminal.caption')}>
          <EchoTerminal />
        </Specimen>
        <Specimen caption={t('gallery.codingTerminal.terminal.readOnlyCaption')}>
          <Terminal
            label={t('gallery.codingTerminal.terminal.readOnlyLabel')}
            initialOutput={build}
            height="rows"
            rows={4}
          />
        </Specimen>
        <Specimen caption={t('gallery.codingTerminal.outputLog.caption')}>
          <OutputLog label={t('gallery.codingTerminal.outputLog.label')} text={tests} />
        </Specimen>
        <Specimen caption={t('gallery.codingTerminal.outputLog.longCaption')}>
          <OutputLog label={t('gallery.codingTerminal.outputLog.longLabel')} text={long} streaming collapsedLines={6} />
        </Specimen>
        <Specimen caption={t('gallery.codingTerminal.outputLog.emptyCaption')}>
          <OutputLog label={t('gallery.codingTerminal.outputLog.emptyLabel')} text="" streaming />
        </Specimen>
        {/* @gen:specimens:coding-terminal */}
      </Stack>
    </GallerySection>
  );
}
