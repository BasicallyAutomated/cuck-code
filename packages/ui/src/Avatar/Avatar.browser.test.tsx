/**
 * The presence mark in a real engine (jsdom has no layout): it stays inside the avatar's own box at every size, in
 * both writing directions, and the box is the size of the plain avatar's. It used to overhang the box, so a dense
 * row or a scroller clipped or spilled it (the e2e reflow check flagged it, and lists moved presence beside names).
 */
import 'virtual:brand-tokens.css';
import '../styles/index.css';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../src/copy/index.ts';
import type { ControlSize } from '../types.ts';
import { Avatar } from './Avatar.tsx';

afterEach(async () => {
  await cleanup();
  document.documentElement.dir = '';
});

const label = t('gallery.chatKit.people.robin');

describe('Avatar presence mark', () => {
  for (const dir of ['ltr', 'rtl'] as const) {
    for (const size of ['sm', 'md', 'lg'] as const satisfies readonly ControlSize[]) {
      it(`stays inside the avatar's box (${size}, ${dir})`, async () => {
        document.documentElement.dir = dir;
        const screen = await render(
          <div style={{ display: 'flex', gap: '8px', alignItems: 'start' }}>
            <Avatar label={label} initials="RA" size={size} presence="away" />
            <Avatar label={label} initials="RA" size={size} />
          </div>,
        );
        const [withMark, plain] = screen.container.querySelectorAll<HTMLElement>('[data-ui="avatar"]');
        if (!withMark || !plain) throw new Error('avatars missing');
        const box = withMark.getBoundingClientRect();
        const plainBox = plain.getBoundingClientRect();
        expect([box.width, box.height]).toEqual([plainBox.width, plainBox.height]);
        for (const part of withMark.querySelectorAll('*')) {
          const rect = part.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) continue;
          expect(rect.left).toBeGreaterThanOrEqual(box.left - 0.5);
          expect(rect.top).toBeGreaterThanOrEqual(box.top - 0.5);
          expect(rect.right).toBeLessThanOrEqual(box.right + 0.5);
          expect(rect.bottom).toBeLessThanOrEqual(box.bottom + 0.5);
        }
      });
    }
  }
});
