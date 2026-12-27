import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { CheckboxOptionGroup } from '../types.ts';
import { CheckboxGroup } from './CheckboxGroup.tsx';

afterEach(cleanup);

type Value = 'a' | 'b' | 'c';
const GROUPS: readonly CheckboxOptionGroup<Value>[] = [
  {
    id: 'read',
    title: t('platform.scopeAccess.read'),
    options: [
      {
        value: 'a',
        label: t('platform.scopes.messagesRead.title'),
        description: t('platform.scopes.messagesRead.description'),
      },
      {
        value: 'b',
        label: t('platform.scopes.filesRead.title'),
        badge: { label: t('ui.scopeItem.sensitive'), tone: 'warning' },
      },
    ],
  },
  {
    id: 'write',
    title: t('platform.scopeAccess.write'),
    options: [{ value: 'c', label: t('platform.scopes.filesWrite.title') }],
  },
];

function Harness({ onChange }: { readonly onChange: (value: readonly Value[]) => void }) {
  const [value, setValue] = useState<readonly Value[]>([]);
  return (
    <CheckboxGroup<Value>
      label={t('gallery.inputs.checkboxGroup.label')}
      description={t('gallery.inputs.checkboxGroup.description')}
      groups={GROUPS}
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
      groupToggle
      {...(value.length === 0 ? { error: t('gallery.inputs.checkboxGroup.error') } : {})}
    />
  );
}

describe('CheckboxGroup', () => {
  it('a fieldset named by its legend, described by its note and error; choices keep the groups’ order', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<Harness onChange={onChange} />);
    const group = screen.getByRole('group', { name: t('gallery.inputs.checkboxGroup.label') });
    expect(group).toHaveAccessibleDescription(
      `${t('gallery.inputs.checkboxGroup.description')} ${t('gallery.inputs.checkboxGroup.error')}`,
    );
    expect(screen.getByRole('group', { name: t('platform.scopeAccess.read') })).toBeVisible();
    await user.click(screen.getByRole('checkbox', { name: t('platform.scopes.filesWrite.title') }));
    await user.click(screen.getByRole('checkbox', { name: t('platform.scopes.messagesRead.title') }));
    expect(onChange).toHaveBeenLastCalledWith(['a', 'c']);
    expect(screen.queryByText(t('gallery.inputs.checkboxGroup.error'))).toBeNull();
    expect(screen.getByText(t('ui.scopeItem.sensitive'))).toBeVisible();
  });

  it('Select all turns a group on, then Clear turns it off', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<Harness onChange={onChange} />);
    const read = t('platform.scopeAccess.read');
    await user.click(screen.getByRole('button', { name: t('ui.checkboxGroup.selectGroup', { group: read }) }));
    expect(onChange).toHaveBeenLastCalledWith(['a', 'b']);
    await user.click(screen.getByRole('button', { name: t('ui.checkboxGroup.clearGroup', { group: read }) }));
    expect(onChange).toHaveBeenLastCalledWith([]);
    // A group of one has no Select all.
    expect(
      screen.queryByRole('button', {
        name: t('ui.checkboxGroup.selectGroup', { group: t('platform.scopeAccess.write') }),
      }),
    ).toBeNull();
  });
});
