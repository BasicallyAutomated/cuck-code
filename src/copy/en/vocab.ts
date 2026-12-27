/**
 * The naming-style words (brand/vocabulary.ts is the one data file): each term is `{ cuck, standard }`, read
 * through the style layer (`useStyledT`), never by key alone. Every term has both, a test fails the build otherwise.
 */
// eslint-disable-next-line local/no-path-imports -- the naming-style vocabulary is its own data file, not a brand value ('#brand' does not expose it).
import { VOCABULARY } from '../../../brand/vocabulary.ts';

export const vocab = VOCABULARY;
