/** PasskeyList — a RowList of PasskeyRows (an empty line when there are none), then "Add a passkey" when offered. */
import { t } from '../../adapters/strings.ts';
import type { PasskeyListProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { Inline } from '../../Inline/Inline.tsx';
import { RowList } from '../../RowList/RowList.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { PasskeyRow } from '../PasskeyRow/PasskeyRow.tsx';

export function PasskeyList({ label, passkeys, onRename, onRemove, onAdd, adding = false, empty }: PasskeyListProps) {
  return (
    <Stack gap="3">
      <RowList label={label} isEmpty={passkeys.length === 0} empty={empty ?? t('ui.passkeyList.empty')}>
        {passkeys.map((passkey) => (
          <PasskeyRow
            key={passkey.id}
            passkey={passkey}
            {...(onRename === undefined ? {} : { onRename })}
            {...(onRemove === undefined ? {} : { onRemove })}
          />
        ))}
      </RowList>
      {onAdd === undefined ? null : (
        <Inline>
          <Button icon="plus" loading={adding} onClick={onAdd}>
            {t('ui.passkeyList.add')}
          </Button>
        </Inline>
      )}
    </Stack>
  );
}
