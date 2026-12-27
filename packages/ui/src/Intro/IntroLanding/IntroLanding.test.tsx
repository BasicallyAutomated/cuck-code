import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { useIntroHold } from '../IntroSequence/intro-context.ts';
import { IntroSequence } from '../IntroSequence/IntroSequence.tsx';
import { IntroLanding } from './IntroLanding.tsx';

afterEach(cleanup);

const mark = t('gallery.mascot.intro.main');

const landing = (container: HTMLElement) => container.querySelector('[data-ui="intro-landing"]');

describe('IntroLanding', () => {
  it('shows its mark untouched outside an intro', () => {
    const { container } = render(
      <IntroLanding>
        <span>{mark}</span>
      </IntroLanding>,
    );
    expect(screen.getByText(mark)).toBeInTheDocument();
    expect(landing(container)).not.toHaveAttribute('data-state');
  });

  it('waits under the splash and lands once it has gone', () => {
    const view = (ready: boolean) => (
      <IntroSequence ready={ready}>
        <IntroLanding>
          <span>{mark}</span>
        </IntroLanding>
      </IntroSequence>
    );
    const { container, rerender } = render(view(false));
    expect(landing(container)).toHaveAttribute('data-state', 'waiting');
    rerender(view(true));
    expect(landing(container)).toHaveAttribute('data-state', 'waiting');
    fireEvent.animationEnd(container.querySelector('[data-intro-end]') as Element);
    expect(landing(container)).toHaveAttribute('data-state', 'landing');
  });

  it('a mark drawn after ready still lands when its page held the take-off for it', () => {
    function Page({ loaded }: { readonly loaded: boolean }) {
      useIntroHold(!loaded);
      return loaded ? (
        <IntroLanding>
          <span>{mark}</span>
        </IntroLanding>
      ) : null;
    }
    const view = (loaded: boolean) => (
      <IntroSequence ready>
        <Page loaded={loaded} />
      </IntroSequence>
    );
    const { container, rerender } = render(view(false));
    rerender(view(true));
    expect(landing(container)).toHaveAttribute('data-state', 'waiting');
    fireEvent.animationEnd(container.querySelector('[data-intro-end]') as Element);
    expect(landing(container)).toHaveAttribute('data-state', 'landing');
  });

  it('shows at once when the intro is skipped before take-off', () => {
    const { container } = render(
      <IntroSequence ready={false}>
        <IntroLanding>
          <span>{mark}</span>
        </IntroLanding>
      </IntroSequence>,
    );
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(landing(container)).not.toHaveAttribute('data-state');
  });
});
