import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { UiProvider } from '../UiProvider/UiProvider.tsx';
import { showToast } from './manager.ts';

const title = t('gallery.feedback.toastErrorTitle');
const description = t('gallery.feedback.toastErrorDescription');
const undo = t('gallery.feedback.toastUndo');

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function region(): HTMLElement {
  return screen.getByRole('region', { name: t('ui.toast.region') });
}

describe('toasts', () => {
  it('a danger toast is a findable, focusable dialog: nothing aria-hidden can take focus', () => {
    render(<UiProvider>{null}</UiProvider>);
    act(() => {
      showToast({ title, description, tone: 'danger' });
    });
    const toast = within(region()).getByRole('dialog');
    expect(toast).toHaveTextContent(title);
    // axe aria-hidden-focus: no focusable element may sit in an aria-hidden subtree.
    for (const element of [toast, ...toast.querySelectorAll('[tabindex], button')]) {
      expect(element.closest('[aria-hidden="true"]'), element.outerHTML).toBeNull();
    }
    expect(within(toast).getByRole('button', { name: t('ui.toast.dismiss') })).toBeInTheDocument();
  });

  it('a toast with an action stays until dismissed; an informational one times out', () => {
    render(<UiProvider>{null}</UiProvider>);
    act(() => {
      showToast({ title, action: { label: undo, onClick: () => undefined } });
      showToast({ title: description });
    });
    expect(within(region()).getAllByRole('dialog')).toHaveLength(2);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    // getByRole: exactly one toast is left, the one with the action.
    const left = within(region()).getByRole('dialog');
    expect(left).toHaveTextContent(title);
    expect(within(left).getByRole('button', { name: undo })).toBeInTheDocument();
  });

  it('the stack is not named like a page section', () => {
    // Settings has a "Notifications" section: two landmarks with one name are indistinguishable (axe
    // landmark-unique).
    expect(t('ui.toast.region')).not.toBe(t('settings.notifications.title'));
  });
});
