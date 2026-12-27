/**
 * Reviewing a hook (A5.2): the exact command it runs, in the project's sandbox, and whether to turn it on. The review
 * names the command's SHA-256 as this dialog read it, so a command changed in the meantime is refused, never
 * reviewed unseen.
 */
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import type { CodeHook } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Checkbox, CodeBlock, FormDialog, Stack, Text } from '@cuckcode/ui';
import { useExtensionFeedback } from './queries.ts';

export function ReviewHookDialog({
  hook,
  projectId,
  onClose,
  onReviewed,
}: {
  readonly hook: CodeHook;
  readonly projectId: string;
  readonly onClose: () => void;
  readonly onReviewed: () => Promise<void>;
}) {
  const t = useCopy();
  const { api } = useServices();
  const feedback = useExtensionFeedback(projectId, 'hooks');
  const [enable, setEnable] = useState(true);
  const review = useMutation({
    mutationFn: () => api.reviewCodeHook(projectId, hook.id, { commandSha256: hook.commandSha256, enable }),
    onSuccess: onReviewed,
    onError: (error) => {
      feedback.failed(t('code.extensions.hooks.failed'), error);
    },
  });
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('code.extensions.hooks.reviewDialog.title')}
      description={t('code.extensions.hooks.reviewDialog.description')}
      submitLabel={t('code.extensions.hooks.reviewDialog.submit')}
      pending={review.isPending}
      onSubmit={() => {
        review.mutate();
      }}
      size="lg"
    >
      <Stack gap="3">
        <Text weight="semibold">{t(`code.extensions.hooks.event.${hook.event}`)}</Text>
        <Text tone="muted">{hook.matcher ?? t('code.extensions.hooks.everyTool')}</Text>
        <CodeBlock code={hook.command} language="shell">
          {hook.command}
        </CodeBlock>
        <Checkbox label={t('code.extensions.hooks.reviewDialog.enable')} checked={enable} onChange={setEnable} />
      </Stack>
    </FormDialog>
  );
}
