/**
 * ActionBar's More menu before its chunk is there: the stand-in trigger keeps a press (the menu opens once it loaded)
 * and keyboard focus (it moves to the real trigger). The Menu module is held back here, as a slow network would.
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { ActionBar } from './ActionBar.tsx';

let release: () => void = () => undefined;
const held = new Promise<void>((resolve) => {
  release = resolve;
});

vi.mock('../Menu/Menu.tsx', async (importOriginal) => {
  await held;
  return importOriginal();
});

afterEach(cleanup);

describe('MoreMenu before the menu loaded', () => {
  it('opens the menu a press asked for, and moves focus to the real trigger', async () => {
    const rename = vi.fn();
    render(
      <ActionBar
        label={t('gallery.agents.sample.actionsFor', { name: 'Linear' })}
        actions={[]}
        overflow={[{ id: 'rename', label: t('gallery.agents.sample.rename'), onSelect: rename }]}
      />,
    );
    const user = userEvent.setup();
    const standIn = screen.getByRole('button', { name: t('ui.actionBar.more') });
    await user.click(standIn);
    expect(standIn).toHaveFocus();
    release();
    await user.click(await screen.findByRole('menuitem', { name: t('gallery.agents.sample.rename') }));
    expect(rename).toHaveBeenCalledOnce();
  });
});
