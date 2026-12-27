/** Text an agent names (an excerpt to claim, old text to replace): it must occur exactly once where it looks. */
import type { ClaimRecord, Region } from './claims.ts';
import { lineOf } from './text.ts';
import { CoEditError, type ClaimView } from './types.ts';

export function findOnce(haystack: string, needle: string, where: string): Region {
  // An empty file has no text to name: empty text names it whole (0..0), so its first content can go in.
  if (needle === '' && haystack === '') return { start: 0, end: 0 };
  const at = haystack.indexOf(needle);
  if (needle === '' || at < 0) {
    const hint =
      needle === ''
        ? ' (empty text only names a file that has no text yet; to insert, claim and name the text next to it)'
        : '';
    throw new CoEditError('no_match', `that text is not in ${where}${hint}`);
  }
  if (haystack.slice(at + 1).includes(needle)) throw new CoEditError('ambiguous', `that text occurs twice in ${where}`);
  return { start: at, end: at + needle.length };
}

/** A claim as agents and people read it: its region now, with lines for orientation. */
export function claimViewOf(claim: ClaimRecord, region: Region, text: string): ClaimView {
  return {
    id: claim.id,
    agentId: claim.agentId,
    start: region.start,
    end: region.end,
    startLine: lineOf(text, region.start),
    endLine: lineOf(text, region.end),
    expiresAt: claim.expiresAt,
    note: claim.note,
  };
}
