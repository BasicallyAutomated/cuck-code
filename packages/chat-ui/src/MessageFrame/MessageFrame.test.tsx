import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { IconButton } from '@cuckcode/ui/internal/IconButton/IconButton.tsx';
import hidden from '@cuckcode/ui/internal/primitives/visually-hidden.module.css';
import { formatMessageTime } from '@cuckcode/ui/internal/Chat/format.ts';
import { MessageFrame } from './MessageFrame.tsx';

afterEach(cleanup);

const you = t('gallery.chatKit.people.you');
const assistant = t('gallery.chatKit.people.assistant');
const robin = t('gallery.chatKit.people.robin');
const TIME = '2026-03-14T09:30:00.000Z';
const HIDDEN = hidden['visually-hidden'] ?? 'visually-hidden';

describe('MessageFrame', () => {
  it('names the message by its author heading and describes it by its time (ids for the enclosing article)', () => {
    render(
      <article aria-labelledby="a" aria-describedby="t">
        <MessageFrame variant="user" author={you} authorId="a" time={TIME} timeId="t">
          {t('gallery.chatKit.messages.question')}
        </MessageFrame>
      </article>,
    );
    const article = screen.getByRole('article', { name: you });
    expect(article).toHaveAccessibleDescription(formatMessageTime(TIME));
    expect(screen.getByRole('heading', { level: 2, name: you })).toHaveClass(HIDDEN);
    expect(article.querySelector('time')).toHaveAttribute('dateTime', TIME);
    expect(article.querySelector('[data-message-content]')).toHaveTextContent(t('gallery.chatKit.messages.question'));
  });

  it('keeps the time in the DOM but out of view when timestamps are off, and while busy', () => {
    const { rerender, container } = render(
      <MessageFrame variant="assistant" author={assistant} time={TIME} timeId="t" showTimestamp={false}>
        {null}
      </MessageFrame>,
    );
    expect(container.querySelector('#t')?.parentElement).toHaveClass(HIDDEN);
    rerender(
      <MessageFrame variant="assistant" author={assistant} time={TIME} timeId="t" busy>
        {null}
      </MessageFrame>,
    );
    expect(container.querySelector('#t')?.parentElement).toHaveClass(HIDDEN);
    rerender(
      <MessageFrame variant="assistant" author={assistant} time={TIME} timeId="t">
        {null}
      </MessageFrame>,
    );
    expect(container.querySelector('#t')?.parentElement).not.toHaveClass(HIDDEN);
  });

  it('shows the footer always and the actions only when not busy', () => {
    const copy = t('chat.message.copy');
    const { rerender } = render(
      <MessageFrame
        variant="assistant"
        author={assistant}
        footer={t('chat.message.streaming')}
        actions={<IconButton icon="copy" label={copy} tooltip={false} />}
        busy
      >
        {null}
      </MessageFrame>,
    );
    expect(screen.getByText(t('chat.message.streaming'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy })).toBeNull();
    rerender(
      <MessageFrame
        variant="assistant"
        author={assistant}
        actions={<IconButton icon="copy" label={copy} tooltip={false} />}
      >
        {null}
      </MessageFrame>,
    );
    expect(screen.getByRole('button', { name: copy })).toBeInTheDocument();
  });

  it('draws the mark beside a reply only: accent, ink or none, always decorative', () => {
    const { container, rerender } = render(
      <MessageFrame variant="assistant" author={assistant} mark="accent">
        {null}
      </MessageFrame>,
    );
    const mark = () => container.querySelector('[aria-hidden="true"]');
    expect(mark()).not.toBeNull();
    expect(mark()).toHaveAttribute('data-ui', 'tag-eye');
    expect(mark()).toHaveAttribute('data-ink', 'accent');
    rerender(
      <MessageFrame variant="assistant" author={assistant} mark="ink">
        {null}
      </MessageFrame>,
    );
    expect(mark()).toHaveAttribute('data-ink', 'ink');
    rerender(
      <MessageFrame variant="assistant" author={assistant} mark="none">
        {null}
      </MessageFrame>,
    );
    expect(mark()).toBeNull();
    rerender(
      <MessageFrame variant="user" author={you}>
        {null}
      </MessageFrame>,
    );
    expect(mark()).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('space: a reply that follows another keeps the mark column but draws no mark (once per run)', () => {
    const { container } = render(
      <>
        <MessageFrame variant="assistant" author={assistant} mark="ink">
          {null}
        </MessageFrame>
        <MessageFrame variant="assistant" author={assistant} mark="space">
          {null}
        </MessageFrame>
      </>,
    );
    const frames = container.querySelectorAll('[data-ui="message-frame"]');
    // The first draws its mark (an aria-hidden element holding the art); the second has the column and nothing in it.
    const marks = [...frames].map((frame) => frame.querySelector('[aria-hidden="true"]'));
    expect(marks[0]).not.toBeNull();
    expect(marks[1]).toBeNull();
    const columns = [...frames].map((frame) => frame.querySelectorAll(':scope > span').length);
    expect(columns[1]).toBe(columns[0]);
  });

  it('the mark is the logo at rest and watches while the reply is busy, the same element morphing between the two', () => {
    const { container, rerender } = render(
      <MessageFrame variant="assistant" author={assistant} mark="brand" busy>
        {null}
      </MessageFrame>,
    );
    const mark = () => container.querySelector('svg[data-ui="tag-eye"]');
    const streaming = mark();
    expect(streaming).toHaveAttribute('data-state', 'watching');
    expect(streaming).toHaveAttribute('data-ink', 'brand');
    rerender(
      <MessageFrame variant="assistant" author={assistant} mark="brand">
        {null}
      </MessageFrame>,
    );
    // The same element: its parts transition back to the logo (a remount would jump).
    expect(mark()).toBe(streaming);
    expect(mark()).toHaveAttribute('data-state', 'rest');
  });

  it('messenger: the first incoming message of a group shows the name and avatar; later ones name themselves invisibly', () => {
    const { rerender } = render(
      <MessageFrame variant="incoming" author={robin} avatar={{ initials: 'R' }} groupStart>
        {null}
      </MessageFrame>,
    );
    expect(screen.getByRole('heading', { name: robin })).not.toHaveClass(HIDDEN);
    expect(screen.getByText('R')).toBeInTheDocument();
    rerender(
      <MessageFrame variant="incoming" author={robin} avatar={{ initials: 'R' }} groupStart={false}>
        {null}
      </MessageFrame>,
    );
    expect(screen.getByRole('heading', { name: robin })).toHaveClass(HIDDEN);
    expect(screen.queryByText('R')).toBeNull();
    rerender(
      <MessageFrame variant="outgoing" author={you} avatar={{ initials: 'Y' }}>
        {null}
      </MessageFrame>,
    );
    expect(screen.getByRole('heading', { name: you })).toHaveClass(HIDDEN);
    expect(screen.queryByText('Y')).toBeNull();
  });

  it('takes a level-3 heading inside a thread panel', () => {
    render(
      <MessageFrame variant="incoming" author={robin} headingLevel={3}>
        {null}
      </MessageFrame>,
    );
    expect(screen.getByRole('heading', { level: 3, name: robin })).toBeInTheDocument();
  });
});
