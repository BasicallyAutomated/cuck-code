/**
 * One dependency offer (A5.12): an upgrade branch that passed the project's definition of done (ready to merge), or
 * one held back, with the reason. Its changes list each package from → to, with the advisories an upgrade fixes.
 */
import { Badge, Callout, Stack, Text } from '@cuckcode/ui';
import type { CodeDependencyOffer } from '../../../../api/contract/index.ts';
import { useCopy } from '../../../../copy/index.ts';

export function OfferCard({ offer }: { readonly offer: CodeDependencyOffer }) {
  const t = useCopy();
  const offered = offer.state === 'offered';
  return (
    <Callout tone={offered ? 'success' : 'warning'}>
      <Stack gap="1">
        <Text weight="semibold">{offered ? t('code.unattended.deps.offered') : t('code.unattended.deps.held')}</Text>
        <Text mono>{t('code.unattended.deps.branch', { branch: offer.branch })}</Text>
        {offer.changes.map((change) => (
          <Text key={change.name}>
            {t('code.unattended.deps.change', { name: change.name, from: change.from, to: change.to })}{' '}
            <Badge>
              {change.reason === 'advisory'
                ? t('code.unattended.deps.advisory', { ids: change.advisories.join(', ') })
                : t('code.unattended.deps.release')}
            </Badge>
          </Text>
        ))}
        {offered && offer.definitionVersion !== null ? (
          <Text tone="muted">{t('code.unattended.deps.definition', { version: offer.definitionVersion })}</Text>
        ) : null}
        {offer.message === null ? null : <Text tone="muted">{offer.message}</Text>}
      </Stack>
    </Callout>
  );
}
