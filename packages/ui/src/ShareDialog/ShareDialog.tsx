/**
 * ShareDialog — share one thing by link (the props' JSDoc in ../types.ts says when to use it): a Dialog with the
 * caller's choices (RadioGroups: who may open it, what they may do), the live link (a CopyField) with its facts (a
 * MetaLine), a refusal in a danger Callout, and the actions in the footer from data: Create link while it is not
 * shared; Stop sharing, and Update link when the caller can update one, once it is. A busy placeholder while the
 * link loads (`link` undefined).
 */
import { t } from '../adapters/strings.ts';
import type { ActionSpec, ShareDialogProps } from '../types.ts';
import { ActionBar } from '../ActionBar/ActionBar.tsx';
import { Callout } from '../Callout/Callout.tsx';
import { CopyField } from '../CopyField/CopyField.tsx';
import { Dialog } from '../Dialog/Dialog.tsx';
import { MetaLine } from '../MetaLine/MetaLine.tsx';
import { RadioGroup } from '../RadioGroup/RadioGroup.tsx';
import { Skeleton } from '../Skeleton/Skeleton.tsx';
import styles from './ShareDialog.module.css';

export function ShareDialog({
  open,
  onOpenChange,
  title = t('ui.shareDialog.title'),
  description,
  link,
  choices = [],
  onShare,
  onUpdate,
  onRevoke,
  pending = null,
  error = null,
}: ShareDialogProps) {
  const loading = link === undefined;
  const shared = link !== null && link !== undefined;
  const actions: readonly ActionSpec[] = loading
    ? []
    : shared
      ? [
          {
            id: 'revoke',
            label: t('ui.shareDialog.revoke'),
            variant: onUpdate === undefined ? 'secondary' : 'danger',
            onSelect: onRevoke,
            loading: pending === 'revoke',
            disabled: pending === 'share',
          },
          ...(onUpdate === undefined
            ? []
            : [
                {
                  id: 'update',
                  label: t('ui.shareDialog.update'),
                  variant: 'primary' as const,
                  icon: 'share' as const,
                  onSelect: onUpdate,
                  loading: pending === 'share',
                  disabled: pending === 'revoke',
                },
              ]),
        ]
      : [
          {
            id: 'create',
            label: t('ui.shareDialog.create'),
            variant: 'primary',
            icon: 'link',
            onSelect: onShare,
            loading: pending === 'share',
          },
        ];
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      size="md"
      {...(description === undefined ? {} : { description })}
      {...(actions.length === 0 ? {} : { footer: <ActionBar label={title} align="end" size="md" actions={actions} /> })}
    >
      <div className={styles['share-dialog']} data-ui="share-dialog">
        {loading ? (
          <div aria-busy="true" aria-label={t('ui.shareDialog.loading')} role="status">
            <Skeleton shape="text" lines={3} />
          </div>
        ) : (
          <>
            {choices.map((choice) => (
              <RadioGroup
                key={choice.label}
                label={choice.label}
                value={choice.value}
                options={choice.options}
                onChange={choice.onChange}
              />
            ))}
            {shared ? (
              <div className={styles['link']}>
                <CopyField
                  label={t('ui.shareDialog.link')}
                  value={link.url}
                  copiedMessage={t('ui.shareDialog.copied')}
                />
                {link.meta === undefined ? null : <MetaLine items={link.meta} />}
              </div>
            ) : null}
            {error === null ? null : <Callout tone="danger">{error}</Callout>}
          </>
        )}
      </div>
    </Dialog>
  );
}
