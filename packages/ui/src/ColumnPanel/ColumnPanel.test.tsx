import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { ColumnPanel } from './ColumnPanel.tsx';

afterEach(cleanup);

describe('ColumnPanel', () => {
  it('is a region named by its title, busy while content arrives', () => {
    render(
      <ColumnPanel title="Kestrel 2" status={{ tone: 'accent', label: t('gallery.agents.sample.streaming') }} busy>
        <p>answer</p>
      </ColumnPanel>,
    );
    const region = screen.getByRole('region', { name: 'Kestrel 2' });
    expect(region).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText(t('gallery.agents.sample.streaming'))).toBeInTheDocument();
    expect(screen.getByText('answer')).toBeInTheDocument();
  });

  it('gives a bounded body a named, focusable scroller', () => {
    render(
      <ColumnPanel title="Osprey" maxHeight="viewport">
        <p>answer</p>
      </ColumnPanel>,
    );
    expect(screen.getByRole('region', { name: t('ui.columnPanel.body', { title: 'Osprey' }) })).toHaveAttribute(
      'tabindex',
      '0',
    );
  });
});
