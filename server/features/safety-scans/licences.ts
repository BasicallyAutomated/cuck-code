/**
 * Licence classes (A4b.8) from an SPDX expression, with the repo's own licence policy as the permissive list
 * (config/licenses.ts SHIPPED_ALLOW: one definition). `A OR B` is the most permissive alternative (the user may pick
 * it), `A AND B` the most restrictive part. Nothing declared, or a licence this file does not know, is `unknown`:
 * never assumed permissive.
 */
import { SHIPPED_ALLOW } from '../../../config/licenses.ts';
import type { LicenceClass } from '../../../src/api/contract/index.ts';

const PERMISSIVE: ReadonlySet<string> = new Set<string>(SHIPPED_ALLOW);
const NETWORK = /^(AGPL-|SSPL-|OSL-|RPL-)/;
const STRONG = /^(GPL-|EUPL-|CC-BY-SA-|CC-BY-NC)/;
const WEAK = /^(LGPL-|MPL-|EPL-|CDDL-|CPL-|MS-RL|CC-BY-[34]\.0$|Artistic-)/;

/** Least restrictive first; `unknown` sorts last so an OR never prefers it over a known alternative. */
const RANK: Readonly<Record<LicenceClass, number>> = {
  permissive: 0,
  'weak-copyleft': 1,
  'strong-copyleft': 2,
  'network-copyleft': 3,
  unknown: 4,
};

function classOfId(id: string): LicenceClass {
  const plain = id.trim().replace(/\+$/, '');
  if (PERMISSIVE.has(plain)) return 'permissive';
  if (NETWORK.test(plain)) return 'network-copyleft';
  if (STRONG.test(plain)) return 'strong-copyleft';
  if (WEAK.test(plain)) return 'weak-copyleft';
  return 'unknown';
}

/** The class of a declared licence (SPDX expression), or `unknown` when none is declared. */
export function licenceClassOf(expression: string | null | undefined): LicenceClass {
  if (expression === null || expression === undefined || expression.trim() === '') return 'unknown';
  const text = expression.replace(/[()]/g, ' ').trim();
  const alternatives = text.split(/\s+OR\s+/i).map((part) => {
    const parts = part.split(/\s+AND\s+/i).map((each) => classOfId(each.split(/\s+WITH\s+/i)[0] ?? each));
    // AND: every part applies; an unknown part makes the whole unknown.
    return parts.reduce<LicenceClass>((worst, each) => (RANK[each] > RANK[worst] ? each : worst), 'permissive');
  });
  return alternatives.reduce<LicenceClass>((best, each) => (RANK[each] < RANK[best] ? each : best), 'unknown');
}
