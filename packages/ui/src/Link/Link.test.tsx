import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { UiHost } from '../types.ts';
import { UiHostContext } from '../UiProvider/host.ts';
import { Link } from './Link.tsx';

afterEach(cleanup);

const text = t('gallery.navigation.external');
const newTab = t('ui.link.external');

function hostSpy() {
  const host = {
    openExternal: vi.fn<UiHost['openExternal']>(() => Promise.resolve(true)),
    copyText: vi.fn<UiHost['copyText']>(() => Promise.resolve(true)),
  };
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <UiHostContext value={host}>{children}</UiHostContext>
  );
  return { host, wrapper };
}

describe('Link (external)', () => {
  it('opens an allowlisted URL in a new tab, without opener or referrer, and says so', () => {
    render(
      <Link to="https://example.com/guide" external>
        {text}
      </Link>,
    );
    const link = screen.getByRole('link', { name: `${text}${newTab}` });
    expect(link).toHaveAttribute('href', 'https://example.com/guide');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link.querySelector('svg')).not.toBeNull();
  });

  it('renders a refused URL as plain text that claims no new tab (no icon, no hidden hint)', () => {
    const { container } = render(
      <Link to="javascript:alert(1)" external>
        {text}
      </Link>,
    );
    expect(screen.queryByRole('link')).toBeNull();
    expect(container).toHaveTextContent(text);
    expect(container).not.toHaveTextContent(newTab);
    expect(container.querySelector('svg')).toBeNull();
    expect(container.querySelector('[href]')).toBeNull();
  });

  it("applies the platform's policy: embedded credentials are refused, not just the scheme checked", () => {
    const { container } = render(
      <Link to="https://bank.example:pw@evil.example/login" external>
        {text}
      </Link>,
    );
    expect(screen.queryByRole('link')).toBeNull();
    expect(container.querySelector('[href]')).toBeNull();
  });

  it('a mailto link is reduced (no cc/bcc), opens no tab and makes no new-tab claim', () => {
    const { container } = render(
      <Link to="mailto:a@example.com?subject=Hi&bcc=x@example.com&body=Yo" external>
        {text}
      </Link>,
    );
    const link = screen.getByRole('link', { name: text });
    expect(link).toHaveAttribute('href', 'mailto:a@example.com?subject=Hi&body=Yo');
    expect(link).not.toHaveAttribute('target');
    expect(link).not.toHaveAttribute('rel');
    expect(container).not.toHaveTextContent(newTab);
    expect(link.querySelector('svg')).toBeNull();
  });

  it('a primary click or Enter opens through the platform host, not the browser', async () => {
    const user = userEvent.setup();
    const { host, wrapper } = hostSpy();
    render(
      <>
        <Link to="https://example.com/guide" external>
          {text}
        </Link>
        <Link to="mailto:a@example.com?cc=x@example.com" external>
          {newTab}
        </Link>
      </>,
      { wrapper },
    );
    const web = screen.getByRole('link', { name: `${text}${newTab}` });
    const mail = screen.getByRole('link', { name: newTab });
    // fireEvent returns false when the default (browser navigation / new tab) was prevented.
    expect(fireEvent.click(web, { button: 0 })).toBe(false);
    expect(host.openExternal).toHaveBeenLastCalledWith('https://example.com/guide');
    expect(fireEvent.click(mail, { button: 0 })).toBe(false);
    expect(host.openExternal).toHaveBeenLastCalledWith('mailto:a@example.com');
    web.focus();
    await user.keyboard('{Enter}');
    expect(host.openExternal).toHaveBeenCalledTimes(3);
  });

  it('modified clicks stay native (new tab / window from the real href)', () => {
    const { host, wrapper } = hostSpy();
    render(
      <Link to="https://example.com/guide" external>
        {text}
      </Link>,
      { wrapper },
    );
    const link = screen.getByRole('link', { name: `${text}${newTab}` });
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }]) {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...modifier });
      link.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(host.openExternal).not.toHaveBeenCalled();
  });
});
