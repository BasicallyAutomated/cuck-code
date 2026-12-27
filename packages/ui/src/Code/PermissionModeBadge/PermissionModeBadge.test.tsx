import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { PermissionMode } from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import { PermissionModeBadge } from './PermissionModeBadge.tsx';

afterEach(cleanup);

const PERMISSION_MODES: readonly PermissionMode[] = ['ask', 'acceptEdits', 'plan', 'auto', 'bypass'];

describe('PermissionModeBadge', () => {
  it.each(PERMISSION_MODES)('names the %s mode in words', (mode) => {
    const { container } = render(<PermissionModeBadge mode={mode} />);
    expect(screen.getByText(t(`ui.code.chrome.mode.${mode}`))).toBeInTheDocument();
    // The icon is decorative: the word carries the mode.
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('tones bypass as danger and plan as neutral', () => {
    const { container, rerender } = render(<PermissionModeBadge mode="bypass" />);
    const badge = container.querySelector('[data-ui="permission-mode-badge"]');
    expect(badge?.className).toMatch(/danger/);
    rerender(<PermissionModeBadge mode="plan" />);
    expect(container.querySelector('[data-ui="permission-mode-badge"]')?.className).toMatch(/neutral/);
  });
});
