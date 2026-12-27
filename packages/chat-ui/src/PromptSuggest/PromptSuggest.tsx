/**
 * PromptSuggest — the saved prompts under a "/" being typed (props and when to use it: ../../types.ts): a
 * SuggestionPopup whose options are a prompt's title over a line of its text.
 */
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { PromptSuggestProps, SuggestionOption } from '@cuckcode/ui/internal/types.ts';
import { formatCount, pluralForm } from '@cuckcode/ui/internal/Chat/format.ts';
import { SuggestionPopup } from '@cuckcode/ui/internal/Chat/SuggestionPopup/SuggestionPopup.tsx';
import styles from './PromptSuggest.module.css';

export function PromptSuggest({
  open,
  candidates,
  activeIndex,
  listId,
  onSelect,
  onClose,
  anchor,
  loading = false,
  side = 'bottom',
}: PromptSuggestProps) {
  const t = useCopy();
  const options: SuggestionOption[] = candidates.map((candidate) => ({
    id: candidate.id,
    content: (
      <span className={styles['prompt']}>
        <span className={styles['title']}>{candidate.title}</span>
        <span className={styles['preview']}>{candidate.preview}</span>
      </span>
    ),
  }));
  return (
    <SuggestionPopup
      open={open}
      listId={listId}
      activeIndex={activeIndex}
      label={t('ui.chat.promptSuggest.label')}
      options={options}
      onSelect={(index) => {
        const candidate = candidates[index];
        if (candidate !== undefined) onSelect(candidate);
      }}
      onClose={onClose}
      anchor={anchor}
      emptyText={t('ui.chat.promptSuggest.empty')}
      loading={loading}
      side={side}
      loadingText={t('ui.chat.suggestion.loading')}
      countText={(count) =>
        pluralForm(count) === 'one'
          ? t('ui.chat.promptSuggest.count.one', { count: formatCount(count) })
          : t('ui.chat.promptSuggest.count.other', { count: formatCount(count) })
      }
    />
  );
}
