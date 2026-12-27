import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { SegmentedControl } from '../SegmentedControl/SegmentedControl.tsx';
import { Switch } from '../Switch/Switch.tsx';
import { TextField } from '../TextField/TextField.tsx';
import { SettingRow } from './SettingRow.tsx';

afterEach(cleanup);

const help = t('gallery.settings.rowHelp');

describe('SettingRow description', () => {
  it('describes a form control inside the row', () => {
    render(
      <SettingRow description={help}>
        <Switch label={t('gallery.forms.switchLabel')} checked={false} onChange={vi.fn()} />
      </SettingRow>,
    );
    expect(screen.getByRole('switch', { name: t('gallery.forms.switchLabel') })).toHaveAccessibleDescription(help);
  });

  it("follows the field's own help text (own first, then the row's)", () => {
    render(
      <SettingRow description={help}>
        <TextField
          label={t('gallery.forms.nameLabel')}
          description={t('gallery.forms.nameHelp')}
          value=""
          onChange={vi.fn()}
        />
      </SettingRow>,
    );
    expect(screen.getByRole('textbox', { name: t('gallery.forms.nameLabel') })).toHaveAccessibleDescription(
      `${t('gallery.forms.nameHelp')} ${help}`,
    );
  });

  it('describes a segmented control group', () => {
    render(
      <SettingRow description={help}>
        <SegmentedControl
          label={t('gallery.forms.densityLabel')}
          value="a"
          onChange={vi.fn()}
          options={[
            { value: 'a', label: t('gallery.forms.densityComfortable') },
            { value: 'b', label: t('gallery.forms.densityCompact') },
          ]}
        />
      </SettingRow>,
    );
    expect(screen.getByRole('group', { name: t('gallery.forms.densityLabel') })).toHaveAccessibleDescription(help);
  });

  it('adds nothing without a description', () => {
    render(
      <SettingRow>
        <Switch label={t('gallery.forms.switchLabel')} checked={false} onChange={vi.fn()} />
      </SettingRow>,
    );
    expect(screen.getByRole('switch')).not.toHaveAttribute('aria-describedby');
  });
});
