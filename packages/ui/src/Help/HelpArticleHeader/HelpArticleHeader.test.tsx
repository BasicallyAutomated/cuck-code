import { cleanup, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { HelpArticleHeader } from './HelpArticleHeader.tsx';

afterEach(cleanup);

describe('HelpArticleHeader', () => {
  it('shows the category, a focusable title heading and the updated date', () => {
    const titleRef = createRef<HTMLHeadingElement>();
    render(
      <HelpArticleHeader
        title="Keyboard shortcuts"
        category="Basics"
        updated="2026-10-01T09:00:00Z"
        headingLevel={3}
        titleRef={titleRef}
      />,
    );
    const heading = screen.getByRole('heading', { level: 3, name: 'Keyboard shortcuts' });
    expect(heading).toHaveAttribute('tabindex', '-1');
    expect(titleRef.current).toBe(heading);
    expect(screen.getByText('Basics')).toBeInTheDocument();
    expect(screen.getByText(t('ui.help.article.updated'), { exact: false }).querySelector('time')).toHaveAttribute(
      'datetime',
      '2026-10-01',
    );
  });

  it('leaves out what it is not given', () => {
    render(<HelpArticleHeader title="Themes" />);
    expect(screen.getByRole('heading', { level: 2, name: 'Themes' })).toBeInTheDocument();
    expect(screen.queryByText(t('ui.help.article.updated'), { exact: false })).toBeNull();
  });
});
