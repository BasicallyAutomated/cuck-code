import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { FileLabel } from './FileLabel.tsx';
import { splitPath } from './split-path.ts';

afterEach(cleanup);

describe('splitPath', () => {
  it('splits a root-relative path into its name and folder', () => {
    expect(splitPath('packages/ui/src/a.ts')).toEqual({ name: 'a.ts', directory: 'packages/ui/src' });
    expect(splitPath('README.md')).toEqual({ name: 'README.md', directory: '' });
  });
});

describe('FileLabel', () => {
  it('shows the name, then the folder, then the git state', () => {
    const { container } = render(<FileLabel path="src/math.ts" git="modified" />);
    const label = container.querySelector('[data-ui="file-label"]');
    expect(label).toHaveTextContent(
      `math.tssrc${t('ui.code.tree.gitLetter.modified')}${t('ui.code.tree.git.modified')}`,
    );
    expect(screen.getByText('math.ts')).toBeInTheDocument();
    expect(screen.getByText('src')).toBeInTheDocument();
  });

  it('leaves the folder out at the root or on request, and the git state when there is none', () => {
    const { container, rerender } = render(<FileLabel path="README.md" />);
    expect(container.querySelector('[data-ui="file-label"]')?.textContent).toBe('README.md');
    rerender(<FileLabel path="src/math.ts" showDirectory={false} git={null} />);
    expect(container.querySelector('[data-ui="file-label"]')?.textContent).toBe('math.ts');
  });
});
