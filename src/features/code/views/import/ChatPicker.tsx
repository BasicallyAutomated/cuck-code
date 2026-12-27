/**
 * Which of a project's chats come in (Import › Import from other harness): every chat the app lists, ticked, each
 * with its title and when it last moved; untick the ones to leave behind. `value` is the ticked chat ids.
 */
import { CheckboxGroup } from '@cuckcode/ui';
import type { HarnessImportChat } from '../../../../api/contract/index.ts';
import { formatCount, formatDate } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';

export function ChatPicker({
  chats,
  total,
  value,
  onChange,
  disabled,
}: {
  readonly chats: readonly HarnessImportChat[];
  /** All the project's chats, when more than are listed. */
  readonly total: number;
  readonly value: readonly string[];
  readonly onChange: (value: readonly string[]) => void;
  readonly disabled?: boolean;
}) {
  const t = useCopy();
  return (
    <CheckboxGroup<string>
      id="harness-import-chats"
      label={t('code.imports.harnessImport.pick.label')}
      description={
        total > chats.length
          ? t('code.imports.harnessImport.pick.newest', { shown: formatCount(chats.length), total: formatCount(total) })
          : t('code.imports.harnessImport.pick.description')
      }
      groups={[
        {
          id: 'chats',
          title: t('code.imports.harnessImport.pick.title', { selected: formatCount(value.length) }),
          options: chats.map((chat) => ({
            value: chat.id,
            label:
              chat.title === ''
                ? t('code.imports.harnessImport.pick.untitled')
                : t('code.imports.harnessImport.pick.chat', { title: chat.title }),
            ...(chat.updatedAt === null
              ? {}
              : { description: t('code.imports.harnessImport.pick.updated', { date: formatDate(chat.updatedAt) }) }),
          })),
        },
      ]}
      value={value}
      onChange={onChange}
      groupToggle
      {...(disabled === undefined ? {} : { disabled })}
      {...(value.length === 0 ? { error: t('code.imports.harnessImport.pick.none') } : {})}
    />
  );
}
