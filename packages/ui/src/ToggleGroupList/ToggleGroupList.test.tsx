import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { ToggleGroupList } from './ToggleGroupList.tsx';

afterEach(cleanup);

describe('ToggleGroupList', () => {
  it('draws a switch per item under its group heading and reports a toggle', async () => {
    const toggle = vi.fn();
    render(
      <ToggleGroupList
        onToggle={toggle}
        groups={[
          {
            id: 'connectors',
            title: t('gallery.agents.sample.toggles.connectors'),
            items: [
              { id: 'linear', label: 'Linear', checked: false },
              { id: 'github', label: 'GitHub', checked: false, disabled: true, description: 'Needs sign-in' },
            ],
          },
          {
            id: 'knowledge',
            title: t('gallery.agents.sample.toggles.knowledge'),
            items: [],
            empty: t('gallery.agents.sample.toggles.noKnowledge'),
          },
        ]}
      />,
    );
    expect(
      screen.getByRole('heading', { level: 3, name: t('gallery.agents.sample.toggles.connectors') }),
    ).toBeInTheDocument();
    expect(screen.getByText(t('gallery.agents.sample.toggles.noKnowledge'))).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'GitHub' })).toBeDisabled();
    await userEvent.setup().click(screen.getByRole('switch', { name: 'Linear' }));
    expect(toggle).toHaveBeenCalledWith('connectors', 'linear', true);
  });
});
