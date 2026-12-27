/**
 * MethodBadge — an HTTP method (the props' JSDoc in ../../types.ts says when to use it): the word in a small monospace
 * badge, toned by what the method does.
 */
import type { HttpVerb, MethodBadgeProps, Tone } from '../../types.ts';
import styles from './MethodBadge.module.css';

const TONES: Readonly<Record<HttpVerb, Tone>> = {
  GET: 'neutral',
  POST: 'accent',
  PUT: 'warning',
  PATCH: 'warning',
  DELETE: 'danger',
};

export function MethodBadge({ method }: MethodBadgeProps) {
  return (
    <span className={styles['method-badge']} data-ui="method-badge" data-tone={TONES[method]}>
      {method}
    </span>
  );
}
