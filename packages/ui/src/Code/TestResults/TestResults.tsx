/**
 * TestResults — a test run: its TestSummaryLine, then one of two bodies.
 *  - `suites` (a CodeTestRun): a VirtualTree of suites and their cases. Each case: its status as an icon and a word,
 *    its name and duration. A failed case opens to its failure (the message, and where), and suites and failed
 *    cases start open. Enter, Space or a click on a failure opens its location (`onOpenLocation`); on a suite or a
 *    case it toggles it. The tree fills the box it is given (the Tests panel).
 *  - `failures` (a `test_run` part, no suites): a short list of the failures, each with its full name, message and a
 *    location button. As tall as its content (it lives in a card).
 */
import { useCallback, useMemo, useState } from 'react';
import type { TestCase, TestFailure, TestFailureSummary, TestSuite } from '../../contract/app-contract.generated.ts';
import { t } from '../../adapters/strings.ts';
import type { CodeLocationLink, IconName, TestResultsProps, Tone } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { formatElapsedMs } from '../../Chart/format.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { formatCount } from '../../lib/count.ts';
import hidden from '../../primitives/visually-hidden.module.css';
import { Text } from '../../Text/Text.tsx';
import { VirtualTree } from '../VirtualTree/VirtualTree.tsx';
import { TestSummaryLine } from './TestSummaryLine.tsx';
import styles from './TestResults.module.css';

type CaseStatus = TestCase['status'];

const CASE_MARKS: Readonly<Record<CaseStatus, { readonly icon: IconName; readonly tone: Tone }>> = {
  passed: { icon: 'success', tone: 'success' },
  failed: { icon: 'error', tone: 'danger' },
  skipped: { icon: 'minus', tone: 'neutral' },
  todo: { icon: 'pending', tone: 'neutral' },
};

type ResultNode =
  | { readonly kind: 'suite'; readonly id: string; readonly suite: TestSuite; readonly cases: readonly ResultNode[] }
  | {
      readonly kind: 'case';
      readonly id: string;
      readonly test: TestCase;
      readonly failure: readonly ResultNode[] | undefined;
    }
  | { readonly kind: 'failure'; readonly id: string; readonly failure: TestFailure; readonly file: string | undefined };

function buildTree(suites: readonly TestSuite[]): ResultNode[] {
  return suites.map((suite, s) => {
    const suiteId = `s${String(s)}`;
    return {
      kind: 'suite',
      id: suiteId,
      suite,
      cases: suite.cases.map((test, c): ResultNode => {
        const id = `${suiteId}c${String(c)}`;
        return {
          kind: 'case',
          id,
          test,
          failure:
            test.failure === undefined
              ? undefined
              : [{ kind: 'failure', id: `${id}f`, failure: test.failure, file: test.file ?? suite.file }],
        };
      }),
    };
  });
}

/** Suites and failed cases start open; the user's toggles are kept against that default. */
const openByDefault = (node: ResultNode): boolean =>
  node.kind === 'suite' || (node.kind === 'case' && node.failure !== undefined);

const getId = (node: ResultNode): string => node.id;
const getLabel = (node: ResultNode): string =>
  node.kind === 'suite' ? node.suite.name : node.kind === 'case' ? node.test.name : node.failure.message;
const getChildren = (node: ResultNode): readonly ResultNode[] | undefined =>
  node.kind === 'suite' ? node.cases : node.kind === 'case' ? node.failure : undefined;

function locationOf(node: ResultNode): CodeLocationLink | null {
  if (node.kind !== 'failure') return null;
  const location = node.failure.location;
  if (location !== undefined) {
    return {
      path: location.path,
      line: location.line,
      ...(location.column === undefined ? {} : { column: location.column }),
    };
  }
  return null;
}

/** A case's status: a toned icon and its word. */
function CaseMark({ status }: { readonly status: CaseStatus }) {
  const mark = CASE_MARKS[status];
  return (
    <span className={styles['case-mark']}>
      <span className={cx(styles['fact-icon'], styles[mark.tone])}>
        <Icon name={mark.icon} size="sm" />
      </span>
      <span className={hidden['visually-hidden']}>{t(`ui.code.tree.tests.caseStatus.${status}`)}</span>
    </span>
  );
}

const firstLine = (text: string): string => text.split('\n').find((line) => line.trim() !== '') ?? text;

function Row({ node }: { readonly node: ResultNode }) {
  switch (node.kind) {
    case 'suite': {
      const failed = node.suite.cases.some((test) => test.status === 'failed');
      return (
        <span className={styles['row']}>
          <CaseMark status={failed ? 'failed' : 'passed'} />
          <span className={styles['name']}>{node.suite.name}</span>
          {node.suite.file === undefined ? null : <span className={styles['muted']}>{node.suite.file}</span>}
        </span>
      );
    }
    case 'case':
      return (
        <span className={styles['row']}>
          <CaseMark status={node.test.status} />
          <span className={styles['name']}>{node.test.name}</span>
          {node.test.durationMs > 0 ? (
            <span className={styles['muted']}>{formatElapsedMs(node.test.durationMs)}</span>
          ) : null}
        </span>
      );
    case 'failure': {
      const location = locationOf(node);
      return (
        <span className={styles['row']}>
          <span className={styles['failure-message']}>{firstLine(node.failure.message)}</span>
          {location === null ? null : (
            <span className={styles['muted']}>
              {t('ui.code.tree.tests.location', { path: location.path, line: formatCount(location.line) })}
            </span>
          )}
        </span>
      );
    }
  }
}

const renderItem = (node: ResultNode) => <Row node={node} />;

/** The failures alone (a `test_run` part): name, message and a location button each. */
function FailureList({
  failures,
  onOpenLocation,
}: {
  readonly failures: readonly TestFailureSummary[];
  readonly onOpenLocation: ((location: CodeLocationLink) => void) | undefined;
}) {
  if (failures.length === 0) {
    return (
      <Text as="p" size="sm" tone="muted">
        {t('ui.code.tree.tests.noFailures')}
      </Text>
    );
  }
  return (
    <ul className={styles['failures']}>
      {failures.map((failure, index) => {
        const location =
          failure.path === null || failure.line === null ? null : { path: failure.path, line: failure.line };
        const where =
          location === null
            ? null
            : t('ui.code.tree.tests.location', { path: location.path, line: formatCount(location.line) });
        return (
          <li key={`${failure.fullName}\u0000${String(index)}`} className={styles['failure']}>
            <span className={styles['failure-head']}>
              <CaseMark status="failed" />
              <span className={styles['name']}>{failure.fullName}</span>
            </span>
            <span className={styles['failure-message']}>{failure.message}</span>
            {location === null || where === null ? null : onOpenLocation === undefined ? (
              <span className={styles['muted']}>{where}</span>
            ) : (
              <span>
                <Button
                  variant="ghost"
                  size="sm"
                  icon="fileCode"
                  onClick={() => {
                    onOpenLocation(location);
                  }}
                >
                  {where}
                </Button>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function TestResults({ label, status, summary, suites, failures, onOpenLocation }: TestResultsProps) {
  const roots = useMemo(() => (suites === undefined ? [] : buildTree(suites)), [suites]);
  const [toggled, setToggled] = useState<ReadonlySet<string>>(() => new Set());
  const expandedIds = useMemo(() => {
    const out: string[] = [];
    const walk = (level: readonly ResultNode[]): void => {
      for (const node of level) {
        if (openByDefault(node) !== toggled.has(node.id)) out.push(node.id);
        const children = getChildren(node);
        if (children !== undefined) walk(children);
      }
    };
    walk(roots);
    return out;
  }, [roots, toggled]);

  const toggle = useCallback((id: string) => {
    setToggled((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const onExpandedChange = useCallback(
    (next: readonly string[]) => {
      const open = new Set(next);
      const before = new Set(expandedIds);
      for (const id of new Set([...open, ...before])) if (open.has(id) !== before.has(id)) toggle(id);
    },
    [expandedIds, toggle],
  );

  const onSelect = useCallback(
    (node: ResultNode) => {
      const location = locationOf(node);
      if (location !== null) onOpenLocation?.(location);
      else if (node.kind !== 'failure') toggle(node.id);
    },
    [onOpenLocation, toggle],
  );

  return (
    <section
      className={cx(styles['test-results'], suites !== undefined && styles['fill'])}
      aria-label={label}
      data-ui="test-results"
    >
      <TestSummaryLine status={status} summary={summary} />
      {suites === undefined ? (
        <FailureList failures={failures ?? []} onOpenLocation={onOpenLocation} />
      ) : (
        <div className={styles['tree']}>
          <VirtualTree<ResultNode>
            label={label}
            roots={roots}
            getId={getId}
            getLabel={getLabel}
            getChildren={getChildren}
            renderItem={renderItem}
            expandedIds={expandedIds}
            onExpandedChange={onExpandedChange}
            onSelect={onSelect}
          />
        </div>
      )}
    </section>
  );
}
