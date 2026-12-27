/** LoginEventList — a RowList of LoginEventRows, newest first, with an empty line when there are none. */
import { t } from '../../adapters/strings.ts';
import type { LoginEventListProps } from '../../types.ts';
import { RowList } from '../../RowList/RowList.tsx';
import { LoginEventRow } from '../LoginEventRow/LoginEventRow.tsx';

export function LoginEventList({ label, events, onReport, empty }: LoginEventListProps) {
  const newestFirst = [...events].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <RowList label={label} isEmpty={events.length === 0} empty={empty ?? t('ui.loginEvent.empty')}>
      {newestFirst.map((event) => (
        <LoginEventRow key={event.id} event={event} {...(onReport === undefined ? {} : { onReport })} />
      ))}
    </RowList>
  );
}
