/** Helpers for drawing people in the chat kit. */
import { LOCALE } from '../strings/locale.ts';

/** The first letter of a display name, for an avatar without a picture (whole graphemes: an emoji stays whole). */
export function initialsOf(name: string): string {
  const segmenter = new Intl.Segmenter(LOCALE, { granularity: 'grapheme' });
  for (const { segment } of segmenter.segment(name.trim())) return segment.toLocaleUpperCase(LOCALE);
  return '';
}
