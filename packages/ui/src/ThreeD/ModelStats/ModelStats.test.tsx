import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ModelStats } from './ModelStats.tsx';

afterEach(cleanup);

describe('ModelStats', () => {
  it('lists the figures in the catalog locale, named "Model details" by default', () => {
    render(
      <ModelStats
        stats={{ triangles: 12_480, vertices: 9_001, drawCalls: 4, materials: 3, textures: 0, bytes: 41_312 }}
      />,
    );
    const list = screen.getByLabelText(t('ui.threeD.stats.label'));
    expect(within(list).getByText(t('ui.threeD.stats.triangles'))).toBeInTheDocument();
    expect(within(list).getByText('12,480')).toBeInTheDocument();
    expect(within(list).getByText('9,001')).toBeInTheDocument();
    expect(within(list).getByText(t('ui.threeD.stats.size'))).toBeInTheDocument();
    expect(within(list).getByText(/41(\.3)?\s?kB/)).toBeInTheDocument();
  });
});
