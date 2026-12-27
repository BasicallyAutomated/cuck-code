import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SelectionCheck } from './SelectionCheck.tsx';

afterEach(cleanup);

describe('SelectionCheck', () => {
  it('is a pointer target hidden from assistive technology', () => {
    const { container } = render(<SelectionCheck checked />);
    const target = container.querySelector('[data-list-toggle]');
    expect(target).toHaveAttribute('aria-hidden', 'true');
    expect(target?.querySelector('svg')).not.toBeNull();
    cleanup();
    const unchecked = render(<SelectionCheck checked={false} />);
    expect(unchecked.container.querySelector('svg')).toBeNull();
  });
});
