import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Button } from '../Button/Button.tsx';
import { BlockingScreen } from './BlockingScreen.tsx';
import styles from './BlockingScreen.module.css';

afterEach(cleanup);

const title = t('gallery.feedback.blockingScreen.title');

describe('BlockingScreen', () => {
  it('as a screen: the main landmark, its h1 focused on arrival', () => {
    render(<BlockingScreen title={title} description={t('gallery.feedback.blockingScreen.description')} />);
    expect(screen.getByRole('main')).toBeInTheDocument();
    const heading = screen.getByRole('heading', { level: 1, name: title });
    expect(heading).toHaveFocus();
    expect(screen.getByText(t('gallery.feedback.blockingScreen.description'))).toBeInTheDocument();
  });

  it('its title’s focus on a first load is quiet (marked: no ring), and the mark goes when focus leaves', async () => {
    const user = userEvent.setup();
    render(
      <BlockingScreen
        title={title}
        action={{ label: t('gallery.feedback.blockingScreen.action'), onClick: vi.fn() }}
      />,
    );
    const heading = screen.getByRole('heading', { level: 1, name: title });
    expect(heading).toHaveFocus();
    expect(heading).toHaveAttribute('data-quiet-focus');
    await user.tab();
    expect(screen.getByRole('button', { name: t('gallery.feedback.blockingScreen.action') })).toHaveFocus();
    expect(heading).not.toHaveAttribute('data-quiet-focus');
  });

  it('after keyboard use (what had focus showed its ring) its title’s focus shows the ring: no quiet mark', () => {
    const before = <Button variant="secondary">{t('gallery.feedback.blockingScreen.secondary')}</Button>;
    // The same tree with the screen added: the button stays (and keeps its focus) while the screen arrives.
    const { rerender } = render(
      <>
        {before}
        {null}
      </>,
    );
    // Focused from the keyboard: it shows its ring (jsdom's :focus-visible keeps state across a file's tests, so the
    // ring is stated here rather than driven).
    const button = screen.getByRole('button');
    button.focus();
    const matches = button.matches.bind(button);
    vi.spyOn(button, 'matches').mockImplementation((selector) => selector === ':focus-visible' || matches(selector));
    rerender(
      <>
        {before}
        <BlockingScreen title={title} />
      </>,
    );
    const heading = screen.getByRole('heading', { level: 1, name: title });
    expect(heading).toHaveFocus();
    expect(heading).not.toHaveAttribute('data-quiet-focus');
  });

  it('size: the message measure by default, the wide one with lg', () => {
    const { rerender } = render(<BlockingScreen title={title} />);
    expect(screen.getByRole('main')).not.toHaveClass(styles['lg'] ?? 'lg');
    rerender(<BlockingScreen title={title} size="lg" />);
    expect(screen.getByRole('main')).toHaveClass(styles['lg'] ?? 'lg');
  });

  it('inline: a named section, no main, focus left alone', () => {
    render(<BlockingScreen presentation="inline" title={title} />);
    expect(screen.queryByRole('main')).toBeNull();
    expect(screen.getByRole('region', { name: title })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: title })).not.toHaveFocus();
  });

  it('runs its actions; a loading one refuses presses', async () => {
    const user = userEvent.setup();
    const primary = vi.fn();
    const secondary = vi.fn();
    render(
      <BlockingScreen
        title={title}
        action={{ label: t('gallery.feedback.blockingScreen.action'), onClick: primary }}
        secondaryAction={{ label: t('gallery.feedback.blockingScreen.secondary'), onClick: secondary, loading: true }}
      />,
    );
    await user.click(screen.getByRole('button', { name: t('gallery.feedback.blockingScreen.action') }));
    expect(primary).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: new RegExp(t('gallery.feedback.blockingScreen.secondary')) }));
    expect(secondary).not.toHaveBeenCalled();
  });
});
