import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TestApp } from '../../../../../tests/unit/ui/apps-fixtures.tsx';

afterEach(cleanup);

describe('AppHeadingBlock', () => {
  it('is a section heading at the runtime level, a subsection one below', () => {
    render(
      <TestApp
        blocks={[
          { id: 'a', type: 'heading', text: 'Section' },
          { id: 'b', type: 'heading', text: 'Subsection', level: 3 },
        ]}
      />,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Section' })).toBeVisible();
    expect(screen.getByRole('heading', { level: 3, name: 'Subsection' })).toBeVisible();
  });
});
