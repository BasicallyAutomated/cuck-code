import './kit.ts';
import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';
// The store, not ../../src/copy/index.ts: that one reads config, which a test may mock (vi.mock applies to later imports).
import { registerCopy } from '../../src/copy/english.ts';
import { en } from '../../src/copy/en/index.ts';
import { STORAGE_KEYS } from '../../config/storage-keys.ts';
import { resetDrafts } from '../../src/app/chat-surface/composer/drafts.ts';
import { resetRenderCounts } from '../../src/dev/probes.ts';
import { safeLocalStorage } from '../../src/lib/storage.ts';

// Tests render a tab's pages without its manifest's loaders: the whole English catalog is there, as if every tab's
// catalog had loaded (tests/unit/i18n/lazy-copy.test.ts covers the loading itself).
registerCopy(en);

// jsdom has no layout, so no `scrollIntoView`: a no-op, so code that reveals an element (the waiting card, a frame
// later) does not throw once the test is over.
if (typeof Element !== 'undefined' && typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = () => undefined;
}

/**
 * How long RTL's async utilities (`findBy*`, `waitFor`) wait for their condition. The library default (1 s)
 * assumes an idle machine; the host runs several test lanes and agents at once, and under that load a page's
 * error or populated state (render → query → mock API → re-render) took longer than 1 s now and then, failing
 * `findBy` in the page-state and error-boundary tests at random. A longer wait changes nothing for a passing
 * test (the utilities return as soon as the condition holds) and nothing about what is asserted; a real miss
 * still fails, with RTL's DOM dump, well inside the per-test budget (IN_PROCESS_TEST_TIMEOUT_MS, 20 s, in
 * vitest.config.ts). So no call needs a `{ timeout }` of its own.
 */
// The same 5 s as `expect.poll` (IN_PROCESS_WAIT_TIMEOUT_MS in vitest.config.ts).
configure({ asyncUtilTimeout: 5_000 });

// Render-probe counters are module-global; start every test from zero so counts never leak across tests.
afterEach(() => {
  resetRenderCounts();
});

// The one draft store (every chat composer's unsent words) is module-global and kept on the device: every test starts
// with no drafts, so words typed in one test never show in the next one's composer.
beforeEach(() => {
  safeLocalStorage.remove(STORAGE_KEYS.agentDrafts);
  resetDrafts();
});
