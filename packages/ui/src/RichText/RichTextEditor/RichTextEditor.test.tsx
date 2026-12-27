/**
 * RichTextEditor in jsdom: loading through the format, writing back on every change, outside values, the source
 * view and its fallback, read-only, the composer variant, the HTML format and the paste sanitiser. Keyboard focus
 * moves, the "/" and "@" lists and the link editor need a real engine: RichTextEditor.browser.test.tsx.
 */
import type { Editor } from '@tiptap/core';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { markdownToEditorDoc } from '../../../../../src/workers/markdown/editor-doc.ts';
import { createPipeline } from '../../../../../src/workers/markdown/pipeline.ts';
import type { RichTextEditorProps, RichTextFormat, RichTextSourceEditorProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { TextArea } from '../../TextArea/TextArea.tsx';
import { createHtmlFormat, createMarkdownFormat } from '../format/formats.ts';
import { RichTextEditor } from './RichTextEditor.tsx';

afterEach(cleanup);

// jsdom has no ClipboardEvent; ProseMirror's `pasteHTML` builds one (with no clipboard data of its own).
vi.stubGlobal(
  'ClipboardEvent',
  class extends Event {
    readonly clipboardData = null;
  },
);

const pipeline = createPipeline({ footnoteLabel: 'Footnotes', footnoteBackLabel: 'Back {n}' });
const markdown: RichTextFormat = createMarkdownFormat((source) =>
  Promise.resolve(markdownToEditorDoc(pipeline, source)),
);
const label = t('gallery.richText.label');

const sourceEditor = (props: RichTextSourceEditorProps) => (
  <TextArea label={props.label} hideLabel value={props.value} onChange={props.onChange} mono />
);

function Host({
  initial,
  onValue,
  onEditorReady,
  ...props
}: Partial<RichTextEditorProps> & {
  readonly initial: string;
  readonly onValue?: (value: string) => void;
  readonly onEditorReady?: (editor: Editor | null) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <RichTextEditor
      label={label}
      value={value}
      onChange={(next) => {
        setValue(next);
        onValue?.(next);
      }}
      format={markdown}
      {...(onEditorReady === undefined ? {} : { onEditor: onEditorReady })}
      {...props}
    />
  );
}

const textbox = () => screen.findByRole('textbox', { name: label });

describe('RichTextEditor', () => {
  it('is a labelled multi-line textbox showing the value as rich text', async () => {
    render(<Host initial={'# Title\n\nSome **bold** text.'} />);
    const box = await textbox();
    expect(box).toHaveAttribute('aria-multiline', 'true');
    expect(box).toHaveAttribute('aria-readonly', 'false');
    expect(box).toHaveAttribute('aria-keyshortcuts', expect.stringContaining('+B'));
    // `#` is drawn two levels down: the page owns h1.
    expect(box.querySelector('h3[data-level="1"]')).toHaveTextContent('Title');
    expect(box.querySelector('strong')).toHaveTextContent('bold');
    expect(screen.getByRole('group', { name: label })).toHaveAttribute('data-ui', 'rich-text-editor');
  });

  it('never writes back a document it only loaded (no autosave of an untouched page)', async () => {
    const onValue = vi.fn();
    render(<Host initial={'| a | b |\n| --- | --- |\n| 1 | 2 |'} onValue={onValue} readOnly={false} />);
    const box = await textbox();
    await waitFor(() => {
      expect(box.querySelector('table')).not.toBeNull();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(onValue).not.toHaveBeenCalled();
  });

  it('writes markdown back on every change, synchronously', async () => {
    const onValue = vi.fn();
    let editor: Editor | null = null;
    render(<Host initial="Hello" onValue={onValue} onEditorReady={(instance) => (editor = instance)} />);
    await textbox();
    await waitFor(() => {
      expect(editor).not.toBeNull();
    });
    act(() => {
      editor?.chain().selectAll().toggleBold().run();
    });
    expect(onValue).toHaveBeenLastCalledWith('**Hello**');
    act(() => {
      editor?.chain().setTextSelection(editor.state.doc.content.size).insertContent(' world').run();
    });
    expect(onValue).toHaveBeenLastCalledWith('**Hello world**');
  });

  it('runs a toolbar item on the selection', async () => {
    const onValue = vi.fn();
    let editor: Editor | null = null;
    render(<Host initial="word" onValue={onValue} onEditorReady={(instance) => (editor = instance)} />);
    await textbox();
    await waitFor(() => {
      expect(editor).not.toBeNull();
    });
    act(() => {
      editor?.commands.selectAll();
    });
    await userEvent.click(screen.getByRole('button', { name: t('ui.richText.item.italic') }));
    expect(onValue).toHaveBeenLastCalledWith('_word_');
    expect(screen.getByRole('button', { name: t('ui.richText.item.italic') })).toHaveAttribute('aria-pressed', 'true');
  });

  it('takes a new value from outside (a reload), but never re-reads its own writes', async () => {
    const parse = vi.fn((source: string) => Promise.resolve(markdownToEditorDoc(pipeline, source)));
    const format = createMarkdownFormat(parse);
    let editor: Editor | null = null;
    function Reloading() {
      const [value, setValue] = useState('first');
      return (
        <>
          <RichTextEditor
            label={label}
            value={value}
            onChange={setValue}
            format={format}
            onEditor={(instance) => (editor = instance)}
          />
          <Button
            onClick={() => {
              setValue('second **version**');
            }}
          >
            {t('gallery.richText.open')}
          </Button>
        </>
      );
    }
    render(<Reloading />);
    await waitFor(() => {
      expect(editor).not.toBeNull();
    });
    act(() => {
      editor?.commands.insertContent('typed ');
    });
    expect(parse).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: t('gallery.richText.open') }));
    await waitFor(async () => {
      expect((await textbox()).querySelector('strong')).toHaveTextContent('version');
    });
    expect(parse).toHaveBeenCalledTimes(2);
  });

  it('switches to the source view and back (the text is read again)', async () => {
    const onValue = vi.fn();
    render(<Host initial="Some _text_" onValue={onValue} sourceEditor={sourceEditor} />);
    await textbox();
    await userEvent.click(screen.getByRole('button', { name: t('ui.richText.format.markdown') }));
    const source = screen.getByRole('textbox', { name: label });
    expect(source).toHaveValue('Some _text_');
    await userEvent.type(source, ' more');
    expect(onValue).toHaveBeenLastCalledWith('Some _text_ more');
    await userEvent.click(screen.getByRole('button', { name: t('ui.richText.view.rich') }));
    await waitFor(async () => {
      expect(await textbox()).toHaveTextContent('Some text more');
    });
  });

  it('opens the source view with a notice when the value cannot be read', async () => {
    const failing = createMarkdownFormat(() => Promise.reject(new Error('worker gone')));
    render(<Host initial="**kept**" format={failing} sourceEditor={sourceEditor} />);
    expect(await screen.findByText(t('ui.richText.parseFailed'))).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: label })).toHaveValue('**kept**');
  });

  it('is read-only when asked: no toolbar, aria-readonly, nothing written', async () => {
    render(<Host initial="Fixed" readOnly />);
    const box = await textbox();
    expect(box).toHaveAttribute('aria-readonly', 'true');
    expect(box).toHaveAttribute('contenteditable', 'false');
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  it('composer variant: Enter submits, no status line', async () => {
    const onSubmit = vi.fn();
    render(<Host initial="Send me" variant="composer" toolbar={false} onSubmit={onSubmit} />);
    const box = await textbox();
    fireEvent.keyDown(box, { key: 'Enter', code: 'Enter' });
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-ui="editor-status-bar"]')).toBeNull();
  });

  it('HTML format: parsed by the schema (unsafe parts dropped), written back sanitized', async () => {
    const onValue = vi.fn();
    let editor: Editor | null = null;
    render(
      <Host
        initial={'<p>Hi <a href="javascript:alert(1)">there</a> <img src="x" onerror="alert(1)"></p>'}
        format={createHtmlFormat()}
        onValue={onValue}
        onEditorReady={(instance) => (editor = instance)}
      />,
    );
    const box = await textbox();
    expect(box.querySelector('a')).toBeNull();
    await waitFor(() => {
      expect(editor).not.toBeNull();
    });
    act(() => {
      editor?.commands.insertContent('!');
    });
    expect(onValue).toHaveBeenLastCalledWith(expect.not.stringContaining('javascript'));
    expect(onValue).toHaveBeenLastCalledWith(expect.not.stringContaining('onerror'));
  });

  it('cleans a Word paste into clean markdown', async () => {
    const onValue = vi.fn();
    let editor: Editor | null = null;
    render(<Host initial="" onValue={onValue} onEditorReady={(instance) => (editor = instance)} />);
    await waitFor(() => {
      expect(editor).not.toBeNull();
    });
    const word =
      '<html><head><style>p{margin:0}</style></head><body><!--StartFragment--><p class=MsoNormal><b>Plan</b><o:p></o:p></p>' +
      "<p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>·<span>&nbsp;&nbsp;</span></span><![endif]>One<o:p></o:p></p>" +
      "<p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>·<span>&nbsp;&nbsp;</span></span><![endif]>Two<o:p></o:p></p>" +
      '<p class=MsoNormal><o:p>&nbsp;</o:p></p><!--EndFragment--></body></html>';
    act(() => {
      editor?.view.pasteHTML(word);
    });
    expect(onValue).toHaveBeenLastCalledWith('**Plan**\n\n- One\n- Two');
  });
});
