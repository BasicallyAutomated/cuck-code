import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ReferenceEntry } from './ReferenceEntry.tsx';

afterEach(cleanup);

describe('ReferenceEntry', () => {
  it('the name as a heading with its badges and description; details behind a disclosure', async () => {
    render(
      <ReferenceEntry
        name="message.created"
        description={t('platform.events.types.messageCreated.description')}
        badges={[{ id: 'v', label: t('platform.events.version', { version: 1 }) }]}
      >
        <p>{t('gallery.developers.referenceEntry.payload')}</p>
      </ReferenceEntry>,
    );
    expect(screen.getByRole('article', { name: 'message.created' })).toBeVisible();
    expect(screen.getByRole('heading', { level: 3, name: 'message.created' })).toBeVisible();
    expect(screen.getByText(t('platform.events.version', { version: 1 }))).toBeVisible();
    expect(screen.queryByText(t('gallery.developers.referenceEntry.payload'))).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: t('ui.referenceEntry.show', { name: 'message.created' }) }),
    );
    expect(screen.getByText(t('gallery.developers.referenceEntry.payload'))).toBeVisible();
  });
});
