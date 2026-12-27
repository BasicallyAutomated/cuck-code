import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { SidePanel } from './SidePanel.tsx';

afterEach(cleanup);

describe('SidePanel', () => {
  it('the header, then a body that is a scrolling region named by its label', () => {
    render(
      <SidePanel label={t('ui.sidePanel.close')} header={<p>head</p>}>
        <p>body</p>
      </SidePanel>,
    );
    const body = screen.getByRole('region', { name: t('ui.sidePanel.close') });
    expect(body).toHaveTextContent('body');
    expect(body).not.toHaveTextContent('head');
    expect(screen.getByText('head').compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
