import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CopyText } from '../../../../../src/copy/index.ts';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { ProjectCard } from './ProjectCard.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

describe('ProjectCard', () => {
  it('links the name and shows key, progress and people', async () => {
    const router = createMemoryRouter([
      {
        path: '/',
        element: (
          <ProjectCard
            to="/projects/p-1"
            name="Website relaunch"
            itemKey="WEB"
            progress={{ label: c('Done'), value: 3, max: 4 }}
            people={{ label: c('Members'), people: [{ id: 'a', label: c('Robin'), initials: 'R' }] }}
          />
        ),
      },
    ]);
    render(<RouterProvider router={router} />);
    expect(await screen.findByRole('link', { name: 'Website relaunch' })).toHaveAttribute('href', '/projects/p-1');
    expect(screen.getByText('WEB')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Done' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Members/ })).toBeInTheDocument();
  });
});
