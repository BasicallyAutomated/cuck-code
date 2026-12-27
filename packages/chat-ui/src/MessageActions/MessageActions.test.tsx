import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { AnnouncerRegion } from '@cuckcode/ui/internal/Announcer/Announcer.tsx';
import { resetAnnouncerForTests } from '@cuckcode/ui/internal/Announcer/store.ts';
import type { UiHost } from '@cuckcode/ui/internal/types.ts';
import { UiHostContext } from '@cuckcode/ui/internal/UiProvider/host.ts';
import { MessageActions } from './MessageActions.tsx';

beforeEach(resetAnnouncerForTests);
afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('data-layout');
});

describe('MessageActions', () => {
  it('is a named group with copy, regenerate, edit, feedback and more', () => {
    render(
      <MessageActions
        copyText="hello"
        onRegenerate={() => undefined}
        onEdit={() => undefined}
        feedback={{ value: null, onChange: () => undefined }}
        moreItems={[{ id: 'x', label: t('ui.feedback.reasons.other'), onSelect: () => undefined }]}
      />,
    );
    expect(screen.getByRole('group', { name: t('ui.messageActions.label') })).toBeInTheDocument();
    for (const name of [
      t('ui.messageActions.copy'),
      t('ui.messageActions.regenerate'),
      t('ui.messageActions.edit'),
      t('ui.feedback.up'),
      t('ui.messageActions.more'),
    ]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
  });

  it('copies through the platform host inside the click and announces the outcome', async () => {
    let settle: (copied: boolean) => void = () => undefined;
    const copyText = vi.fn<UiHost['copyText']>(
      () =>
        new Promise<boolean>((resolve) => {
          settle = resolve;
        }),
    );
    render(
      <UiHostContext value={{ copyText, openExternal: () => Promise.resolve(false) }}>
        <AnnouncerRegion />
        <MessageActions copyText="the reply" />
      </UiHostContext>,
    );
    fireEvent.click(screen.getByRole('button', { name: t('ui.messageActions.copy') }));
    expect(copyText).toHaveBeenCalledExactlyOnceWith('the reply');
    await act(async () => {
      settle(true);
      await Promise.resolve();
    });
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.messageActions.copied'));
  });

  it('moves regenerate and edit into the More menu on the compact layout', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    document.documentElement.setAttribute('data-layout', 'compact');
    render(<MessageActions copyText="x" onRegenerate={() => undefined} onEdit={onEdit} />);
    expect(screen.queryByRole('button', { name: t('ui.messageActions.edit') })).toBeNull();
    await user.click(screen.getByRole('button', { name: t('ui.messageActions.more') }));
    await user.click(await screen.findByRole('menuitem', { name: t('ui.messageActions.edit') }));
    expect(onEdit).toHaveBeenCalledOnce();
  });

  it('follows layout changes, and overflow="inline" keeps everything in the row', async () => {
    render(<MessageActions onEdit={() => undefined} />);
    expect(screen.getByRole('button', { name: t('ui.messageActions.edit') })).toBeInTheDocument();
    await act(async () => {
      document.documentElement.setAttribute('data-layout', 'compact');
      await Promise.resolve();
    });
    expect(screen.queryByRole('button', { name: t('ui.messageActions.edit') })).toBeNull();
    cleanup();
    render(<MessageActions onEdit={() => undefined} overflow="inline" />);
    expect(screen.getByRole('button', { name: t('ui.messageActions.edit') })).toBeInTheDocument();
  });
});
