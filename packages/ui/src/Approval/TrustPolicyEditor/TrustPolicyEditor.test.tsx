import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { TrustPolicyDraft } from '../../types.ts';
import { TrustPolicyEditor } from './TrustPolicyEditor.tsx';

afterEach(cleanup);

const START: TrustPolicyDraft = {
  level: 'ask_risky',
  toolOverrides: [],
  spendCap: null,
  rateCap: null,
  quietHours: null,
};

function Harness({ onChange }: { readonly onChange: (value: TrustPolicyDraft) => void }) {
  const [value, setValue] = useState(START);
  return (
    <TrustPolicyEditor
      label={t('ui.approval.trust.level')}
      value={value}
      tools={['mail.send']}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

describe('TrustPolicyEditor', () => {
  it('edits the level, adds an override, and turns on a spend cap', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(screen.getByRole('radio', { name: new RegExp(t('ui.approval.trust.levels.dry_run.label')) }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ level: 'dry_run' }));
    await user.click(screen.getByRole('button', { name: t('ui.approval.trust.addOverride') }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ toolOverrides: [{ tool: 'mail.send', level: 'ask_all' }] }),
    );
    await user.click(screen.getByRole('switch', { name: t('ui.approval.trust.spendCapOn') }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ spendCap: { amountMicros: 50_000_000, currency: 'USD' } }),
    );
    expect(screen.getByRole('textbox', { name: t('ui.approval.trust.currency') })).toHaveValue('USD');
  });

  it('shows an organisation policy read-only', () => {
    render(<TrustPolicyEditor label={t('ui.approval.trust.level')} value={START} onChange={vi.fn()} readOnly />);
    expect(screen.getByText(t('ui.approval.trust.readOnly'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('ui.approval.trust.addOverride') })).toBeNull();
    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled();
  });
});
