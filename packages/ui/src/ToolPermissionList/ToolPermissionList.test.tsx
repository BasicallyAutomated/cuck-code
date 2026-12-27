import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { ToolPermissionList } from './ToolPermissionList.tsx';

afterEach(cleanup);

const tool = (id: string, title: string, readOnly = false) => ({
  id,
  title,
  name: `${id}_tool`,
  description: t('gallery.agents.sample.webSearch.description'),
  readOnly,
  permission: 'ask' as const,
});

describe('ToolPermissionList', () => {
  it('groups tools under headings with a permission control per tool', async () => {
    const change = vi.fn();
    render(
      <ToolPermissionList
        label={t('gallery.agents.sample.toolsLabel')}
        onChange={change}
        groups={[
          { id: 'builtin', title: t('gallery.agents.sample.builtin'), items: [tool('web', 'Web search', true)] },
          { id: 'linear', title: 'Linear', items: [tool('create', 'Create issue')] },
          { id: 'empty', title: 'Empty', items: [] },
        ]}
      />,
    );
    expect(screen.getByRole('heading', { level: 3, name: t('gallery.agents.sample.builtin') })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Empty' })).toBeNull();
    expect(screen.getByText(t('ui.toolPermission.readOnly'))).toBeInTheDocument();
    expect(screen.getByText('web_tool')).toBeInTheDocument();
    const group = screen.getByRole('group', { name: t('ui.toolPermission.permissionFor', { tool: 'Create issue' }) });
    await userEvent.setup().click(within(group).getByRole('button', { name: t('ui.permission.allow') }));
    expect(change).toHaveBeenCalledWith('create', 'allow');
  });

  it('shows the empty line when no group has a tool', () => {
    render(
      <ToolPermissionList
        label={t('gallery.agents.sample.toolsLabel')}
        onChange={vi.fn()}
        groups={[]}
        empty={t('gallery.agents.sample.empty')}
      />,
    );
    expect(screen.getByText(t('gallery.agents.sample.empty'))).toBeInTheDocument();
  });
});
