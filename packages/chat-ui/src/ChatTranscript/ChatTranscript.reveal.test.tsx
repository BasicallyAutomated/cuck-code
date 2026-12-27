/**
 * ChatTranscript's `reveal` names a row by the key the host gave it (a message's key: `messageKey`), as the rows come
 * in a host's lists (the one chat's rows are an array beside its notices, so React's Children.toArray prefixes their
 * keys) and with the characters React escapes in a key (`<turn>:in`, the person's words of an imported turn).
 *
 * Negative control: before this, `reveal` was compared with the prefixed keys, so a deep link's row was marked but
 * never brought into view nor focused (e2e chat/one-chat.spec.ts: "its link opens the chat at it, marked").
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { ChatTranscript } from './ChatTranscript.tsx';

afterEach(cleanup);

const label = t('gallery.codingWorkspace.agentTranscript.label');

function Chat({ reveal }: { readonly reveal: string }) {
  const rows = [
    { key: 't1:in', text: 'Plan a trip' },
    { key: 't1', text: 'Day one' },
    { key: 't2:in', text: 'And day two?' },
    { key: 't2', text: 'Day two' },
  ];
  return (
    <ChatTranscript label={label} reveal={reveal}>
      {rows.map((row) => (
        <p key={row.key}>{row.text}</p>
      ))}
      {[<p key="notice">A notice</p>]}
    </ChatTranscript>
  );
}

describe('ChatTranscript reveal', () => {
  it.each([
    ['a reply', 't1', 'Day one'],
    ['the person’s words of a turn', 't1:in', 'Plan a trip'],
  ])('focuses the row of %s named by its own key', async (_, key, text) => {
    render(<Chat reveal={key} />);
    const row = screen.getByText(text).closest('article');
    await waitFor(
      () => {
        expect(document.activeElement).toBe(row);
      },
      { timeout: 5000 },
    );
  });
});
