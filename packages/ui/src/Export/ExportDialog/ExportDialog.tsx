/**
 * ExportDialog — a FormDialog whose body is the format choice (ExportFormatPicker), what the chosen format can
 * include (CheckboxGroup, only when it has choices) and the content's state: a status line while it loads, the
 * failure with Try again. The submit button carries the chosen format's action and waits while the content loads
 * or the action runs; Enter in the form submits like it.
 */
import { t } from '../../adapters/strings.ts';
import type { ExportDialogProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { Callout } from '../../Callout/Callout.tsx';
import { CheckboxGroup } from '../../CheckboxGroup/CheckboxGroup.tsx';
import { FormDialog } from '../../FormDialog/FormDialog.tsx';
import { Spinner } from '../../Spinner/Spinner.tsx';
import { ExportFormatPicker } from '../ExportFormatPicker/ExportFormatPicker.tsx';
import styles from './ExportDialog.module.css';

export function ExportDialog<F extends string, O extends string>({
  open,
  onOpenChange,
  title,
  description,
  formatLabel,
  formats,
  format,
  onFormatChange,
  options = [],
  optionsLabel,
  onOptionChange,
  action,
  onSubmit,
  status = 'ready',
  loadingLabel,
  error,
  onRetry,
  pending = false,
}: ExportDialogProps<F, O>) {
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      {...(description === undefined ? {} : { description })}
      submitLabel={action.label}
      pending={pending || status === 'loading'}
      onSubmit={() => {
        if (status === 'ready') onSubmit();
      }}
    >
      <div className={styles['body']} data-ui="export-dialog">
        <ExportFormatPicker label={formatLabel} formats={formats} value={format} onChange={onFormatChange} />
        {options.length === 0 || optionsLabel === undefined ? null : (
          <CheckboxGroup
            label={optionsLabel}
            groups={[
              {
                id: 'include',
                options: options.map((option) => ({
                  value: option.id,
                  label: option.label,
                  ...(option.description === undefined ? {} : { description: option.description }),
                  ...(option.disabled === undefined ? {} : { disabled: option.disabled }),
                })),
              },
            ]}
            value={options.filter((option) => option.checked).map((option) => option.id)}
            onChange={(next) => {
              // The group answers the whole selection; the dialog reports the one choice that changed.
              for (const option of options) {
                const checked = next.includes(option.id);
                if (checked !== option.checked) onOptionChange?.(option.id, checked);
              }
            }}
          />
        )}
        {status === 'loading' ? (
          <div className={styles['status']} role="status">
            <Spinner size="sm" />
            {loadingLabel === undefined ? null : <span className={styles['status-text']}>{loadingLabel}</span>}
          </div>
        ) : null}
        {status === 'error' ? (
          <div role="alert">
            <Callout tone="danger" icon="error">
              <div className={styles['failure']}>
                <span>{error ?? t('errors.code.unknown')}</span>
                {onRetry === undefined ? null : (
                  <Button variant="secondary" size="sm" onClick={onRetry}>
                    {t('errors.retry')}
                  </Button>
                )}
              </div>
            </Callout>
          </div>
        ) : null}
      </div>
    </FormDialog>
  );
}
