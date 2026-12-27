import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { SeverityBadge } from './SeverityBadge.tsx';

afterEach(cleanup);

describe('SeverityBadge', () => {
  it('says each severity in words', () => {
    for (const severity of ['low', 'medium', 'high', 'critical'] as const) {
      const { container } = render(<SeverityBadge severity={severity} />);
      expect(screen.getByText(t(`ui.moderation.severity.${severity}`))).toBeInTheDocument();
      expect(container.querySelector('[data-severity]')).toHaveAttribute('data-severity', severity);
      cleanup();
    }
  });
});
