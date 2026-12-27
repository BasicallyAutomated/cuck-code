import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import { PermissionLabel } from './PermissionLabel.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

describe('PermissionLabel', () => {
  it('shows the name alone', () => {
    render(<PermissionLabel label={c('See projects')} id="name" />);
    expect(screen.getByText('See projects')).toHaveAttribute('id', 'name');
  });

  it('adds the description and the permissions it needs, as a list', () => {
    render(
      <PermissionLabel
        label={c('Manage members')}
        description={c('Change roles and remove people.')}
        needs={[c('See members'), c('See roles')]}
      />,
    );
    expect(screen.getByText('Change roles and remove people.')).toBeInTheDocument();
    expect(
      screen.getByText(t('ui.work.permissions.needs', { permissions: 'See members and See roles' })),
    ).toBeInTheDocument();
  });
});
