/**
 * SafetyGate — content according to a safety verdict, built from the three notices: as is (`none`), under a
 * SafetyBanner (`warn`), behind a BlurredContent cover (`blur`) or replaced by a WithheldNotice (`withhold`, the
 * content is never rendered). The words are the library's (`ui.safety.*`). A registry, so a new verdict is one entry.
 */
import type { ReactNode } from 'react';
import { t } from '../../adapters/strings.ts';
import type { SafetyActionName, SafetyGateProps } from '../../types.ts';
import { Stack } from '../../Stack/Stack.tsx';
import { BlurredContent } from '../BlurredContent/BlurredContent.tsx';
import { SafetyBanner } from '../SafetyBanner/SafetyBanner.tsx';
import { WithheldNotice } from '../WithheldNotice/WithheldNotice.tsx';

type Render = (props: Omit<SafetyGateProps, 'action'>) => ReactNode;

const GATES: Readonly<Record<SafetyActionName, Render>> = {
  none: ({ children }) => children,
  warn: ({ children, level, categories, actions }) => (
    <Stack gap="3">
      <SafetyBanner
        title={t('ui.safety.warn.title')}
        description={t('ui.safety.warn.description')}
        {...(level === undefined ? {} : { level })}
        {...(categories === undefined ? {} : { categories })}
        {...(actions === undefined ? {} : { actions })}
      />
      {children}
    </Stack>
  ),
  blur: ({ children, actions, revealed, onRevealedChange }) => (
    <BlurredContent
      notice={t('ui.safety.blur.notice')}
      description={t('ui.safety.blur.description')}
      {...(actions === undefined ? {} : { actions })}
      {...(revealed === undefined ? {} : { revealed })}
      {...(onRevealedChange === undefined ? {} : { onRevealedChange })}
    >
      {children}
    </BlurredContent>
  ),
  withhold: ({ actions }) => (
    <WithheldNotice
      title={t('ui.safety.withheld.title')}
      description={t('ui.safety.withheld.description')}
      {...(actions === undefined ? {} : { actions })}
    />
  ),
};

export function SafetyGate({ action, ...rest }: SafetyGateProps) {
  return (
    <div data-ui="safety-gate" data-action={action}>
      {GATES[action](rest)}
    </div>
  );
}
