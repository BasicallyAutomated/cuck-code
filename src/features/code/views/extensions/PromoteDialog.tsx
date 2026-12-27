/**
 * Keeping an agent-written tool (A5.6): its whole script, which library keeps it, and what the reviewer checked. The
 * request names the script's SHA-256 as this dialog showed it, so a tool rewritten in the meantime is refused, never
 * kept unread. Each keep is a new version.
 */
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import type { ToolLibraryScope, WrittenToolCandidate } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { CodeBlock, FormDialog, Select, Stack, Text, TextArea } from '@cuckcode/ui';
import { useExtensionFeedback } from './queries.ts';

const MIN_NOTE = 10;

export function PromoteDialog({
  candidate,
  canPromote,
  projectId,
  onClose,
}: {
  readonly candidate: WrittenToolCandidate;
  readonly canPromote: Readonly<Record<ToolLibraryScope, boolean>>;
  readonly projectId: string;
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const feedback = useExtensionFeedback(projectId, 'library');
  const scopes = (['project', 'org'] as const).filter((scope) => canPromote[scope]);
  const [scope, setScope] = useState<ToolLibraryScope>(scopes[0] ?? 'project');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const noteError = note.trim().length < MIN_NOTE ? t('code.extensions.library.dialog.noteRequired') : null;
  const promote = useMutation({
    mutationFn: () =>
      api.promoteWrittenTool(projectId, {
        sessionId: candidate.sessionId,
        name: candidate.name,
        scope,
        scriptSha256: candidate.scriptSha256,
        reviewNote: note.trim(),
      }),
    onSuccess: async (tool) => {
      await feedback.refresh();
      feedback.done(t('code.extensions.library.promoted', { name: tool.name, version: String(tool.version) }));
      onClose();
    },
    onError: (error) => {
      feedback.failed(t('code.extensions.library.failed'), error);
    },
  });
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('code.extensions.library.dialog.title', { name: candidate.name })}
      description={t('code.extensions.library.dialog.description')}
      submitLabel={t('code.extensions.library.dialog.submit')}
      pending={promote.isPending}
      size="lg"
      errors={tried && noteError !== null ? [{ fieldId: 'code-tool-note', message: noteError }] : []}
      onSubmit={() => {
        setTried(true);
        if (noteError === null) promote.mutate();
      }}
    >
      <Stack gap="3">
        <Text tone="muted">{candidate.description}</Text>
        <CodeBlock code={candidate.script} language={candidate.language}>
          {candidate.script}
        </CodeBlock>
        <Select
          id="code-tool-scope"
          label={t('code.extensions.library.dialog.scope')}
          value={scope}
          options={scopes.map((value) => ({ value, label: t(`code.extensions.library.scope.${value}`) }))}
          onChange={setScope}
        />
        <TextArea
          id="code-tool-note"
          label={t('code.extensions.library.dialog.note')}
          description={t('code.extensions.library.dialog.noteDescription')}
          value={note}
          rows={3}
          required
          {...(tried && noteError !== null ? { error: noteError } : {})}
          onChange={setNote}
        />
      </Stack>
    </FormDialog>
  );
}
