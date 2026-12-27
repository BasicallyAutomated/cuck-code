/**
 * Search-param updates compose from the URL as it stands now, not from the last render: two changes before a
 * re-render (from one control or from two) both survive, under a data router and under a plain history router.
 */
import { act, cleanup, render } from '@testing-library/react';
import { useEffect } from 'react';
import { createMemoryRouter, MemoryRouter, RouterProvider, useLocation } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import {
  useSetSearchParam,
  useUpdateSearchParams,
  type SetSearchParam,
  type UpdateSearchParams,
} from './url-search.ts';

afterEach(cleanup);

interface Handles {
  setA?: SetSearchParam;
  setB?: SetSearchParam;
  update?: UpdateSearchParams;
  /** The search the last render showed. */
  search?: string;
}

const handles: Handles = {};

function Probe() {
  return (
    <>
      <Writer slot="setA" />
      <Writer slot="setB" />
      <Updater />
      <Search />
    </>
  );
}

function Writer({ slot }: { readonly slot: 'setA' | 'setB' }) {
  const set = useSetSearchParam();
  useEffect(() => {
    handles[slot] = set;
  });
  return null;
}

function Updater() {
  const update = useUpdateSearchParams();
  useEffect(() => {
    handles.update = update;
  });
  return null;
}

function Search() {
  const { search } = useLocation();
  useEffect(() => {
    handles.search = search;
  });
  return null;
}

function dataRouter(initial: string) {
  const router = createMemoryRouter([{ path: '/docs', element: <Probe /> }], { initialEntries: [initial] });
  render(<RouterProvider router={router} />);
}

function historyRouter(initial: string) {
  render(
    <MemoryRouter initialEntries={[initial]}>
      <Probe />
    </MemoryRouter>,
  );
}

/** Lets the router land what was sent (a data router lands it a few microtasks later). */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function shown(): string {
  return new URLSearchParams(handles.search).toString();
}

describe.each([
  ['a data router', dataRouter],
  ['a history router', historyRouter],
])('useSetSearchParam under %s', (_, mount) => {
  it('keeps both of two changes made before a re-render, from one control', async () => {
    mount('/docs?view=grid');
    await act(async () => {
      handles.setA?.('q', 'alpha');
      handles.setA?.('sort', 'title');
      await settle();
    });
    expect(shown()).toBe('view=grid&q=alpha&sort=title');
  });

  it('keeps both when two controls change the URL in turn, before either re-renders', async () => {
    mount('/docs');
    // The second writer still holds the callback of the first render.
    const stale = handles.setB;
    await act(async () => {
      handles.setA?.('q', 'alpha');
      await settle();
    });
    await act(async () => {
      stale?.('sort', 'title');
      handles.update?.((current) => {
        const next = new URLSearchParams(current);
        next.delete('missing');
        next.set('page', '2');
        return next;
      });
      await settle();
    });
    expect(shown()).toBe('q=alpha&sort=title&page=2');
  });

  it('removes a param for null or an empty value', async () => {
    mount('/docs?q=alpha&sort=title');
    await act(async () => {
      handles.setA?.('q', '');
      handles.setB?.('sort', null);
      await settle();
    });
    expect(shown()).toBe('');
  });
});
