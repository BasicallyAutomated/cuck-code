/**
 * Spot illustration art on a 96-unit square, drawn by Illustration with the icon pen (non-scaling strokes): the mark
 * (the tag eye) watching over simple tonal geometry. Lines are the text ink, further back at lower opacity; a tonal
 * shape is a flat fill of the ink at a low opacity, never a line; the one accent is the eye's iris, the red thread.
 * Brand art: a rebrand redraws these.
 */
import type { IllustrationName } from '../types.ts';

export interface SpotPath {
  readonly d: string;
  /** Opacity for what sits further back (a lid, a second row). */
  readonly depth?: 0.7 | 0.45;
  /** A tonal shape: filled with the ink at a low opacity, no stroke. */
  readonly tone?: true;
  /** Drawn (and filled) in the red thread: one element per spot, the eye's iris. */
  readonly accent?: true;
}

const round = (value: number): string => String(Math.round(value * 100) / 100);

/** One SVG path command: its letter, then its numbers. */
type PathCommand = readonly [command: string, ...values: readonly number[]];

/** Path data from commands, numbers rounded and space-separated (`M1 2L3 4`). */
const pathData = (commands: readonly PathCommand[]): string =>
  commands.map(([command, ...values]) => command + values.map(round).join(' ')).join('');

/**
 * The tag eye at (cx, cy), `scale` times the mark's 24-unit drawing: the < and > corners in ink, the iris in the
 * thread (no lids since 2026-11-20, owner). Proportions are the mark's own (brand/assets/logo.svg).
 */
function eye(cx: number, cy: number, scale: number): readonly SpotPath[] {
  const x = (unit: number): number => cx + (unit - 12) * scale;
  const y = (unit: number): number => cy + (unit - 12) * scale;
  const iris = 2.6 * scale;
  return [
    {
      d: pathData([
        ['M', x(8), y(6.5)],
        ['L', x(2.5), y(12)],
        ['L', x(8), y(17.5)],
        ['M', x(16), y(6.5)],
        ['L', x(21.5), y(12)],
        ['L', x(16), y(17.5)],
      ]),
    },
    {
      d: pathData([
        ['M', cx - iris, cy],
        ['a', iris, iris, 0, 1, 0, iris * 2, 0],
        ['a', iris, iris, 0, 1, 0, -iris * 2, 0],
      ]),
      accent: true,
    },
  ];
}

export const SPOTS: Readonly<Record<IllustrationName, readonly SpotPath[]>> = {
  /** Nothing here yet: the eye over an empty tray. */
  empty: [...eye(48, 34, 2.2), { d: 'M18 58h60v22H18z', tone: true }],
  /** Nothing found: the eye over two result rows, the second fainter and shorter. */
  noResults: [
    ...eye(48, 30, 2.2),
    { d: 'M18 54h60v9H18z', tone: true },
    { d: 'M18 69h38v9H18z', tone: true, depth: 0.7 },
  ],
  /** No connection: the eye over two machines whose link is broken in the middle. */
  offline: [
    ...eye(48, 30, 2.2),
    { d: 'M10 60h24v18H10zM62 60h24v18H62z', tone: true },
    { d: 'M34 69h7M55 69h7', depth: 0.7 },
  ],
  /** A first visit: the eye over a fresh sheet with its first two lines. */
  welcome: [...eye(48, 30, 2.2), { d: 'M18 54h60v28H18z', tone: true }, { d: 'M27 63h34M27 72h20', depth: 0.7 }],
};
