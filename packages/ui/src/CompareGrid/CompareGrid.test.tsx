import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { ColumnPanel } from '../ColumnPanel/ColumnPanel.tsx';
import { CompareGrid } from './CompareGrid.tsx';

afterEach(cleanup);

describe('CompareGrid', () => {
  it('is a named group of columns', () => {
    render(
      <CompareGrid label={t('gallery.agents.sample.compare')} columns={3}>
        <ColumnPanel title="A">a</ColumnPanel>
        <ColumnPanel title="B">b</ColumnPanel>
        <ColumnPanel title="C">c</ColumnPanel>
      </CompareGrid>,
    );
    const group = screen.getByRole('group', { name: t('gallery.agents.sample.compare') });
    expect(group.children).toHaveLength(3);
    expect(screen.getAllByRole('region')).toHaveLength(3);
  });
});
