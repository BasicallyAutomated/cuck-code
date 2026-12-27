import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { WithheldNotice } from './WithheldNotice.tsx';

afterEach(cleanup);

describe('WithheldNotice', () => {
  it('is a group named by its title, with the help and the actions', () => {
    render(
      <WithheldNotice
        title={t('gallery.moderation.withheldNotice.title')}
        description={t('gallery.moderation.withheldNotice.description')}
        actions={[{ id: 'report', label: t('gallery.moderation.samples.report'), onSelect: vi.fn() }]}
      />,
    );
    const group = screen.getByRole('group', { name: t('gallery.moderation.withheldNotice.title') });
    expect(group).toHaveTextContent(t('gallery.moderation.withheldNotice.description'));
    expect(screen.getByRole('button', { name: t('gallery.moderation.samples.report') })).toBeInTheDocument();
  });
});
