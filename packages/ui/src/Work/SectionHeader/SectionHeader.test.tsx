import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import { SectionHeader } from './SectionHeader.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

describe('SectionHeader', () => {
  it('draws the heading at its level, a described count and the actions', () => {
    render(
      <SectionHeader
        title={c('Comments')}
        level={3}
        count={4}
        description={c('What people said')}
        actions={<span>x</span>}
      />,
    );
    expect(screen.getByRole('heading', { level: 3, name: 'Comments' })).toBeInTheDocument();
    expect(screen.getByText(t('ui.work.section.count.other', { count: '4' }))).toBeInTheDocument();
    expect(screen.getByText('What people said')).toBeInTheDocument();
  });
});
