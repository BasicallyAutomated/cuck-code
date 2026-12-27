/**
 * ErrorSummary — the GOV.UK-style list of a form's errors: a heading and one link per invalid field, inside an
 * alert, on a container that takes programmatic focus (tabIndex -1) so Form can move focus to it after a failed
 * submit. Each link points at `#<fieldId>` and, when followed, moves focus to that field's control (the first
 * focusable element inside it for a group, e.g. the checked radio), which scrolls it into view.
 */
import { useId, type MouseEvent } from 'react';
import { t } from '../adapters/strings.ts';
import type { ErrorSummaryProps } from '../types.ts';
import { Heading } from '../Heading/Heading.tsx';
import { Icon } from '../Icon/Icon.tsx';
import { LinkBase } from '../primitives/LinkBase.tsx';
import styles from './ErrorSummary.module.css';

const FOCUSABLE = 'input:not([type="hidden"]), select, textarea, button, [tabindex="0"]';

/** Focuses the field with this id, or the control inside it (a group's checked or first control). */
function focusField(fieldId: string): boolean {
  const element = document.getElementById(fieldId);
  if (element === null) return false;
  const target = element.matches(FOCUSABLE)
    ? element
    : (element.querySelector<HTMLElement>('[aria-checked="true"]') ?? element.querySelector<HTMLElement>(FOCUSABLE));
  if (target === null) return false;
  target.focus();
  return true;
}

export function ErrorSummary({ errors, title, headingLevel = 2, ref }: ErrorSummaryProps) {
  const headingId = useId();
  return (
    <div ref={ref} tabIndex={-1} className={styles['summary']} data-ui="error-summary" aria-labelledby={headingId}>
      <div role="alert" className={styles['body']}>
        <div className={styles['title']}>
          <span className={styles['icon']}>
            <Icon name="error" size="md" />
          </span>
          <Heading level={headingLevel} size="md" id={headingId}>
            {title ?? t('ui.errorSummary.title')}
          </Heading>
        </div>
        <ul className={styles['list']}>
          {errors.map((error) => (
            <li key={error.fieldId}>
              <LinkBase
                href={`#${error.fieldId}`}
                data-ui="error-summary-link"
                onClick={(event: MouseEvent<HTMLAnchorElement>) => {
                  // In-page, without touching the URL (the router owns it): focus the field itself.
                  if (focusField(error.fieldId)) event.preventDefault();
                }}
              >
                {error.message}
              </LinkBase>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
