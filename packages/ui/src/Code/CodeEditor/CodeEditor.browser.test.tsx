/**
 * CodeEditor with the real CodeMirror in a real engine:
 *  - it styles itself without a <style> element (tools/vite-plugin-csp-styles applies to Vitest's optimized
 *    style-mod as it does to the build): the app's CSP would block one;
 *  - syntax colour is the brand's: each token carries a `syn-*` class whose colour is the syntax token, exactly as
 *    a CodeBlock's;
 *  - diagnostics are drawn, read-only refuses typing, Mod+F opens the search panel, Tab indents and Escape then Tab
 *    leaves (CodeMirror's accessibility guidance), `tabIndents={false}` lets Tab leave at once;
 *  - edits come back through onChange, an outside value is applied without an echo, and an owner that renders
 *    later than the user types never takes typed characters back;
 *  - a 20,000-line document mounts with only a window of its lines in the DOM.
 */
import 'virtual:brand-tokens.css';
import '../../styles/index.css';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../../src/copy/index.ts';
import { Button } from '../../Button/Button.tsx';
import type { CodeEditorProps } from '../../types.ts';
import { CodeEditor } from './CodeEditor.tsx';

afterEach(async () => {
  await cleanup();
});

const LABEL = t('gallery.codingEditor.codeEditor.label');
/** Catalog words for the helper buttons around the editor (any would do). */
const REPLACE = t('ui.code.editor.phrases.replace');
const AFTER = t('ui.code.editor.retry');
const SAMPLE = "// A comment.\nexport const greet = (name: string): string => 'Hello, ' + name;\n";

/** Resolves with the editor's content element once CodeMirror has mounted (and the language has highlighted). */
async function mounted(container: HTMLElement, selector = '.cm-content'): Promise<HTMLElement> {
  await expect.poll(() => container.querySelector(selector), { timeout: 15_000 }).not.toBeNull();
  const content = container.querySelector<HTMLElement>(selector);
  if (content === null) throw new Error(`${selector} missing`);
  return content;
}

function tokenColor(name: string): string {
  const probe = document.createElement('span');
  probe.style.color = `var(${name})`;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

function Box(props: CodeEditorProps & { readonly box?: string }) {
  return (
    <div style={{ blockSize: props.box ?? '16rem' }}>
      <CodeEditor {...props} />
    </div>
  );
}

describe('CodeEditor (CodeMirror 6)', () => {
  it('styles itself on constructed sheets and highlights through the brand’s syntax classes', async () => {
    const before = document.querySelectorAll('style').length;
    const { container } = await render(<Box label={LABEL} value={SAMPLE} language="typescript" />);
    const content = await mounted(container);
    await expect.poll(() => content.querySelector('.syn-keyword'), { timeout: 15_000 }).not.toBeNull();
    expect(document.querySelectorAll('style').length).toBe(before);
    expect(document.adoptedStyleSheets.length).toBeGreaterThan(0);
    // CodeMirror's own base theme applied (unstyled, the editor would be a block box).
    expect(getComputedStyle(container.querySelector('.cm-editor') as HTMLElement).display).toBe('flex');
    const keyword = content.querySelector<HTMLElement>('.syn-keyword');
    expect(keyword?.textContent).toBe('export');
    expect(getComputedStyle(keyword as HTMLElement).color).toBe(tokenColor('--cc-color-syntax-keyword'));
    const comment = content.querySelector<HTMLElement>('.syn-comment');
    expect(getComputedStyle(comment as HTMLElement).color).toBe(tokenColor('--cc-color-syntax-comment'));
    expect(content.querySelector('.syn-string')).not.toBeNull();
    // Named for assistive technology.
    expect(content).toHaveAttribute('aria-label', LABEL);
  });

  it('draws diagnostics in the gutter and under the text', async () => {
    const { container } = await render(
      <Box
        label={LABEL}
        value={SAMPLE}
        diagnostics={[
          {
            range: { start: { line: 1, character: 13 }, end: { line: 1, character: 18 } },
            severity: 'error',
            message: 'Cannot find name.',
            source: 'typescript',
            code: '2304',
          },
        ]}
      />,
    );
    await mounted(container);
    await expect.poll(() => container.querySelector('.cm-lintRange-error')?.textContent).toBe('greet');
    expect(container.querySelector('.cm-lint-marker-error')).not.toBeNull();
  });

  it('sends edits through onChange, and applies an outside value without echoing it', async () => {
    const onChange = vi.fn();
    function Controlled() {
      const [value, setValue] = useState('one');
      return (
        <>
          <Box
            label={LABEL}
            value={value}
            onChange={(next) => {
              onChange(next);
              setValue(next);
            }}
          />
          <Button
            onClick={() => {
              setValue('outside');
            }}
          >
            {REPLACE}
          </Button>
        </>
      );
    }
    const screen = await render(<Controlled />);
    const content = await mounted(screen.container);
    await userEvent.click(content);
    await userEvent.keyboard('{End}!');
    // CodeMirror reads some engines' typing back from the DOM a moment later (Firefox's input lands as a DOM
    // change it observes), so the edit reaches onChange after the key, not during it.
    await expect.poll((): unknown => onChange.mock.lastCall?.[0]).toBe('one!');
    onChange.mockClear();
    await screen.getByRole('button', { name: REPLACE }).click();
    await expect.poll(() => content.textContent).toBe('outside');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('never takes typed characters back when its owner renders later than the user types', async () => {
    // A controlled owner whose renders lag the keys (a phone, a loaded engine): each onChange value comes back as
    // `value` after more has been typed. Applying that older value would delete what was typed since.
    const onChange = vi.fn();
    function Slow() {
      const [value, setValue] = useState('one');
      return (
        <Box
          label={LABEL}
          value={value}
          onChange={(next) => {
            onChange(next);
            setTimeout(() => {
              setValue(next);
            }, 45);
          }}
        />
      );
    }
    const screen = await render(<Slow />);
    const content = await mounted(screen.container);
    await userEvent.click(content);
    await userEvent.keyboard('{End}');
    // Keys 15 ms apart, renders 45 ms behind: older values land between later keys.
    for (const key of ' typed quickly') {
      await userEvent.keyboard(key);
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    await expect.poll((): unknown => onChange.mock.lastCall?.[0]).toBe('one typed quickly');
    // Every owner render has landed, and none of them moved the text back.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(content.textContent).toBe('one typed quickly');
  });

  it('refuses typing when read-only, and says so', async () => {
    const onChange = vi.fn();
    const { container } = await render(<Box label={LABEL} value="fixed" readOnly onChange={onChange} />);
    const content = await mounted(container);
    expect(content).toHaveAttribute('aria-readonly', 'true');
    await userEvent.click(content);
    await userEvent.keyboard('x');
    expect(content.textContent).toBe('fixed');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('opens its search panel with Mod+F', async () => {
    const { container } = await render(<Box label={LABEL} value={SAMPLE} />);
    const content = await mounted(container);
    await userEvent.click(content);
    await userEvent.keyboard('{Control>}f{/Control}');
    await expect.poll(() => container.querySelector('.cm-search')).not.toBeNull();
    expect(container.querySelector('.cm-search input')).toHaveAttribute(
      'placeholder',
      t('ui.code.editor.phrases.find'),
    );
  });

  it('indents with Tab, and leaves with Escape then Tab', async () => {
    const screen = await render(
      <>
        <Box label={LABEL} value="x" />
        <Button>{AFTER}</Button>
      </>,
    );
    const content = await mounted(screen.container);
    await userEvent.click(content);
    await userEvent.keyboard('{Home}{Tab}');
    await expect.poll(() => content.textContent.startsWith('x')).toBe(false);
    expect(document.activeElement).toBe(content);
    await userEvent.keyboard('{Escape}{Tab}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: AFTER }).element());
  });

  it('lets Tab move focus at once with tabIndents off', async () => {
    const screen = await render(
      <>
        <Box label={LABEL} value="x" tabIndents={false} />
        <Button>{AFTER}</Button>
      </>,
    );
    const content = await mounted(screen.container);
    await userEvent.click(content);
    await userEvent.keyboard('{Tab}');
    // The engine moves focus itself (CodeMirror leaves Tab alone): Firefox can land it after the key's round trip.
    await expect.poll(() => document.activeElement).toBe(screen.getByRole('button', { name: AFTER }).element());
    expect(content.textContent).toBe('x');
  });

  it('keeps only a window of a 20,000-line document in the DOM', async () => {
    const big = Array.from({ length: 20_000 }, (_, i) => `const line${String(i)} = ${String(i)};`).join('\n');
    const started = performance.now();
    const { container } = await render(<Box label={LABEL} value={big} language="typescript" />);
    const content = await mounted(container);
    await expect.poll(() => content.querySelectorAll('.cm-line').length).toBeGreaterThan(0);
    expect(content.querySelectorAll('.cm-line').length).toBeLessThan(500);
    // Mounting stays quick: CodeMirror parses and draws only what is on screen.
    expect(performance.now() - started).toBeLessThan(10_000);
  });
});
