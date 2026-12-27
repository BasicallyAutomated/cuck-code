/**
 * SearchResults — a project search's matches grouped by file, on VirtualTree: each file (FileLabel and its match
 * count) with its matches under it, one row per match (the line number, then the line with each match highlighted).
 * Files start expanded; Enter, Space or a click on a match opens it (`onOpen`), on a file toggles it. Each match row
 * reads "Line 12, …the line…". The highlight re-finds the query in the line the way the server matched it (text or
 * a regular expression, with or without case); a pattern the browser cannot compile highlights nothing.
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { t } from '../../adapters/strings.ts';
import type { CodeSearchMatch, SearchResultsProps } from '../../types.ts';
import { CountBadge } from '../../CountBadge/CountBadge.tsx';
import { formatCount, pluralForm } from '../../lib/count.ts';
import hidden from '../../primitives/visually-hidden.module.css';
import { Text } from '../../Text/Text.tsx';
import { FileLabel } from '../FileLabel/FileLabel.tsx';
import { VirtualTree } from '../VirtualTree/VirtualTree.tsx';
import { matchRanges } from './match-ranges.ts';
import styles from './SearchResults.module.css';

type ResultNode =
  | { readonly kind: 'file'; readonly id: string; readonly path: string; readonly matches: readonly ResultNode[] }
  | { readonly kind: 'match'; readonly id: string; readonly match: CodeSearchMatch };

/** Characters of a long line kept before its first match (the rest of the start becomes "…"). */
const LEAD = 24;

/** The line with its matches marked, trimmed of indentation and shortened before a far first match. */
function Highlighted({ text, ranges }: { readonly text: string; readonly ranges: readonly [number, number][] }) {
  const indent = text.length - text.trimStart().length;
  const first = ranges[0]?.[0] ?? indent;
  const start = first - indent > LEAD ? first - LEAD : indent;
  const parts: ReactNode[] = [];
  if (start > indent) parts.push('…');
  let at = start;
  for (const [from, to] of ranges) {
    if (to <= at) continue;
    const begin = Math.max(from, at);
    if (begin > at) parts.push(text.slice(at, begin));
    parts.push(
      <mark key={begin} className={styles['mark']}>
        {text.slice(begin, to)}
      </mark>,
    );
    at = to;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <span className={styles['line']}>{parts}</span>;
}

const getId = (node: ResultNode): string => node.id;
const getLabel = (node: ResultNode): string => (node.kind === 'file' ? node.path : node.match.text.trim());
const getChildren = (node: ResultNode): readonly ResultNode[] | undefined =>
  node.kind === 'file' ? node.matches : undefined;

export function SearchResults({
  label,
  matches,
  query,
  regex = false,
  caseSensitive = false,
  onOpen,
  truncated = false,
}: SearchResultsProps) {
  const files = useMemo(() => {
    const byPath = new Map<string, ResultNode[]>();
    matches.forEach((match, index) => {
      const list = byPath.get(match.path) ?? [];
      list.push({
        kind: 'match',
        id: `${match.path}:${String(match.line)}:${String(match.column)}:${String(index)}`,
        match,
      });
      byPath.set(match.path, list);
    });
    return [...byPath].map(([path, list]): ResultNode => ({ kind: 'file', id: path, path, matches: list }));
  }, [matches]);

  // Files start open: the tree keeps the ones the user closed.
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
  const expandedIds = useMemo(() => files.map((file) => file.id).filter((id) => !closed.has(id)), [files, closed]);
  const onExpandedChange = useCallback(
    (next: readonly string[]) => {
      const open = new Set(next);
      setClosed(new Set(files.map((file) => file.id).filter((id) => !open.has(id))));
    },
    [files],
  );

  const onSelect = useCallback(
    (node: ResultNode) => {
      if (node.kind === 'match') {
        onOpen(node.match);
        return;
      }
      const next = new Set(closed);
      if (next.has(node.id)) next.delete(node.id);
      else next.add(node.id);
      setClosed(next);
    },
    [closed, onOpen],
  );

  const renderItem = useCallback(
    (node: ResultNode) => {
      if (node.kind === 'file') {
        const count = node.matches.length;
        const description =
          pluralForm(count) === 'one'
            ? t('ui.code.tree.search.matches.one', { count: formatCount(count) })
            : t('ui.code.tree.search.matches.other', { count: formatCount(count) });
        return (
          <span className={styles['file']}>
            <FileLabel path={node.path} />
            <CountBadge count={count} tone="neutral" description={description} />
          </span>
        );
      }
      const { match } = node;
      return (
        <span className={styles['match']}>
          <span className={styles['number']} aria-hidden="true">
            {formatCount(match.line)}
          </span>
          <span className={hidden['visually-hidden']}>
            {t('ui.code.tree.search.line', { line: formatCount(match.line) })}
          </span>
          <Highlighted text={match.text} ranges={matchRanges(match.text, query, { regex, caseSensitive })} />
        </span>
      );
    },
    [caseSensitive, query, regex],
  );

  return (
    <div className={styles['search-results']} data-ui="search-results">
      <div className={styles['tree']}>
        <VirtualTree<ResultNode>
          label={label}
          roots={files}
          getId={getId}
          getLabel={getLabel}
          getChildren={getChildren}
          renderItem={renderItem}
          expandedIds={expandedIds}
          onExpandedChange={onExpandedChange}
          onSelect={onSelect}
        />
      </div>
      {truncated ? (
        <Text as="p" size="xs" tone="muted">
          {t('ui.code.tree.search.truncated', { count: formatCount(matches.length) })}
        </Text>
      ) : null}
    </div>
  );
}
