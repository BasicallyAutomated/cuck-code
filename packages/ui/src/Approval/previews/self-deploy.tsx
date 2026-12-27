/**
 * The `self_deploy` preview (the deploy desk's update of the app's own deployment): the two builds, the commits between
 * them, each database change and whether it can be undone, what a rollback restores, and what happens while it
 * runs. Every commit subject, migration name and machine name is data, shown as text, never as markup.
 */
import { t } from '../../adapters/strings.ts';
import type { ApprovalPreviewProps } from '../../types.ts';
import { Callout } from '../../Callout/Callout.tsx';
import { formatCount, pluralForm } from '../../lib/count.ts';
import { Text } from '../../Text/Text.tsx';
import type { Data } from './data.ts';
import styles from './previews.module.css';

export function SelfDeployPreview({ data }: ApprovalPreviewProps<Data<'self_deploy'>>) {
  const more = data.commitCount - data.commits.length;
  return (
    <div className={styles['stack']}>
      <Text as="p" size="sm" weight="semibold">
        {t('ui.approval.preview.selfDeploy.heading', { target: data.target })}
      </Text>
      <Text as="p" size="sm">
        <span className={styles['value']}>
          {t('ui.approval.preview.selfDeploy.builds', { from: data.from, to: data.to })}
        </span>
      </Text>
      <div role="group" aria-label={t('ui.approval.preview.selfDeploy.commits')}>
        <ul className={styles['paths']}>
          {data.commits.map((commit) => (
            <li key={commit.sha} className={styles['path']}>
              {`${commit.sha} ${commit.subject}`}
            </li>
          ))}
        </ul>
        {more > 0 ? (
          <Text size="xs" tone="muted">
            {t(`ui.approval.preview.selfDeploy.moreCommits.${pluralForm(more) === 'one' ? 'one' : 'other'}`, {
              count: formatCount(more),
            })}
          </Text>
        ) : null}
      </div>
      <div role="group" aria-label={t('ui.approval.preview.selfDeploy.migrations')}>
        {data.migrations.length === 0 ? (
          <Text size="sm" tone="muted">
            {t('ui.approval.preview.selfDeploy.noMigrations')}
          </Text>
        ) : (
          <ul className={styles['paths']}>
            {data.migrations.map((migration) => (
              <li key={migration.name} className={styles['path']}>
                {migration.reversible
                  ? t('ui.approval.preview.selfDeploy.migrationReversible', { name: migration.name })
                  : t('ui.approval.preview.selfDeploy.migrationNot', {
                      name: migration.name,
                      reasons: migration.reasons.join('; '),
                    })}
              </li>
            ))}
          </ul>
        )}
      </div>
      {data.reversible || data.snapshot === null ? (
        <Text size="sm">{t('ui.approval.preview.selfDeploy.reversible')}</Text>
      ) : (
        <Callout tone="warning" icon="warning">
          {t('ui.approval.preview.selfDeploy.notReversible', { snapshot: data.snapshot })}
        </Callout>
      )}
      <div role="group" aria-label={t('ui.approval.preview.selfDeploy.what')}>
        <Text as="p" size="sm">
          {data.buildHost === null
            ? t('ui.approval.preview.selfDeploy.buildHere')
            : t('ui.approval.preview.selfDeploy.build', { host: data.buildHost, caps: data.buildCaps ?? '' })}
        </Text>
        <Text as="p" size="sm">
          {t('ui.approval.preview.selfDeploy.restart', { minutes: formatCount(data.gateMinutes) })}
        </Text>
        {data.codeRequired ? (
          <Text as="p" size="xs" tone="muted">
            {t('ui.approval.preview.selfDeploy.code')}
          </Text>
        ) : null}
      </div>
    </div>
  );
}
