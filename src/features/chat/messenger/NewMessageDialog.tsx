/**
 * "New message" (messenger mode, the sidebar's second action): start a conversation with people — one person opens
 * (or starts) the direct conversation, more start a group, optionally named — or create a channel. People are found
 * with the Combobox (multiple) over the people the user can message (`listContacts`, `q`, asked after a pause); the
 * result is a `createConversation` with the kind, the people and the name, then the conversation opens with focus in
 * its composer. A refused create says why in the dialog and keeps what was chosen.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type { ConversationKind } from '../../../api/contract/index.ts';
import { paths } from '../../../app/route-paths.ts';
import { toApiErrorBody, useShellLayout } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  Button,
  Combobox,
  Dialog,
  Form,
  SegmentedControl,
  Stack,
  Text,
  TextField,
  type ComboboxOption,
} from '@cuckcode/ui';
import { chatKeys } from '../state/queries.ts';
import { useChatRuntime } from '../state/hooks.ts';
import { messengerKeys } from './queries.ts';

/** Typing pauses this long before people are searched (ms). */
const SEARCH_DEBOUNCE_MS = 250;
const SEARCH_LIMIT = 20;

export interface NewMessageDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

type Mode = 'people' | 'channel';

export function NewMessageDialog({ open, onOpenChange }: NewMessageDialogProps) {
  const t = useCopy();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const runtime = useChatRuntime();
  const { api } = runtime.services;
  const shell = useShellLayout();
  /** The people field: where the dialog opens (choosing who to write to is the first step). */
  const peopleRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<Mode>('people');
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [known, setKnown] = useState<ReadonlyMap<string, ComboboxOption>>(new Map());
  const [query, setQuery] = useState('');
  const [words, setWords] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setWords(query.trim());
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [query]);

  const me = queryClient.getQueryData<{ readonly id: string }>(['profile'])?.id;
  const people = useQuery({
    queryKey: ['chat', 'new-message', 'people', words],
    queryFn: ({ signal }) =>
      api.listContacts({ limit: SEARCH_LIMIT, ...(words === '' ? {} : { q: words }) }, { signal }),
    enabled: open,
    staleTime: 60_000,
  });
  const options: readonly ComboboxOption[] = (people.data?.data ?? [])
    .toReversed()
    .filter((person) => person.id !== me)
    .map((person) => ({ value: person.id, label: person.displayName }));

  const reset = (): void => {
    setMode('people');
    setChosen([]);
    setQuery('');
    setName('');
    setError(null);
    setSaving(false);
  };

  const close = (next: boolean): void => {
    if (!next) reset();
    onOpenChange(next);
  };

  const create = (): void => {
    if (saving) return;
    if (mode === 'people' && chosen.length === 0) {
      setError(t('chat.messenger.newMessage.needPeople'));
      return;
    }
    if (mode === 'channel' && name.trim() === '') {
      setError(t('chat.messenger.newMessage.needName'));
      return;
    }
    const kind: ConversationKind = mode === 'channel' ? 'channel' : chosen.length === 1 ? 'direct' : 'group';
    const title = name.trim();
    setSaving(true);
    setError(null);
    api
      .createConversation({ kind, participantIds: chosen, ...(title === '' || kind === 'direct' ? {} : { title }) })
      .then(
        (conversation) => {
          queryClient.setQueryData(chatKeys.conversation(conversation.id), conversation);
          void queryClient.invalidateQueries({ queryKey: messengerKeys.conversations() });
          close(false);
          // Opened from the drawer (medium): close it too, or the composer that takes focus would be behind it.
          if (shell.layout !== 'expanded' && shell.sidebarOpen) shell.closeSidebar();
          void navigate(paths.conversation(conversation.id), { state: { focus: 'composer' } });
        },
        (failure: unknown) => {
          setSaving(false);
          setError(t('chat.messenger.newMessage.failed', { reason: t(`errors.code.${toApiErrorBody(failure).code}`) }));
        },
      );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title={t('chat.messenger.newMessage.title')}
      size="md"
      initialFocus={peopleRef}
      footer={
        <>
          <Button
            variant="ghost"
            onClick={() => {
              close(false);
            }}
          >
            {t('chat.messenger.newMessage.cancel')}
          </Button>
          <Button variant="primary" onClick={create} loading={saving}>
            {mode === 'channel' ? t('chat.messenger.newMessage.createChannel') : t('chat.messenger.newMessage.create')}
          </Button>
        </>
      }
    >
      <Form onSubmit={create}>
        <Stack gap="4">
          <SegmentedControl
            label={t('chat.messenger.newMessage.kind.label')}
            value={mode}
            options={[
              { value: 'people', label: t('chat.messenger.newMessage.kind.people') },
              { value: 'channel', label: t('chat.messenger.newMessage.kind.channel') },
            ]}
            onChange={(next) => {
              setMode(next);
              setError(null);
            }}
          />
          {mode === 'channel' ? (
            <TextField label={t('chat.messenger.newMessage.channelName')} value={name} onChange={setName} required />
          ) : null}
          <Combobox
            ref={peopleRef}
            multiple
            label={mode === 'channel' ? t('chat.messenger.newMessage.members') : t('chat.messenger.newMessage.people')}
            {...(mode === 'people' ? { description: t('chat.messenger.newMessage.peopleDescription') } : {})}
            placeholder={t('chat.messenger.newMessage.peoplePlaceholder')}
            options={[
              // The chosen people stay offered (and named) whatever the search shows now.
              ...chosen.flatMap((id) => {
                const option = known.get(id);
                return option && !options.some((candidate) => candidate.value === id) ? [option] : [];
              }),
              ...options,
            ]}
            onQueryChange={setQuery}
            loading={people.isFetching}
            loadingLabel={t('chat.messenger.newMessage.searching')}
            emptyLabel={t('chat.messenger.newMessage.noMatches')}
            value={chosen}
            onChange={(next) => {
              const all = new Map(known);
              for (const option of options) all.set(option.value, option);
              setKnown(all);
              setChosen(next);
              setError(null);
            }}
          />
          {mode === 'people' && chosen.length > 1 ? (
            <TextField label={t('chat.messenger.newMessage.groupName')} value={name} onChange={setName} />
          ) : null}
          {error === null ? null : (
            <Text size="sm" tone="danger">
              {error}
            </Text>
          )}
        </Stack>
      </Form>
    </Dialog>
  );
}
