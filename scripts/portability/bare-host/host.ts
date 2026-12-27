/**
 * The bare host (A1.18): the whole "app" a package is mounted in. React and React DOM are the host's; the package
 * arrives as `portability:package` (its entry, resolved by scripts/portability/check.ts) and, when the package
 * names one, its own mount as `portability:mount`. Nothing of the app or its server is here, so anything of
 * theirs that reaches the bundle came through the package (a finding).
 */
import * as pkg from 'portability:package';
import mount from 'portability:mount';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

const root = document.getElementById('root');
if (root === null) throw new Error('bare host: no #root');
mount?.(root);
const probe = document.createElement('div');
document.body.append(probe);
const names = Object.keys(pkg).sort();
flushSync(() => {
  createRoot(probe).render(
    createElement('output', { 'data-portability': 'mounted', 'data-exports': JSON.stringify(names) }),
  );
});
