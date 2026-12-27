import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MethodBadge } from './MethodBadge.tsx';

afterEach(cleanup);

describe('MethodBadge', () => {
  it('says the method in words; the tone only echoes what it does', () => {
    render(
      <>
        <MethodBadge method="GET" />
        <MethodBadge method="POST" />
        <MethodBadge method="PATCH" />
        <MethodBadge method="DELETE" />
      </>,
    );
    expect(screen.getByText('GET')).toHaveAttribute('data-tone', 'neutral');
    expect(screen.getByText('POST')).toHaveAttribute('data-tone', 'accent');
    expect(screen.getByText('PATCH')).toHaveAttribute('data-tone', 'warning');
    expect(screen.getByText('DELETE')).toHaveAttribute('data-tone', 'danger');
  });
});
