import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { APPROVAL_SAMPLE_NOW, approvalSample } from '../../../../../src/mocks/approvals.mock.ts';
import { ActionApprovalCard } from '../ActionApprovalCard/ActionApprovalCard.tsx';
import { isSelfDeployData } from './data.ts';

afterEach(() => {
  cleanup();
});

const now = () => APPROVAL_SAMPLE_NOW;

describe('the self_deploy preview (an update of the app itself)', () => {
  it('shows both builds, the commits as text, the migration and that it can be undone', () => {
    render(<ActionApprovalCard request={approvalSample('appr-self-deploy-1')} onDecision={vi.fn()} now={now} />);
    const preview = screen.getByRole('group', { name: t('ui.approval.preview.label') });
    expect(within(preview).getByText('cc-3f2a9c1d4e5b → cc-8b17e0c2a9d4')).toBeInTheDocument();
    expect(within(preview).getByText('8b17e0c2 feat(notes): the notes tab')).toBeInTheDocument();
    expect(
      within(preview).getByText(t('ui.approval.preview.selfDeploy.moreCommits.other', { count: '12' })),
    ).toBeInTheDocument();
    expect(
      within(preview).getByText(
        t('ui.approval.preview.selfDeploy.migrationReversible', { name: 'notes/0001_notes.sql' }),
      ),
    ).toBeInTheDocument();
    expect(within(preview).getByText(t('ui.approval.preview.selfDeploy.reversible'))).toBeInTheDocument();
    // Not the fallback: the kind is the library's own.
    expect(screen.queryByText(t('ui.approval.preview.fallback', { kind: 'self_deploy' }))).toBeNull();
  });

  it('warns that one which cannot be undone restores a named data copy', () => {
    render(<ActionApprovalCard request={approvalSample('appr-self-deploy-2')} onDecision={vi.fn()} now={now} />);
    const preview = screen.getByRole('group', { name: t('ui.approval.preview.label') });
    expect(
      within(preview).getByText(
        t('ui.approval.preview.selfDeploy.notReversible', { snapshot: 'cuckcode-deploy-7f3e.snapshot' }),
      ),
    ).toBeInTheDocument();
    expect(within(preview).getByText(t('ui.approval.preview.selfDeploy.code'))).toBeInTheDocument();
  });

  it('accepts only its shape (anything else is drawn as data)', () => {
    const good = approvalSample('appr-self-deploy-1').preview.data;
    expect(isSelfDeployData(good)).toBe(true);
    expect(isSelfDeployData({ ...(good as object), commits: [{ sha: 1 }] })).toBe(false);
    expect(isSelfDeployData({ ...(good as object), reversible: 'yes' })).toBe(false);
    expect(isSelfDeployData(null)).toBe(false);
  });
});
