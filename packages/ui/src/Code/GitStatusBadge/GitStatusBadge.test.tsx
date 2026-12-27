import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { GitFileState } from '../../types.ts';
import { GitStatusBadge } from './GitStatusBadge.tsx';
import { GIT_STATE_TONES, isDecorated } from './git-state.ts';

afterEach(cleanup);

describe('GitStatusBadge', () => {
  it('draws git’s letter, hidden from assistive technology, and names the state in words', () => {
    const { container } = render(<GitStatusBadge state="modified" />);
    expect(screen.getByText(t('ui.code.tree.gitLetter.modified'))).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText(t('ui.code.tree.git.modified'))).toBeInTheDocument();
    expect(container.querySelector('[data-ui="git-status-badge"]')).not.toBeNull();
  });

  it.each(['unmodified', 'ignored'] as const)('draws nothing for %s', (state) => {
    const { container } = render(<GitStatusBadge state={state} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('gives every decorated state a tone, and only those', () => {
    const states: readonly GitFileState[] = [
      'unmodified',
      'modified',
      'added',
      'deleted',
      'renamed',
      'copied',
      'untracked',
      'ignored',
      'conflicted',
    ];
    expect(states.filter(isDecorated).sort()).toEqual(Object.keys(GIT_STATE_TONES).sort());
    expect(isDecorated(null)).toBe(false);
    expect(isDecorated(undefined)).toBe(false);
  });
});
