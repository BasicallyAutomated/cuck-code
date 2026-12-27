import { useCallback, useMemo } from 'react';
import { toAsyncState, useShellLayout } from '../../app/shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import { Dialog, ScrollArea, Stack, StateView, Text } from '@cuckcode/ui';
import { useLicenceNotices } from './licence-notices.ts';
import styles from './licences.module.css';

export interface LicencesDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

const isBlank = (text: string): boolean => text.trim() === '';

/**
 * The notices as paragraphs (split at blank lines), one block each: thousands of small blocks lay out in a fraction
 * of the time one half-megabyte text node takes, which on a phone at 200% text took many seconds; only those on screen
 * are laid out (./licences.module.css).
 */
function Notices({ text }: { readonly text: string }) {
  const paragraphs = useMemo(() => text.split(/\n{2,}/), [text]);
  return (
    <Stack gap="4">
      {paragraphs.map((paragraph, index) => (
        // The list is static text in a fixed order: its position is its identity.
        <div key={index} className={styles['notice']}>
          <Text as="div" size="xs" mono preserveLines>
            {paragraph}
          </Text>
        </div>
      ))}
    </Stack>
  );
}

/**
 * The open-source licences: the build's third-party notices (every shipped package with its licence and copyright),
 * as plain text in a focusable, named scroll region. Opened from Settings › About, over the settings dialog;
 * closing it returns focus to the button that opened it. Full screen on compact, like settings.
 */
export function LicencesDialog({ open, onOpenChange }: LicencesDialogProps) {
  const t = useCopy();
  const { layout } = useShellLayout();
  const query = useLicenceNotices(open);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('settings.about.licences.title')}
      description={t('settings.about.licences.description')}
      size={layout === 'compact' ? 'full' : 'lg'}
    >
      <StateView
        state={toAsyncState(query, retry)}
        label={t('settings.about.licences.label')}
        errorTitle={t('settings.about.licences.errorTitle')}
        isEmpty={isBlank}
        empty={{
          title: t('settings.about.licences.empty.title'),
          description: t('settings.about.licences.empty.description'),
        }}
      >
        {(notices) => (
          <ScrollArea label={t('settings.about.licences.text')} focusable>
            <Notices text={notices} />
          </ScrollArea>
        )}
      </StateView>
    </Dialog>
  );
}
