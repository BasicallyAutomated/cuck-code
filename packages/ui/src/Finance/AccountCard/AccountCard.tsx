/**
 * AccountCard — an account as an ItemCard: kind (eyebrow), name, worded source badges, the link's status, the balance
 * large (MoneyText, its base-currency value under it), facts and actions. Composes only library parts.
 */
import type { AccountCardProps } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { Inline } from '../../Inline/Inline.tsx';
import { ItemCard } from '../../ItemCard/ItemCard.tsx';
import { MoneyText } from '../MoneyText/MoneyText.tsx';

export function AccountCard({
  name,
  kindLabel,
  icon = 'account',
  balance,
  converted,
  badges = [],
  status,
  meta,
  actions,
  overflow,
  actionsLabel,
  headingLevel = 3,
  as = 'div',
}: AccountCardProps) {
  return (
    <ItemCard
      as={as}
      title={name}
      headingLevel={headingLevel}
      icon={icon}
      eyebrow={kindLabel}
      // The balance sits right under the name: the figure the card is about.
      subtitle={
        <MoneyText value={balance} size="xl" weight="semibold" {...(converted === undefined ? {} : { converted })} />
      }
      {...(badges.length === 0
        ? {}
        : {
            badges: (
              <Inline gap="1" wrap>
                {badges.map((badge) => (
                  <Badge key={badge.id} tone={badge.tone ?? 'neutral'}>
                    {badge.label}
                  </Badge>
                ))}
              </Inline>
            ),
          })}
      {...(status === undefined ? {} : { status })}
      {...(meta === undefined ? {} : { meta })}
      {...(actions === undefined ? {} : { actions })}
      {...(overflow === undefined ? {} : { overflow })}
      {...(actionsLabel === undefined ? {} : { actionsLabel })}
    />
  );
}
