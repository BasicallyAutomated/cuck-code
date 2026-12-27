/**
 * The tag eye, drawn live: one drawing for the logo and the watcher, shared by TagEye (the mark beside a reply),
 * Watcher and SwellIndicator, so the app shows one eye.
 *
 * At rest it is the logo (`<•>`): brand/assets/logo.svg's own shapes, in the theme's inks (the tags in the line ink,
 * the iris in the red thread; or one ink for a signature). Watching, it morphs into the eye: the `<` turns a quarter
 * to the right and settles over the iris as the upper lid, the `>` turns a quarter the other way, goes under it and
 * flattens into a straight line, and the iris is the pupil, looking around and blinking. Stopping morphs it back.
 * Each tag is two strokes from its corner, so a tag can open or flatten about that corner. Colours never change
 * between the two. The motion: ./art.module.css. Decorative: the caller names the state.
 */
import { cx } from '../lib/cx.ts';
import styles from './art.module.css';

/** The inks: `brand` the logo's own (line ink and red iris); `accent` or `ink` (muted) one ink for the whole mark. */
export type TagEyeInk = 'brand' | 'accent' | 'ink';

export interface TagEyeArtProps {
  /** The caller's size class (the art fills its box). */
  readonly className?: string | undefined;
  /** The `data-ui` stamp of the component drawing it. */
  readonly 'data-ui': string;
  /** The eye open and looking (something works for the person); false: the logo at rest. */
  readonly watching: boolean;
  /** `loop` watches until it stops; `once` looks around a single time and rests; `still` swaps states without motion. */
  readonly motion?: 'loop' | 'once' | 'still' | undefined;
  readonly ink?: TagEyeInk | undefined;
  /** False: first drawn watching, the eye is open at once (it was watching before it was drawn). Default true. */
  readonly opens?: boolean | undefined;
}

export function TagEyeArt({
  className,
  'data-ui': ui,
  watching,
  motion = 'loop',
  ink = 'brand',
  opens = true,
}: TagEyeArtProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={cx(styles['art'], className)}
      data-ui={ui}
      data-state={watching ? 'watching' : 'rest'}
      data-motion={motion}
      data-ink={ink}
      {...(opens ? {} : { 'data-open': 'shown' })}
      aria-hidden="true"
      focusable="false"
    >
      {/* The `<`: its upper and lower stroke, from the corner. Watching: the upper lid. */}
      <path className={cx(styles['upper'], styles['a'])} d="M2.5 12 8 6.5" />
      <path className={cx(styles['upper'], styles['b'])} d="M2.5 12 8 17.5" />
      {/* The `>`: the same. Watching: the line under the pupil. */}
      <path className={cx(styles['lower'], styles['a'])} d="M21.5 12 16 6.5" />
      <path className={cx(styles['lower'], styles['b'])} d="M21.5 12 16 17.5" />
      {/* Last, so it stays on top while the tags pass it. */}
      <circle className={styles['iris']} cx="12" cy="12" r="2.6" />
    </svg>
  );
}
