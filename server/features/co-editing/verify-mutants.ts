/**
 * verify-co-editing's mutants (./verify-co-editing.ts): each swaps exactly one rule for a wrong one, and the check it
 * names must FAIL with it.
 */
import type { AnchorStrategy } from './claims.ts';
import type { SharedPathCheck } from './guard.ts';
import type { Broadcast } from './shared-file.ts';
import type { admit } from './sharing-policy.ts';
import type { WorldOptions } from './verify-world.ts';

/** Line numbers, not characters: a region remembers its lines and never moves. */
const LINE_ANCHORS: AnchorStrategy = {
  name: 'lines',
  anchor: (text, region) => ({
    kind: 'lines',
    a: text.slice(0, region.start).split('\n').length,
    b: text.slice(0, region.end).split('\n').length,
  }),
  move: (anchored) => anchored,
  resolve(anchored, text) {
    const lines = text.split('\n');
    const start = lines.slice(0, anchored.a - 1).join('\n').length + (anchored.a > 1 ? 1 : 0);
    const end = lines.slice(0, anchored.b).join('\n').length;
    return { start, end };
  },
};
const ONLY_THE_EDITOR: Broadcast = (event, participants, actor) =>
  event.kind === 'checked' && actor !== null ? [actor] : participants;
const PASS_THROUGH: (service: unknown) => SharedPathCheck = () => ({ isShared: () => false, sharedPaths: () => [] });
const NO_CAP: typeof admit = () => ({ ok: true });

export const MUTANTS: readonly { readonly name: string; readonly check: string; readonly options: WorldOptions }[] = [
  { name: 'line-number anchoring', check: 'anchor', options: { service: { strategy: LINE_ANCHORS } } },
  { name: 'claims that never expire', check: 'expiry', options: { service: { isExpired: () => false } } },
  {
    name: 'results shown only to the editing agent',
    check: 'checksForAll',
    options: { service: { broadcast: ONLY_THE_EDITOR } },
  },
  { name: 'a bypassing disk write', check: 'sharedOnly', options: { guard: PASS_THROUGH } },
  { name: 'no cap on agents per file', check: 'supervisor', options: { service: { admit: NO_CAP } } },
];
