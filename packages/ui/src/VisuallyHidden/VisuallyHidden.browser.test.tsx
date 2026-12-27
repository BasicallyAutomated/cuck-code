/**
 * The shared visually-hidden box in a real engine (jsdom has no layout): it is clipped and still in the
 * accessibility tree, and it NEVER extends scrollable overflow:
 *  - not the document's: the announcer is rendered after the 100dvh app frame (its 1em box used to hang below
 *    the viewport, so the whole app scrolled by 1em under the wheel), and hidden text deep inside a scroller
 *    that is not positioned has the root as containing block (it used to extend the document to its place in
 *    the scrolled content — the dev gallery's document scrolled by thousands of pixels);
 *  - not a positioned scroller's, at a line end or after the last block, in either writing direction.
 */
import 'virtual:brand-tokens.css';
import '../styles/index.css';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../src/copy/index.ts';
import { AnnouncerRegion } from '../Announcer/Announcer.tsx';
import { Heading } from '../Heading/Heading.tsx';
import { VisuallyHidden } from './VisuallyHidden.tsx';

const created: HTMLElement[] = [];

afterEach(async () => {
  await cleanup();
  for (const element of created.splice(0)) element.remove();
});

interface Scroller {
  readonly frame: HTMLElement;
  /** Mid-scroller, right after a filler as wide as the frame: content here sits at the inline end of a line. */
  readonly lineEnd: HTMLElement;
  /** After content as tall as the frame: content here sits at the block end. */
  readonly blockEnd: HTMLElement;
}

/** A plain block of the given size (CSSOM writes: test scaffolding, not app styling). */
function box(tag: 'div' | 'span', inlineSize: string, blockSize: string): HTMLElement {
  const element = document.createElement(tag);
  const display = tag === 'span' ? 'inline-block' : 'block';
  Object.assign(element.style, { display, inlineSize, blockSize, verticalAlign: 'top' });
  return element;
}

/**
 * A 240×160 scroller exactly filled by its content, so any overflow comes from what is added after it. The
 * full-width line sits mid-scroller: a box hanging past a line at the very top would lie in the negative
 * block space, which no engine counts, and hide an inline overflow. Positioned, so it is the hidden box's
 * containing block (an unpositioned scroller is covered by the document test).
 */
function scroller(direction: 'ltr' | 'rtl'): Scroller {
  const frame = document.createElement('div');
  frame.dir = direction;
  Object.assign(frame.style, { position: 'relative', inlineSize: '240px', blockSize: '160px', overflow: 'auto' });
  const line = document.createElement('div');
  line.style.whiteSpace = 'nowrap';
  const lineEnd = document.createElement('span');
  line.append(box('span', '240px', '40px'), lineEnd);
  const blockEnd = document.createElement('div');
  frame.append(box('div', '240px', '80px'), line, box('div', '240px', '40px'), blockEnd);
  document.body.append(frame);
  created.push(frame);
  return { frame, lineEnd, blockEnd };
}

/** The document's scrollable overflow beyond the viewport, per axis. */
function documentOverflow(): { readonly block: number; readonly inline: number } {
  const root = document.scrollingElement ?? document.documentElement;
  return { block: root.scrollHeight - root.clientHeight, inline: root.scrollWidth - root.clientWidth };
}

const label = t('gallery.lists.listLabel');

describe('visually hidden', () => {
  it('after a full-height frame, the announcer leaves the document unscrollable', async () => {
    const frame = box('div', '100%', '100dvh');
    frame.style.overflow = 'hidden';
    document.body.append(frame);
    created.push(frame);
    expect(documentOverflow()).toEqual({ block: 0, inline: 0 });
    const screen = await render(<AnnouncerRegion />);
    expect(screen.container.querySelector('[data-ui="announcer"]')).not.toBeNull();
    expect(documentOverflow()).toEqual({ block: 0, inline: 0 });
  });

  it('hidden text deep inside a scroller that is not positioned leaves the document unscrollable', async () => {
    const frame = document.createElement('div');
    Object.assign(frame.style, { inlineSize: '240px', blockSize: '160px', overflow: 'auto' });
    const end = document.createElement('div');
    frame.append(box('div', '240px', '4000px'), end);
    document.body.append(frame);
    created.push(frame);
    expect(documentOverflow()).toEqual({ block: 0, inline: 0 });
    await render(<VisuallyHidden>{label}</VisuallyHidden>, { container: end });
    expect(documentOverflow()).toEqual({ block: 0, inline: 0 });
  });

  for (const direction of ['ltr', 'rtl'] as const) {
    it(`never extends a scroller's overflow, block or inline (${direction})`, async () => {
      const { frame, lineEnd, blockEnd } = scroller(direction);
      expect(frame.scrollHeight).toBe(frame.clientHeight);
      expect(frame.scrollWidth).toBe(frame.clientWidth);
      await render(<VisuallyHidden>{label}</VisuallyHidden>, { container: lineEnd });
      await render(
        <>
          <VisuallyHidden as="div">{label}</VisuallyHidden>
          <AnnouncerRegion />
        </>,
        { container: blockEnd },
      );
      expect(frame.scrollHeight).toBe(frame.clientHeight);
      expect(frame.scrollWidth).toBe(frame.clientWidth);
    });
  }

  it('is clipped to nothing on screen yet keeps its accessible text', async () => {
    const screen = await render(
      <Heading level={2}>
        <VisuallyHidden>{label}</VisuallyHidden>
      </Heading>,
    );
    await expect.element(screen.getByRole('heading', { name: label })).toBeInTheDocument();
    const hidden = screen.container.querySelector('h2 > span');
    if (hidden === null) throw new Error('hidden text missing');
    const style = getComputedStyle(hidden);
    expect(style.position).toBe('absolute');
    expect(style.clipPath).toBe('inset(50%)');
  });
});
