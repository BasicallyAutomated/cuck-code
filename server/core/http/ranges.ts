/**
 * HTTP `Range` for a bytes route (./routes.ts › `bytes`): one `bytes=a-b`, `bytes=a-` or `bytes=-n` range of a
 * body `total` bytes long (RFC 9110 §14). Several ranges, another unit, or a malformed header answer the whole body
 * (the spec lets a server ignore a `Range` it does not understand); a range that starts past the end is
 * `unsatisfiable` (416). `honour` is false when `If-Range` names a stale validator: the whole body again.
 */
export type RangeAnswer =
  | { readonly kind: 'whole' }
  | { readonly kind: 'partial'; readonly start: number; readonly end: number }
  | { readonly kind: 'unsatisfiable' };

const WHOLE: RangeAnswer = { kind: 'whole' };
const SPEC = /^bytes=(\d*)-(\d*)$/;

export function rangeOf(header: string | undefined, total: number, honour = true): RangeAnswer {
  if (header === undefined || !honour) return WHOLE;
  const match = SPEC.exec(header.trim());
  if (match === null) return WHOLE;
  const [, from = '', to = ''] = match;
  if (from === '' && to === '') return WHOLE;
  if (from === '') {
    // A suffix: the last `n` bytes.
    const n = Number(to);
    if (n === 0 || total === 0) return { kind: 'unsatisfiable' };
    return { kind: 'partial', start: Math.max(0, total - n), end: total - 1 };
  }
  const start = Number(from);
  if (start >= total) return { kind: 'unsatisfiable' };
  const end = to === '' ? total - 1 : Math.min(Number(to), total - 1);
  if (end < start) return WHOLE;
  return { kind: 'partial', start, end };
}
