/**
 * `?pseudo` (dev and e2e builds only): swaps the copy catalog for the pseudo-locale (src/copy/pseudo.ts) for this
 * page load, so hard-coded text stands out (it lacks the ⟦…⟧ marks) and layouts get ~30% longer copy.
 *
 * main.tsx imports this module for its effect, before the app's modules, so text read at module load
 * (`const LABEL = t(…)`) is pseudo too. Production builds fold `__DEV_SURFACES__` to false and keep nothing.
 */
import { __setCatalogForTests, reportEarlyTabKeys } from '../copy/index.ts';
import { en } from '../copy/en/index.ts';
import { PSEUDO_PARAM, pseudoCatalog } from '../copy/pseudo.ts';

if (__DEV_SURFACES__ && new URLSearchParams(window.location.search).has(PSEUDO_PARAM)) {
  __setCatalogForTests(pseudoCatalog(en));
}

// A tab's key read before its catalog loaded (its manifest's `copy`) is logged as an error in dev and e2e builds:
// the copy module needs the complete catalog to tell it from a misspelled key.
if (__DEV_SURFACES__) reportEarlyTabKeys(en);
