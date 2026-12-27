import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Pressable } from './Pressable.tsx';

afterEach(cleanup);

describe('Pressable', () => {
  it('renders a typed, stamped, explicitly focusable button', () => {
    render(<Pressable data-ui="button">Go</Pressable>);
    const button = screen.getByRole('button', { name: 'Go' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveAttribute('data-ui', 'button');
    // Explicit tabindex: Cocoa WebKit otherwise skips buttons in the Tab order.
    expect(button).toHaveAttribute('tabindex', '0');
  });

  it('keeps a roving tabIndex passed by a composite', () => {
    render(<Pressable tabIndex={-1}>Item</Pressable>);
    expect(screen.getByRole('button')).toHaveAttribute('tabindex', '-1');
  });

  it('activates on click, Enter and Space', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Pressable onClick={onClick}>Go</Pressable>);
    await user.click(screen.getByRole('button'));
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(onClick).toHaveBeenCalledTimes(3);
  });

  it('is reachable with Tab and skipped when disabled', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Pressable>First</Pressable>
        <Pressable disabled>Disabled</Pressable>
        <Pressable>Last</Pressable>
      </>,
    );
    await user.tab();
    expect(screen.getByRole('button', { name: 'First' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Last' })).toHaveFocus();
  });

  it('ignores activation while natively disabled', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Pressable disabled onClick={onClick}>
        Go
      </Pressable>,
    );
    expect(screen.getByRole('button')).toBeDisabled();
    await user.click(screen.getByRole('button'));
    expect(onClick).not.toHaveBeenCalled();
  });

  it('stays focusable but inert when disabled with focusableWhenDisabled', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Pressable disabled focusableWhenDisabled onClick={onClick}>
        Send
      </Pressable>,
    );
    const button = screen.getByRole('button');
    expect(button).not.toHaveAttribute('disabled');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});
