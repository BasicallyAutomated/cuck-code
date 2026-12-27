/**
 * ProblemsList — diagnostics grouped by file, on VirtualTree. Files with errors come first (then warnings, then the
 * rest; by path within each), each with its problem count; under a file its problems, most severe first, then by
 * position. A problem row reads "Error, the message, its source and code, Line 12, column 4" (the SeverityMark's
 * word, then the rest). Files start expanded; Enter, Space or a click on a problem opens it (`onOpen`), on a file
 * toggles it.
 */
import { useCallback, useMemo, useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { CodeDiagnostic, CodeDiagnosticSeverity, ProblemsListProps } from '../../types.ts';
import { CountBadge } from '../../CountBadge/CountBadge.tsx';
import { formatCount, pluralForm } from '../../lib/count.ts';
import hidden from '../../primitives/visually-hidden.module.css';
import { FileLabel } from '../FileLabel/FileLabel.tsx';
import { SEVERITY_ORDER } from '../SeverityMark/severity.ts';
import { SeverityMark } from '../SeverityMark/SeverityMark.tsx';
import { VirtualTree } from '../VirtualTree/VirtualTree.tsx';
import styles from './ProblemsList.module.css';

type ProblemNode =
  | {
      readonly kind: 'file';
      readonly id: string;
      readonly path: string;
      readonly worst: CodeDiagnosticSeverity;
      readonly problems: readonly ProblemNode[];
    }
  | { readonly kind: 'problem'; readonly id: string; readonly diagnostic: CodeDiagnostic };

const rank = (severity: CodeDiagnosticSeverity): number => SEVERITY_ORDER.indexOf(severity);

const byPosition = (a: CodeDiagnostic, b: CodeDiagnostic): number =>
  rank(a.severity) - rank(b.severity) ||
  a.range.start.line - b.range.start.line ||
  a.range.start.character - b.range.start.character;

/** Groups diagnostics into file nodes, ordered as the list shows them. */
function groupProblems(diagnostics: readonly CodeDiagnostic[]): ProblemNode[] {
  const byPath = new Map<string, CodeDiagnostic[]>();
  for (const diagnostic of diagnostics) {
    const list = byPath.get(diagnostic.path) ?? [];
    list.push(diagnostic);
    byPath.set(diagnostic.path, list);
  }
  const files = [...byPath].map(([path, list]): ProblemNode => {
    const sorted = [...list].sort(byPosition);
    return {
      kind: 'file',
      id: path,
      path,
      worst: sorted[0]?.severity ?? 'hint',
      problems: sorted.map((diagnostic, index) => ({
        kind: 'problem',
        id: `${path}:${String(diagnostic.range.start.line)}:${String(diagnostic.range.start.character)}:${String(index)}`,
        diagnostic,
      })),
    };
  });
  return files.sort((a, b) =>
    a.kind === 'file' && b.kind === 'file' ? rank(a.worst) - rank(b.worst) || a.path.localeCompare(b.path) : 0,
  );
}

const getId = (node: ProblemNode): string => node.id;
const getLabel = (node: ProblemNode): string => (node.kind === 'file' ? node.path : node.diagnostic.message);
const getChildren = (node: ProblemNode): readonly ProblemNode[] | undefined =>
  node.kind === 'file' ? node.problems : undefined;

function ProblemRow({ diagnostic }: { readonly diagnostic: CodeDiagnostic }) {
  const source = [diagnostic.source, diagnostic.code === null ? null : `(${diagnostic.code})`]
    .filter((part) => part !== null)
    .join('');
  const line = diagnostic.range.start.line + 1;
  const column = diagnostic.range.start.character + 1;
  return (
    <span className={styles['problem']}>
      <SeverityMark severity={diagnostic.severity} showLabel={false} />
      <span className={styles['message']}>{diagnostic.message}</span>
      {source === '' ? null : <span className={styles['source']}>{source}</span>}
      <span className={styles['location']} aria-hidden="true">
        {t('ui.code.tree.problems.locationShort', { line: formatCount(line), column: formatCount(column) })}
      </span>
      <span className={hidden['visually-hidden']}>
        {t('ui.code.tree.problems.location', { line: formatCount(line), column: formatCount(column) })}
      </span>
    </span>
  );
}

export function ProblemsList({ label, diagnostics, onOpen }: ProblemsListProps) {
  const files = useMemo(() => groupProblems(diagnostics), [diagnostics]);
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
    (node: ProblemNode) => {
      if (node.kind === 'problem') {
        onOpen(node.diagnostic);
        return;
      }
      const next = new Set(closed);
      if (next.has(node.id)) next.delete(node.id);
      else next.add(node.id);
      setClosed(next);
    },
    [closed, onOpen],
  );
  const renderItem = useCallback((node: ProblemNode) => {
    if (node.kind === 'problem') return <ProblemRow diagnostic={node.diagnostic} />;
    const count = node.problems.length;
    const description =
      pluralForm(count) === 'one'
        ? t('ui.code.tree.problems.count.one', { count: formatCount(count) })
        : t('ui.code.tree.problems.count.other', { count: formatCount(count) });
    return (
      <span className={styles['file']}>
        <FileLabel path={node.path} />
        <CountBadge count={count} tone="neutral" description={description} />
      </span>
    );
  }, []);
  return (
    <div className={styles['problems-list']} data-ui="problems-list">
      <VirtualTree<ProblemNode>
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
  );
}
