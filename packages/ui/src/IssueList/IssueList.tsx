/**
 * IssueList — why something is invalid (the props' JSDoc in ../types.ts says when to use it): a danger Callout titled
 * by the caller (with the count), one line per issue; a line with `onSelect` is a row-shaped button that goes to it.
 * An issue's text wraps (a long field path or message is never cut short).
 */
import type { IssueListProps } from '../types.ts';
import { Callout } from '../Callout/Callout.tsx';
import { Pressable } from '../primitives/Pressable.tsx';
import styles from './IssueList.module.css';

export function IssueList({ title, issues }: IssueListProps) {
  if (issues.length === 0) return null;
  return (
    <Callout tone="danger" title={title}>
      <ul className={styles['issue-list']} data-ui="issue-list">
        {issues.map((issue) => (
          <li key={issue.id}>
            {issue.onSelect === undefined ? (
              issue.text
            ) : (
              <Pressable
                appearance="item"
                inset
                data-ui="issue-row"
                className={styles['issue']}
                onClick={issue.onSelect}
              >
                {issue.text}
              </Pressable>
            )}
          </li>
        ))}
      </ul>
    </Callout>
  );
}
