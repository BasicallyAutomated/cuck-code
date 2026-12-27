/**
 * CodeEditor's shell (jsdom): the engine is mocked, so these check what the shell owns — the fallback while the
 * engine loads, and how props reach the engine's controller (created once, options reconfigured, the document and
 * diagnostics synced, the handle forwarded, callbacks read through a ref). The real engine runs in
 * CodeEditor.browser.test.tsx.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { CodeEditorHandle } from '../../types.ts';
import type { CodeEditorCallbacks, CodeEditorConfig, CodeEditorController } from './runtime.ts';

const engine = vi.hoisted(() => {
  const controller = {
    configure: vi.fn(),
    setValue: vi.fn(),
    setDiagnostics: vi.fn(),
    focus: vi.fn(),
    revealLine: vi.fn(),
    openSearch: vi.fn(),
    destroy: vi.fn(),
  };
  const created: {
    parent: HTMLElement;
    initial: { value: string; config: CodeEditorConfig };
    callbacks: { current: CodeEditorCallbacks };
  }[] = [];
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    controller,
    created,
    gate,
    release: () => {
      release();
    },
  };
});

vi.mock('./runtime.ts', async () => {
  await engine.gate;
  return {
    createCodeEditor: (
      parent: HTMLElement,
      initial: { value: string; config: CodeEditorConfig },
      callbacks: { current: CodeEditorCallbacks },
    ): Omit<CodeEditorController, 'view'> => {
      engine.created.push({ parent, initial, callbacks });
      return engine.controller;
    },
  };
});

const { CodeEditor } = await import('./CodeEditor.tsx');

const LABEL = t('gallery.codingEditor.codeEditor.label');
const CODE = 'const answer = 42;\nexport default answer;';

afterEach(cleanup);
beforeEach(() => {
  for (const fn of Object.values(engine.controller)) fn.mockClear();
});

async function loaded(): Promise<void> {
  engine.release();
  await act(async () => {
    await engine.gate;
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe('CodeEditor', () => {
  it('shows the text and says it is loading until the engine is there', () => {
    const { container } = render(<CodeEditor label={LABEL} value={CODE} />);
    const editor = container.querySelector('[data-ui="code-editor"]');
    expect(editor).toHaveAttribute('aria-busy', 'true');
    expect(editor).toHaveAttribute('data-lazy-pending');
    expect(screen.getByText(t('ui.code.editor.loading'))).toBeInTheDocument();
    expect(container.querySelector('pre')).toHaveTextContent('const answer = 42;');
  });

  it('creates the engine once with the props, then syncs the document, the options and the diagnostics', async () => {
    const ref = createRef<CodeEditorHandle>();
    const onChange = vi.fn();
    const { rerender, container } = render(
      <CodeEditor ref={ref} label={LABEL} value={CODE} onChange={onChange} language="typescript" documentKey="a.ts" />,
    );
    await loaded();
    expect(engine.created).toHaveLength(1);
    const [first] = engine.created;
    expect(first?.initial.value).toBe(CODE);
    expect(first?.initial.config).toMatchObject({ label: LABEL, language: 'typescript', readOnly: false, fill: true });
    expect(container.querySelector('[data-ui="code-editor"]')).not.toHaveAttribute('aria-busy');
    expect(container.querySelector('[data-lazy-pending]')).toBeNull();
    expect(engine.controller.setValue).toHaveBeenLastCalledWith(CODE, 'a.ts');

    // Callbacks are read through the ref: the latest handler answers, no engine is rebuilt.
    const next = vi.fn();
    rerender(
      <CodeEditor ref={ref} label={LABEL} value={CODE} onChange={next} language="typescript" documentKey="a.ts" />,
    );
    first?.callbacks.current.onChange?.('x');
    expect(next).toHaveBeenCalledWith('x');
    expect(onChange).not.toHaveBeenCalled();

    rerender(
      <CodeEditor
        ref={ref}
        label={LABEL}
        value="changed"
        onChange={next}
        language="python"
        readOnly
        documentKey="b.py"
        diagnostics={[]}
      />,
    );
    expect(engine.created).toHaveLength(1);
    expect(engine.controller.configure).toHaveBeenLastCalledWith(
      expect.objectContaining({ language: 'python', readOnly: true }),
    );
    expect(engine.controller.setValue).toHaveBeenLastCalledWith('changed', 'b.py');
    expect(engine.controller.setDiagnostics).toHaveBeenLastCalledWith([]);

    ref.current?.revealLine(3, 2);
    ref.current?.openSearch();
    ref.current?.focus();
    expect(engine.controller.revealLine).toHaveBeenCalledWith(3, 2);
    expect(engine.controller.openSearch).toHaveBeenCalled();
    expect(engine.controller.focus).toHaveBeenCalled();
  });

  it('asks the engine for completion, hover, go to definition and save only when they are handled', async () => {
    render(<CodeEditor label={LABEL} value={CODE} onSave={() => undefined} height="auto" maxLines={5} />);
    await loaded();
    const config = engine.created.at(-1)?.initial.config;
    expect(config).toMatchObject({ completion: false, hover: false, definition: false, save: true, fill: false });
  });

  it('destroys the engine when it unmounts', async () => {
    const { unmount } = render(<CodeEditor label={LABEL} value={CODE} />);
    await loaded();
    unmount();
    expect(engine.controller.destroy).toHaveBeenCalled();
  });
});
