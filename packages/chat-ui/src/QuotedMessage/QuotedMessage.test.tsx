import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { QuotedMessage } from './QuotedMessage.tsx';

afterEach(cleanup);

describe('QuotedMessage', () => {
  it('shows the author above the quoted words (the jump button is covered with ReplyPreview)', () => {
    const { container } = render(
      <QuotedMessage author={t('gallery.chatKit.people.sam')} excerpt={t('gallery.chatKit.messages.quote')} />,
    );
    expect(container.textContent).toBe(`${t('gallery.chatKit.people.sam')}${t('gallery.chatKit.messages.quote')}`);
    expect(container.querySelector('[data-ui="quoted-message"]')).not.toBeNull();
  });
});
