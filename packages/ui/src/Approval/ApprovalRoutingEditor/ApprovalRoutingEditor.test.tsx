import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { ApprovalRouteTarget, ApprovalRoutingDraft } from '../../types.ts';
import { ApprovalRoutingEditor } from './ApprovalRoutingEditor.tsx';

afterEach(cleanup);

const TARGETS: ApprovalRouteTarget[] = [
  { kind: 'user', id: 'user-2', name: 'Alex Morgan' },
  { kind: 'role', id: 'role-finance', name: 'Finance approvers' },
];
const START: ApprovalRoutingDraft = {
  escalateAfterMinutes: null,
  escalateTo: null,
  delegate: null,
  defaultExpiryMinutes: 60,
  lowRiskOneTap: false,
};

function Harness({
  onChange,
  targets = TARGETS,
}: {
  readonly onChange: (value: ApprovalRoutingDraft) => void;
  readonly targets?: ApprovalRouteTarget[];
}) {
  const [value, setValue] = useState(START);
  return (
    <ApprovalRoutingEditor
      value={value}
      targets={targets}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

describe('ApprovalRoutingEditor', () => {
  it('turns on escalation to the first target, and one-tap for low risk', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(screen.getByRole('switch', { name: t('ui.approval.routing.escalate') }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ escalateAfterMinutes: 30, escalateTo: TARGETS[0] }),
    );
    expect(screen.getByLabelText(t('ui.approval.routing.escalateAfter'))).toHaveValue('30');
    await user.click(screen.getByRole('switch', { name: new RegExp(t('ui.approval.routing.oneTap')) }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ lowRiskOneTap: true }));
  });

  it('cannot escalate or delegate with nobody to route to', () => {
    render(<Harness onChange={vi.fn()} targets={[]} />);
    expect(screen.getByRole('switch', { name: t('ui.approval.routing.escalate') })).toBeDisabled();
    expect(screen.getByRole('switch', { name: t('ui.approval.routing.delegate') })).toBeDisabled();
  });
});
