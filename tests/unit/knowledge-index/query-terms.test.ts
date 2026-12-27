/**
 * The FTS5 query a search runs (server/features/knowledge-bases/search/query-terms.ts): identifiers split as the index
 * splits them, every term quoted (no FTS5 operator survives from the input), the bases and a system scope ANDed inside
 * the match, any-of vs all-of.
 */
import { describe, expect, it } from 'vitest';
import {
  baseToken,
  identColumn,
  pathColumn,
  systemToken,
} from '../../../server/features/knowledge-bases/index/header.ts';
import {
  ftsQuery,
  identifierWords,
  pathWords,
  queryTerms,
} from '../../../server/features/knowledge-bases/search/query-terms.ts';

describe('query terms', () => {
  it('splits identifiers into parts and their joined form, and drops common words', () => {
    expect(queryTerms('Where is stampCosts defined?')).toEqual(['stampcosts', 'stamp', 'costs', 'defined']);
    expect(queryTerms('the _PacerClock and snake_case')).toEqual(
      expect.arrayContaining(['pacerclock', 'pacer', 'clock', 'snakecase', 'snake', 'case']),
    );
    expect(identColumn('getUserName(x)')).toBe('get user name getusername');
    expect(pathColumn('apps/server/CostTrackingService.ts')).toBe(
      'apps server cost tracking service costtrackingservice ts',
    );
  });

  it('quotes every term, so FTS5 operators in the input are words', () => {
    const query = ftsQuery(queryTerms('NEAR("alpha" OR beta) AND gamma* -delta'), {
      baseIds: ['b1'],
      systems: [],
      match: 'any',
    });
    expect(query).toBe(`("near" OR "alpha" OR "beta" OR "gamma" OR "delta") AND (systems : "${baseToken('b1')}")`);
  });

  it('ANDs the bases and the system scope inside the match: any-of and all-of', () => {
    const any = ftsQuery(['x'], { baseIds: ['b1', 'b2'], systems: ['launchsite', 'plugin:tabletop'], match: 'any' });
    expect(any).toBe(
      `("x") AND (systems : "${baseToken('b1')}" OR systems : "${baseToken('b2')}") AND (systems : "sys_launchsite" OR systems : "sys_plugin_3a_tabletop")`,
    );
    const all = ftsQuery(['x'], { baseIds: ['b1'], systems: ['a', 'b'], match: 'all' });
    expect(all).toBe(`("x") AND (systems : "${baseToken('b1')}") AND systems : "sys_a" AND systems : "sys_b"`);
    // without loss: keys that differ only in a separator or a capital never share a token
    expect(systemToken('plugin:tabletop')).toBe('sys_plugin_3a_tabletop');
    const near = ['a-b', 'a_b', 'a.b', 'a:b', 'A-b', 'ab'].map(systemToken);
    expect(new Set(near).size).toBe(near.length);
    for (const token of near) expect(token).toMatch(/^sys_[a-z0-9_]+$/);
    // a system scope that resolved in one base only: the other base is searched whole
    const byBase = new Map([['b1', ['a', 'b']]]);
    expect(ftsQuery(['x'], { baseIds: ['b1', 'b2'], systems: [], match: 'all', systemsByBase: byBase })).toBe(
      `("x") AND ((systems : "${baseToken('b1')}" AND systems : "sys_a" AND systems : "sys_b") OR (systems : "${baseToken('b2')}"))`,
    );
    expect(ftsQuery([], { baseIds: ['b1'], systems: [], match: 'any' })).toBeNull();
  });

  it('finds identifier and path words for the symbol and path lists', () => {
    expect(identifierWords('how does stampCosts use businessDateString and safe_on?')).toEqual([
      'stampCosts',
      'businessDateString',
      'safe_on',
    ]);
    expect(pathWords('see modules/auth/sessionOffer.ts and CLAUDE.md')).toEqual([
      'modules/auth/sessionOffer.ts',
      'CLAUDE.md',
    ]);
  });
});
