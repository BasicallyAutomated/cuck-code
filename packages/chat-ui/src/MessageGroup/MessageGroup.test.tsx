import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { MessageGroupItem } from '@cuckcode/ui/internal/types.ts';
import { groupMessages, startsMessageGroup } from './grouping.ts';
import { MessageGroup } from './MessageGroup.tsx';

afterEach(cleanup);

const at = (minute: number): string => new Date(Date.UTC(2026, 2, 14, 9, minute)).toISOString();
const FIRST: MessageGroupItem = { id: '1', authorId: 'robin', time: at(0) };
const SECOND: MessageGroupItem = { id: '2', authorId: 'robin', time: at(4) };
const THIRD: MessageGroupItem = { id: '3', authorId: 'robin', time: at(10) };
const FOURTH: MessageGroupItem = { id: '4', authorId: 'sam', time: at(11) };
const ITEMS: readonly MessageGroupItem[] = [FIRST, SECOND, THIRD, FOURTH, { id: '5', authorId: 'robin', time: at(12) }];

describe('startsMessageGroup', () => {
  it('starts a group on the first message, a new author, or a gap beyond the window', () => {
    expect(startsMessageGroup(undefined, FIRST)).toBe(true);
    expect(startsMessageGroup(FIRST, SECOND)).toBe(false);
    expect(startsMessageGroup(SECOND, THIRD)).toBe(true);
    expect(startsMessageGroup(SECOND, THIRD, 10)).toBe(false);
    expect(startsMessageGroup(THIRD, FOURTH)).toBe(true);
  });

  it('never joins messages whose time cannot be read or that run backwards', () => {
    expect(startsMessageGroup({ authorId: 'a', time: 'later' }, { authorId: 'a', time: at(1) })).toBe(true);
    expect(startsMessageGroup({ authorId: 'a', time: at(5) }, { authorId: 'a', time: at(1) })).toBe(true);
  });
});

describe('MessageGroup', () => {
  it('groups by author and time and tells each message where it sits', () => {
    expect(groupMessages(ITEMS).map((group) => group.map((item) => item.id))).toEqual([
      ['1', '2'],
      ['3'],
      ['4'],
      ['5'],
    ]);
    render(
      <MessageGroup items={ITEMS}>
        {(item, { groupStart, groupEnd }) => (
          <span data-testid={item.id}>{`${groupStart ? 'start' : ''}-${groupEnd ? 'end' : ''}`}</span>
        )}
      </MessageGroup>,
    );
    expect(screen.getByTestId('1')).toHaveTextContent('start-');
    expect(screen.getByTestId('2')).toHaveTextContent('-end');
    expect(screen.getByTestId('3')).toHaveTextContent('start-end');
  });
});
