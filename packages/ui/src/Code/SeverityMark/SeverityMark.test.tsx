import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import hidden from '../../primitives/visually-hidden.module.css';
import { SEVERITY_ICONS, SEVERITY_ORDER } from './severity.ts';
import { SeverityMark } from './SeverityMark.tsx';

afterEach(cleanup);

describe('SeverityMark', () => {
  it.each(SEVERITY_ORDER)('says %s in words beside its icon', (severity) => {
    const { container } = render(<SeverityMark severity={severity} />);
    const word = screen.getByText(t(`ui.code.tree.severity.${severity}`));
    expect(word).not.toHaveClass(hidden['visually-hidden'] ?? 'visually-hidden');
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('keeps the word for assistive technology when it is not shown', () => {
    render(<SeverityMark severity="error" showLabel={false} />);
    expect(screen.getByText(t('ui.code.tree.severity.error'))).toHaveClass(hidden['visually-hidden'] ?? '');
  });

  it('orders severities most severe first, each with an icon', () => {
    expect(SEVERITY_ORDER).toEqual(['error', 'warning', 'info', 'hint']);
    expect(Object.keys(SEVERITY_ICONS).sort()).toEqual([...SEVERITY_ORDER].sort());
  });
});
