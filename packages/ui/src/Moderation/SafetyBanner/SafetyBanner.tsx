/**
 * SafetyBanner — a warning over flagged content that stays readable: a Callout in the warning tone (danger when the
 * classifier is sure), the categories as a MetaLine and the actions as an ActionBar. Composition only.
 */
import { t } from '../../adapters/strings.ts';
import type { SafetyBannerProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { Callout } from '../../Callout/Callout.tsx';
import { MetaLine } from '../../MetaLine/MetaLine.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { Text } from '../../Text/Text.tsx';

export function SafetyBanner({
  title,
  description,
  categories = [],
  level = 'medium',
  actions = [],
  actionsLabel,
}: SafetyBannerProps) {
  return (
    <div data-ui="safety-banner" data-level={level}>
      <Callout tone={level === 'high' ? 'danger' : 'warning'} icon="safety" title={title}>
        <Stack gap="2">
          {description === undefined ? null : <Text size="sm">{description}</Text>}
          {categories.length === 0 ? null : (
            <MetaLine
              label={t('ui.safety.flaggedFor')}
              items={categories.map((label, index) => ({ id: String(index), label }))}
            />
          )}
          {actions.length === 0 ? null : <ActionBar label={actionsLabel ?? title} actions={actions} />}
        </Stack>
      </Callout>
    </div>
  );
}
