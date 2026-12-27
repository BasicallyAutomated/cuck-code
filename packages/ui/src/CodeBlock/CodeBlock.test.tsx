import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { AnnouncerRegion } from '../Announcer/Announcer.tsx';
import { resetAnnouncerForTests } from '../Announcer/store.ts';
import type { UiHost } from '../types.ts';
import { UiHostContext } from '../UiProvider/host.ts';
import { CodeBlock } from './CodeBlock.tsx';

beforeEach(resetAnnouncerForTests);
afterEach(cleanup);

const lines = (count: number): string => Array.from({ length: count }, (_, i) => `line ${String(i + 1)}`).join('\n');

describe('CodeBlock "Show more"', () => {
  it('counts hidden lines with the singular form for one', () => {
    render(<CodeBlock code={lines(25)}>{lines(25)}</CodeBlock>);
    expect(screen.getByText(t('ui.codeBlock.hiddenLines.one', { count: '1' }))).toBeInTheDocument();
  });

  it('counts hidden lines with the plural form, and steps by the collapsed size', async () => {
    const user = userEvent.setup();
    render(
      <CodeBlock code={lines(20)} collapsedLines={8}>
        {lines(20)}
      </CodeBlock>,
    );
    expect(screen.getByText(t('ui.codeBlock.hiddenLines.other', { count: '12' }))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('ui.codeBlock.showMore') }));
    expect(screen.getByText(t('ui.codeBlock.hiddenLines.other', { count: '4' }))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('ui.codeBlock.showMore') }));
    expect(screen.getByRole('button', { name: t('ui.codeBlock.showLess') })).toBeInTheDocument();
    expect(screen.queryByText(/hidden/)).toBeNull();
  });
});

describe('CodeBlock copy', () => {
  it("copies through the platform host's copyText, started synchronously in the click", async () => {
    let settle: (copied: boolean) => void = () => undefined;
    const copyText = vi.fn<UiHost['copyText']>(
      () =>
        new Promise<boolean>((resolve) => {
          settle = resolve;
        }),
    );
    const host: UiHost = { copyText, openExternal: () => Promise.resolve(false) };
    render(
      <UiHostContext value={host}>
        <AnnouncerRegion />
        <CodeBlock language="ts" code={'const x = 1;\n'}>
          const x = 1;
        </CodeBlock>
      </UiHostContext>,
    );
    fireEvent.click(screen.getByRole('button', { name: t('ui.codeBlock.copy') }));
    // Called inside the click dispatch itself (user activation), with the raw code — no await before it.
    expect(copyText).toHaveBeenCalledExactlyOnceWith('const x = 1;\n');
    await act(async () => {
      settle(true);
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: t('ui.codeBlock.copied') })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.codeBlock.copied'));
  });

  it('reports a refused copy', async () => {
    const host: UiHost = { copyText: () => Promise.resolve(false), openExternal: () => Promise.resolve(false) };
    render(
      <UiHostContext value={host}>
        <CodeBlock code="x">x</CodeBlock>
      </UiHostContext>,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('ui.codeBlock.copy') }));
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: t('ui.codeBlock.copyFailed') })).toBeInTheDocument();
  });
});
