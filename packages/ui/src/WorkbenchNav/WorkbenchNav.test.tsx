import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { WorkbenchNavGroup } from '../types.ts';
import { WorkbenchNav } from './WorkbenchNav.tsx';

afterEach(cleanup);

const GROUPS: readonly WorkbenchNavGroup[] = [
  {
    id: 'build',
    title: t('gallery.overlaysNav.workbenchNav.build'),
    items: [
      {
        id: 'assistants',
        label: t('gallery.overlaysNav.workbenchNav.assistants'),
        to: '/lab/assistants',
        icon: 'assistant',
        description: t('gallery.overlaysNav.workbenchNav.assistantsDescription'),
      },
      { id: 'prompts', label: t('gallery.overlaysNav.workbenchNav.prompts'), to: '/lab/prompts', icon: 'prompt' },
    ],
  },
  { id: 'models', title: t('gallery.overlaysNav.workbenchNav.label'), items: [] },
  {
    id: 'observe',
    title: t('gallery.overlaysNav.workbenchNav.observe'),
    items: [
      { id: 'traces', label: t('gallery.overlaysNav.workbenchNav.traces'), to: '/lab/traces', icon: 'routeAnalytics' },
    ],
  },
];

const LABEL = t('gallery.overlaysNav.workbenchNav.label');

describe('WorkbenchNav', () => {
  it('is a named nav of headed link lists, empty groups left out', () => {
    render(
      <MemoryRouter>
        <WorkbenchNav label={LABEL} groups={GROUPS} currentId="prompts" />
      </MemoryRouter>,
    );
    const nav = screen.getByRole('navigation', { name: String(LABEL) });
    expect(
      within(nav)
        .getAllByRole('heading')
        .map((heading) => heading.textContent),
    ).toEqual(['Build', 'Observe']);
    const build = within(nav).getByRole('region', { name: 'Build' });
    expect(
      within(build)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/lab/assistants', '/lab/prompts']);
    expect(within(nav).getByRole('link', { name: 'Prompts' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Assistants' })).not.toHaveAttribute('aria-current');
  });

  it('shows descriptions only in the list layout', () => {
    const { rerender } = render(
      <MemoryRouter>
        <WorkbenchNav label={LABEL} groups={GROUPS} />
      </MemoryRouter>,
    );
    expect(screen.queryByText('Instructions, tools and a default model')).toBeNull();
    rerender(
      <MemoryRouter>
        <WorkbenchNav label={LABEL} groups={GROUPS} layout="list" />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: /Assistants/ })).toHaveTextContent(
      'Instructions, tools and a default model',
    );
  });

  it('degrades to document links outside a router', () => {
    render(<WorkbenchNav label={LABEL} groups={GROUPS} headingLevel={3} />);
    expect(screen.getByRole('link', { name: 'Traces' })).toHaveAttribute('href', '/lab/traces');
    expect(screen.getByRole('heading', { level: 3, name: 'Observe' })).toBeInTheDocument();
  });
});
