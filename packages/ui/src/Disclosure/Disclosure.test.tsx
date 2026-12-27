import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Disclosure } from './Disclosure.tsx';

afterEach(cleanup);

const SHOW = t('ui.colorSample.show.other', { count: '2' });
const HIDE = t('ui.colorSample.hide');
const BODY = t('gallery.brandType.specimen');

describe('Disclosure', () => {
  it('toggles a hidden panel, saying which way in its name and aria-expanded', async () => {
    const user = userEvent.setup();
    render(
      <Disclosure showLabel={SHOW} hideLabel={HIDE}>
        {BODY}
      </Disclosure>,
    );
    const toggle = screen.getByRole('button', { name: SHOW });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText(BODY)).not.toBeVisible();
    await user.click(toggle);
    expect(screen.getByRole('button', { name: HIDE })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(BODY)).toBeVisible();
  });

  it('lazy: mounts the content on first open only, then keeps it', async () => {
    const user = userEvent.setup();
    render(
      <Disclosure showLabel={SHOW} hideLabel={HIDE} lazy>
        {BODY}
      </Disclosure>,
    );
    expect(screen.queryByText(BODY)).toBeNull();
    await user.click(screen.getByRole('button', { name: SHOW }));
    expect(screen.getByText(BODY)).toBeVisible();
    await user.click(screen.getByRole('button', { name: HIDE }));
    expect(screen.getByText(BODY)).not.toBeVisible();
  });
});
