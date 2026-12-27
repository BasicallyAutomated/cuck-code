import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { PrintToolbar } from './PrintToolbar.tsx';

afterEach(cleanup);

describe('PrintToolbar', () => {
  it('renders only what it is given: no back control, a disabled action', () => {
    render(
      <PrintToolbar
        actions={[{ id: 'print', label: t('exporting.print.save'), onClick: () => undefined, disabled: true }]}
      />,
    );
    expect(screen.queryByRole('button', { name: t('exporting.print.back') })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('exporting.print.save') })).toBeDisabled();
  });
});
