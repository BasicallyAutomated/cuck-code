/**
 * Form — Base UI's form (`noValidate`: no browser bubbles; the app validates and shows messages its own way). On
 * submit it prevents the page load and calls `onSubmit`; if the caller then has `errors`, the ErrorSummary above
 * the fields takes focus (once per submit, never while the user fixes fields). The pattern is in FormProps' JSDoc.
 */
import { Form as BaseForm } from '@base-ui/react/form';
import { useEffect, useRef, useState } from 'react';
import type { FormProps } from '../types.ts';
import { ErrorSummary } from '../ErrorSummary/ErrorSummary.tsx';
import styles from './Form.module.css';

const NO_ERRORS: FormProps['errors'] = [];

export function Form({
  children,
  onSubmit,
  errors = NO_ERRORS,
  errorTitle,
  label,
  id,
  summaryHeadingLevel = 2,
}: FormProps) {
  const summaryRef = useRef<HTMLDivElement>(null);
  // Set by a submit; the render that follows it (with the caller's new errors) moves focus, then clears it.
  const focusPending = useRef(false);
  const [, setSubmits] = useState(0);
  const count = errors?.length ?? 0;

  useEffect(() => {
    if (!focusPending.current) return;
    focusPending.current = false;
    if (count > 0) summaryRef.current?.focus();
  });

  return (
    <BaseForm
      id={id}
      aria-label={label}
      className={styles['form']}
      data-ui="form"
      onSubmit={(event) => {
        event.preventDefault();
        focusPending.current = true;
        onSubmit();
        // A render even when the errors did not change, so the effect above sees this submit.
        setSubmits((submits) => submits + 1);
      }}
    >
      {count > 0 && errors !== undefined ? (
        <ErrorSummary
          ref={summaryRef}
          errors={errors}
          headingLevel={summaryHeadingLevel}
          {...(errorTitle === undefined ? {} : { title: errorTitle })}
        />
      ) : null}
      {children}
    </BaseForm>
  );
}
