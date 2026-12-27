import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import type { LoginEventItem } from '../../types.ts';
import { LoginEventList } from './LoginEventList.tsx';

afterEach(cleanup);

const c = (text: string): CopyText => text as CopyText;
const event = (id: string, at: string, result: LoginEventItem['result']): LoginEventItem => ({
  id,
  at,
  result,
  method: 'password',
  secondFactor: null,
  device: { kind: 'desktop', os: null, client: null },
  app: 'web',
  location: null,
  current: false,
});

describe('LoginEventList', () => {
  it('lists sign-ins newest first', () => {
    render(
      <LoginEventList
        label={c('Recent sign-ins')}
        events={[event('a', '2026-09-01T00:00:00.000Z', 'failed'), event('b', '2026-09-02T00:00:00.000Z', 'success')]}
      />,
    );
    const rows = [...screen.getByRole('list', { name: 'Recent sign-ins' }).children];
    expect(rows[0]).toHaveTextContent(t('ui.loginEvent.result.success'));
    expect(rows[1]).toHaveTextContent(t('ui.loginEvent.result.failed'));
  });

  it('says when there are none', () => {
    render(<LoginEventList label={c('Recent sign-ins')} events={[]} />);
    expect(screen.getByText(t('ui.loginEvent.empty'))).toBeInTheDocument();
  });
});
