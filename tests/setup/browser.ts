/** Browser-mode setup (real engines). */
import 'virtual:brand-tokens.css';
import '@cuckcode/ui/theme/default.css';
import './kit.ts';
import { afterEach, beforeEach } from 'vitest';
// The store, not ../../src/copy/index.ts: that one reads config, which a test may mock (vi.mock applies to later imports).
import { registerCopy } from '../../src/copy/english.ts';
import { en } from '../../src/copy/en/index.ts';
import { STORAGE_KEYS } from '../../config/storage-keys.ts';
import { resetDrafts } from '../../src/app/chat-surface/composer/drafts.ts';
import { resetRenderCounts } from '../../src/dev/probes.ts';
import { safeLocalStorage } from '../../src/lib/storage.ts';

// Components render without their tab's manifest loaders: the whole English catalog is there.
registerCopy(en);

// Render-probe counters are module-global; start every test from zero so counts never leak across tests.
afterEach(() => {
  resetRenderCounts();
});

// Every test starts with keyboard focus in its own document. A test file runs in a frame of the runner's page, and
// Firefox's first Tab from outside that frame focuses the <iframe> itself (the frame's document stays on <body>),
// where Chromium and WebKit move straight to the frame's first control: a test that starts with Tab was left on
// <body> whenever the runner's page held focus when it began.
beforeEach(() => {
  if (!document.hasFocus()) window.focus();
});

// The one draft store (every chat composer's unsent words) is module-global and kept on the device: every test starts
// with no drafts, so words typed in one test never show in the next one's composer.
beforeEach(() => {
  safeLocalStorage.remove(STORAGE_KEYS.agentDrafts);
  resetDrafts();
});
