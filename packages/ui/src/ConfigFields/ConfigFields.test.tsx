import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { ConfigFieldSpec } from '../types.ts';
import { ConfigFields } from './ConfigFields.tsx';

afterEach(cleanup);

const FIELDS: readonly ConfigFieldSpec[] = [
  { kind: 'text', id: 'project', label: t('gallery.inputs.configFields.project'), required: true },
  {
    kind: 'select',
    id: 'priority',
    label: t('gallery.inputs.configFields.priority'),
    options: [
      { value: 'low', label: t('gallery.inputs.configFields.low') },
      { value: 'high', label: t('gallery.inputs.configFields.high') },
    ],
  },
  { kind: 'switch', id: 'notify', label: t('gallery.inputs.configFields.notify') },
];

describe('ConfigFields', () => {
  it('a text field, a select and a switch from the spec, each reporting its own id and value', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfigFields
        fields={FIELDS}
        values={{ priority: 'low', notify: false }}
        onChange={onChange}
        errors={{ project: t('gallery.inputs.configFields.required') }}
      />,
    );
    const project = screen.getByRole('textbox', { name: t('gallery.inputs.configFields.project') });
    expect(project).toBeRequired();
    expect(project).toHaveAccessibleDescription(t('gallery.inputs.configFields.required'));
    await user.type(project, 'S');
    expect(onChange).toHaveBeenLastCalledWith('project', 'S');
    await user.selectOptions(screen.getByRole('combobox', { name: t('gallery.inputs.configFields.priority') }), 'high');
    expect(onChange).toHaveBeenLastCalledWith('priority', 'high');
    await user.click(screen.getByRole('switch', { name: t('gallery.inputs.configFields.notify') }));
    expect(onChange).toHaveBeenLastCalledWith('notify', true);
  });
});
