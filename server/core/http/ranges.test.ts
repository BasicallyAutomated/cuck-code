import { describe, expect, it } from 'vitest';
import { rangeOf } from './ranges.ts';

describe('rangeOf', () => {
  it('answers the whole body without a header, or one it does not understand', () => {
    expect(rangeOf(undefined, 100)).toEqual({ kind: 'whole' });
    expect(rangeOf('items=0-5', 100)).toEqual({ kind: 'whole' });
    expect(rangeOf('bytes=0-5,10-20', 100)).toEqual({ kind: 'whole' });
    expect(rangeOf('bytes=-', 100)).toEqual({ kind: 'whole' });
    expect(rangeOf('bytes=9-3', 100)).toEqual({ kind: 'whole' });
  });
  it('cuts a closed, an open and a suffix range', () => {
    expect(rangeOf('bytes=0-9', 100)).toEqual({ kind: 'partial', start: 0, end: 9 });
    expect(rangeOf('bytes=90-', 100)).toEqual({ kind: 'partial', start: 90, end: 99 });
    expect(rangeOf('bytes=-10', 100)).toEqual({ kind: 'partial', start: 90, end: 99 });
    expect(rangeOf('bytes=-500', 100)).toEqual({ kind: 'partial', start: 0, end: 99 });
  });
  it('clamps an end past the body and refuses a start past it', () => {
    expect(rangeOf('bytes=50-5000', 100)).toEqual({ kind: 'partial', start: 50, end: 99 });
    expect(rangeOf('bytes=100-', 100)).toEqual({ kind: 'unsatisfiable' });
    expect(rangeOf('bytes=-0', 100)).toEqual({ kind: 'unsatisfiable' });
    expect(rangeOf('bytes=0-', 0)).toEqual({ kind: 'unsatisfiable' });
  });
  it('sends the whole body when If-Range names a stale validator', () => {
    expect(rangeOf('bytes=0-9', 100, false)).toEqual({ kind: 'whole' });
  });
});
