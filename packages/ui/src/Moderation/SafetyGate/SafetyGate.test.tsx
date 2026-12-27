import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { SafetyActionName } from '../../types.ts';
import { SafetyGate } from './SafetyGate.tsx';

afterEach(cleanup);

const TEXT = () => t('gallery.moderation.samples.replyText');
const gate = (action: SafetyActionName) =>
  render(
    <SafetyGate action={action} categories={[t('gallery.moderation.samples.violence')]}>
      <p>{TEXT()}</p>
    </SafetyGate>,
  );

describe('SafetyGate', () => {
  it('none: the content as it is', () => {
    gate('none');
    expect(screen.getByText(TEXT())).toBeVisible();
    expect(screen.queryByText(t('ui.safety.warn.title'))).toBeNull();
  });

  it('warn: the banner over readable content', () => {
    gate('warn');
    expect(screen.getByText(t('ui.safety.warn.title'))).toBeInTheDocument();
    expect(screen.getByText(TEXT()).closest('[aria-hidden="true"]')).toBeNull();
  });

  it('blur: the cover, the content hidden from assistive technology', () => {
    gate('blur');
    expect(screen.getByText(t('ui.safety.blur.notice'))).toBeInTheDocument();
    expect(screen.getByText(TEXT()).closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('withhold: the notice and never the content', () => {
    gate('withhold');
    expect(screen.getByText(t('ui.safety.withheld.title'))).toBeInTheDocument();
    expect(screen.queryByText(TEXT())).toBeNull();
  });
});
