/**
 * Which pages a Pagination shows: the first and last page, `siblings` pages each side of the current one, and a
 * gap marker where pages are skipped. A gap never stands for a single page (that page is shown instead), so the
 * number of entries stays the same as the current page moves: 2 × siblings + 5 once there are enough pages.
 */
export type PageEntry = number | 'gap-start' | 'gap-end';

const range = (from: number, to: number): number[] =>
  to < from ? [] : Array.from({ length: to - from + 1 }, (_, index) => from + index);

export function pageRange(page: number, count: number, siblings: number): PageEntry[] {
  const width = Math.max(0, Math.floor(siblings));
  if (count <= width * 2 + 5) return range(1, count);
  const start = Math.max(Math.min(page - width, count - width * 2 - 2), 3);
  const end = Math.min(Math.max(page + width, width * 2 + 3), count - 2);
  return [1, start > 3 ? 'gap-start' : 2, ...range(start, end), end < count - 2 ? 'gap-end' : count - 1, count];
}
