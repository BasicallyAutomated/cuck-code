import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { VersionList } from './VersionList.tsx';

afterEach(cleanup);

const VERSIONS = [
  { version: 3, createdAt: '2026-10-15T10:00:00.000Z', author: 'user', restoredFrom: 1 },
  { version: 2, createdAt: '2026-10-14T10:00:00.000Z', author: 'assistant', summary: 'Added a chart' },
  { version: 1, createdAt: '2026-10-13T10:00:00.000Z', author: 'assistant' },
] as const;

describe('VersionList', () => {
  it('lists versions with who made them, a summary, the restore origin, and Current on the one in use', () => {
    render(<VersionList label={t('ui.versionList.restore')} versions={VERSIONS} current={3} onRestore={vi.fn()} />);
    // The rows (each row's facts are a list of their own).
    const items = [...screen.getByRole('list', { name: t('ui.versionList.restore') }).children] as HTMLElement[];
    expect(items[0]).toHaveTextContent(t('ui.versionList.current'));
    expect(items[0]).toHaveTextContent(t('ui.versionList.restoredFrom', { version: 1 }));
    expect(items[1]).toHaveTextContent('Added a chart');
    expect(items[1]).toHaveTextContent(t('ui.versionList.author.assistant'));
    expect(within(items[0] ?? document.body).queryByRole('button')).toBeNull();
  });

  it('Restore names its version and calls back; none in a read-only list', async () => {
    const onRestore = vi.fn();
    const { rerender } = render(
      <VersionList label={t('ui.versionList.restore')} versions={VERSIONS} current={3} onRestore={onRestore} />,
    );
    const buttons = screen.getAllByRole('button', { name: t('ui.versionList.restore') });
    expect(buttons[0]).toHaveAccessibleDescription(t('ui.versionList.version', { version: 2 }));
    await userEvent.click(buttons[1] ?? document.body);
    expect(onRestore).toHaveBeenCalledWith(1);
    rerender(<VersionList label={t('ui.versionList.restore')} versions={VERSIONS} current={3} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
