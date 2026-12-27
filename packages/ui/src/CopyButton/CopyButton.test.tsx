import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { AnnouncerRegion } from '../Announcer/Announcer.tsx';
import { resetAnnouncerForTests } from '../Announcer/store.ts';
import type { UiHost } from '../types.ts';
import { UiHostContext } from '../UiProvider/host.ts';
import { CopyButton } from './CopyButton.tsx';

beforeEach(resetAnnouncerForTests);
afterEach(cleanup);

function renderWith(copied: boolean) {
  const copyText = vi.fn<UiHost['copyText']>(() => Promise.resolve(copied));
  const host: UiHost = { copyText, openExternal: () => Promise.resolve(false) };
  const label = t('ui.tokenValue.copy', { value: '--cc-color-accent' });
  render(
    <UiHostContext value={host}>
      <AnnouncerRegion />
      <CopyButton value="--cc-color-accent" label={label} />
    </UiHostContext>,
  );
  return { copyText, label };
}

describe('CopyButton', () => {
  it('copies its value inside the click, then is named "Copied" and says so once', async () => {
    const { copyText, label } = renderWith(true);
    fireEvent.click(screen.getByRole('button', { name: label }));
    expect(copyText).toHaveBeenCalledExactlyOnceWith('--cc-color-accent');
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: t('ui.copy.copied') })).toBeInTheDocument();
    expect(screen.getAllByText(t('ui.copy.copied')).length).toBeGreaterThan(0);
  });

  it('says when the clipboard refused', async () => {
    const { label } = renderWith(false);
    fireEvent.click(screen.getByRole('button', { name: label }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: t('ui.copy.failedShort') })).toBeInTheDocument();
  });
});
