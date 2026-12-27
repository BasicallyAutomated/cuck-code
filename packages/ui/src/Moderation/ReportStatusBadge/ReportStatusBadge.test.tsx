import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ReportStatusBadge } from './ReportStatusBadge.tsx';

afterEach(cleanup);

describe('ReportStatusBadge', () => {
  it('says each status in words', () => {
    for (const status of ['received', 'reviewing', 'actioned', 'dismissed'] as const) {
      render(<ReportStatusBadge status={status} />);
      expect(screen.getByText(t(`ui.moderation.reportStatus.${status}`))).toBeInTheDocument();
      cleanup();
    }
  });
});
