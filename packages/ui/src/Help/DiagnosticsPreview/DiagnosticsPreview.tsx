/**
 * DiagnosticsPreview — what a report sends, shown before it is sent (props and when to use it: ../../types.ts): the
 * facts as a DescriptionList, the recent errors as a list, and the payload itself, verbatim, in a Disclosure.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { DiagnosticsPreviewProps } from '../../types.ts';
import { formatMessageTime } from '../../Chat/format.ts';
import { DescriptionList } from '../../DescriptionList/DescriptionList.tsx';
import { Disclosure } from '../../Disclosure/Disclosure.tsx';
import { Heading } from '../../Heading/Heading.tsx';
import { ScrollArea } from '../../ScrollArea/ScrollArea.tsx';
import { Text } from '../../Text/Text.tsx';
import styles from './DiagnosticsPreview.module.css';

export function DiagnosticsPreview({ label, fields, errors, payload }: DiagnosticsPreviewProps) {
  const id = useId();
  return (
    <section className={styles['diagnostics-preview']} aria-label={label} data-ui="diagnostics-preview">
      <DescriptionList
        layout="columns"
        label={label}
        items={fields.map((field) => ({ id: field.id, term: field.label, details: field.value }))}
      />
      <div className={styles['errors']}>
        <Heading level={4} size="xs" id={`${id}-errors`}>
          {t('ui.help.diagnostics.errorsTitle')}
        </Heading>
        {errors.length === 0 ? (
          <Text size="sm" tone="muted">
            {t('ui.help.diagnostics.noErrors')}
          </Text>
        ) : (
          <ul className={styles['error-list']} aria-labelledby={`${id}-errors`}>
            {errors.map((error) => (
              <li key={error.id} className={styles['error']}>
                <span className={styles['error-title']}>{error.title}</span>
                {error.at === undefined ? null : (
                  <time className={styles['error-time']} dateTime={error.at}>
                    {formatMessageTime(error.at)}
                  </time>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <Disclosure showLabel={t('ui.help.diagnostics.show')} hideLabel={t('ui.help.diagnostics.hide')}>
        {/* A named, keyboard-scrollable region: a long payload scrolls inside its box (a flex column bounds it). */}
        <div className={styles['payload']}>
          <ScrollArea focusable label={t('ui.help.diagnostics.payloadLabel')}>
            <Text as="div" size="xs" mono preserveLines>
              {payload}
            </Text>
          </ScrollArea>
        </div>
      </Disclosure>
    </section>
  );
}
