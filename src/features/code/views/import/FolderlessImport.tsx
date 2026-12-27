/**
 * A coding app's folderless chats (OpenCode's "global" project) in Import › Import from other harness: no folder and no
 * project, so the picked chats come in as chats of their own (`importHarnessChats`: the Code tab's chats with no
 * project). Afterwards each is listed with a button that opens it.
 */
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Box, Button, Callout, Inline, Stack, Text } from '@cuckcode/ui';
import type { HarnessImportProject, HarnessImportSource, Id } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { formatCount, pluralForm, toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { ChatPicker } from './ChatPicker.tsx';
import { importFailureText } from './drafts.ts';

export function FolderlessImport({
  source,
  project,
  onOpenChat,
  onCancel,
}: {
  readonly source: HarnessImportSource;
  readonly project: HarnessImportProject;
  /** Absent: no "Open" buttons (the page cannot open a chat). */
  readonly onOpenChat?: (sessionId: Id) => void;
  readonly onCancel: () => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const listed = project.chatList ?? [];
  const [ticked, setTicked] = useState<readonly string[]>(() => listed.map((chat) => chat.id));
  const start = useMutation({
    mutationFn: () =>
      api.importHarnessChats({
        harness: source.id,
        project: project.key,
        chats: ticked,
      }),
  });
  const failure = start.error === null ? null : toApiErrorBody(start.error);
  const done = start.data?.chats ?? null;
  return (
    <Stack gap="3">
      <Text size="sm">{t('code.imports.harnessImport.folderless.comes', { name: source.name })}</Text>
      {done === null ? (
        <ChatPicker
          chats={listed}
          total={project.chats}
          value={ticked}
          onChange={setTicked}
          disabled={start.isPending}
        />
      ) : (
        <Stack as="ul" gap="1">
          {done.map((chat) => {
            const opens = chat.sessionId;
            return (
              <Box as="li" key={chat.chatId}>
                <Inline gap="2" justify="between" align="center" wrap>
                  <Text size="sm">
                    {chat.title === ''
                      ? t('code.imports.harnessImport.pick.untitled')
                      : t('code.imports.harnessImport.pick.chat', { title: chat.title })}
                    {chat.reason === null
                      ? ''
                      : t('code.imports.harnessImport.folderless.reasonSuffix', {
                          reason: t(`code.imports.harnessImport.folderless.${chat.reason}`),
                        })}
                  </Text>
                  {opens === null || onOpenChat === undefined ? null : (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        onOpenChat(opens);
                      }}
                    >
                      {t('code.imports.harnessImport.folderless.open')}
                    </Button>
                  )}
                </Inline>
              </Box>
            );
          })}
        </Stack>
      )}
      {failure === null || start.isPending ? null : (
        <Callout tone="danger" icon="warning" title={t('code.imports.form.failed')}>
          <Text size="sm">{importFailureText(failure, t)}</Text>
        </Callout>
      )}
      <Inline gap="2" justify="end" wrap>
        <Button variant="secondary" onClick={onCancel}>
          {done === null ? t('code.imports.harnessImport.cancel') : t('code.imports.harnessImport.folderless.close')}
        </Button>
        {done !== null ? null : (
          <Button
            disabled={ticked.length === 0}
            loading={start.isPending}
            onClick={() => {
              start.mutate();
            }}
          >
            {t(`code.imports.harnessImport.folderless.submit.${pluralForm(ticked.length)}`, {
              count: formatCount(ticked.length),
            })}
          </Button>
        )}
      </Inline>
    </Stack>
  );
}
