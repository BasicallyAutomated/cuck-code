/**
 * Send feedback (capability `help.feedback`; its own lazy chunk): the library's FeedbackForm in a Dialog, with
 * screenshots through the uploads API (`help.feedbackScreenshot`) and the diagnostics preview, built once when the
 * dialog opens so what is shown is exactly what is sent. On success a toast thanks the person and the dialog closes;
 * a failure keeps everything as typed and says so. `?feedback=other` is Contact support (another title, "Something
 * else" chosen).
 */
import { useMutation } from '@tanstack/react-query';
import { useId, useMemo, useState } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { FEEDBACK } from '../../../config/help.ts';
import type { FeedbackCategory, FeedbackRequest } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import {
  Button,
  DiagnosticsPreview,
  Dialog,
  FeedbackForm,
  FileDropzone,
  FileStatusList,
  Inline,
  Stack,
  useToast,
  type FeedbackCategoryOption,
  type FeedbackFormValue,
} from '@cuckcode/ui';
import { useServices } from '../services.ts';
import { toApiErrorBody, useShellLayout } from '../shell/index.ts';
import { collectDiagnostics, diagnosticsPayload } from './diagnostics.ts';
import { useScreenshots } from './use-screenshots.ts';

const CATEGORIES = ['bug', 'idea', 'praise', 'other'] as const satisfies readonly FeedbackCategory[];
const isCategory = (value: string): value is FeedbackCategory => (CATEGORIES as readonly string[]).includes(value);
const SCREENSHOT_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;

export interface FeedbackDialogProps {
  readonly open: boolean;
  /** `?feedback=<preset>`: a category to start with ('' for none; `other` is Contact support). */
  readonly preset: string;
  readonly onClose: () => void;
}

export function FeedbackDialog({ open, preset, onClose }: FeedbackDialogProps) {
  const t = useCopy();
  const { api, platform } = useServices();
  const { layout } = useShellLayout();
  const toast = useToast();
  const formId = useId();
  const support = preset === 'other';
  const [value, setValue] = useState<FeedbackFormValue<FeedbackCategory>>(() => ({
    category: isCategory(preset) ? preset : null,
    message: '',
    includeDiagnostics: false,
  }));
  // Once per opening (the dialog mounts with it): what is shown is what is sent.
  const [diagnostics] = useState(() => collectDiagnostics({ platform }));
  const screenshots = useScreenshots(FEEDBACK.maxScreenshots);
  const [waiting, setWaiting] = useState(false);

  const categories = useMemo<readonly FeedbackCategoryOption<FeedbackCategory>[]>(
    () =>
      CATEGORIES.map((category) => ({
        value: category,
        label: t(`help.feedback.categories.${category}.label`),
        description: t(`help.feedback.categories.${category}.description`),
      })),
    [t],
  );

  const send = useMutation({
    mutationFn: (request: FeedbackRequest) => api.sendFeedback(request),
    onSuccess: () => {
      toast.show({ tone: 'success', title: t('help.feedback.sent') });
      screenshots.clear();
      onClose();
    },
    onError: (error) => {
      toast.show({
        tone: 'danger',
        title: t('help.feedback.failed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
      });
    },
  });

  const submit = () => {
    if (value.category === null) return;
    if (screenshots.busy) {
      setWaiting(true);
      return;
    }
    setWaiting(false);
    send.mutate({
      category: value.category,
      message: value.message.trim(),
      attachmentIds: screenshots.attachmentIds,
      diagnostics: value.includeDiagnostics ? diagnostics : null,
    });
  };

  const diagnosticsPreview = (
    <DiagnosticsPreview
      label={t('help.feedback.diagnostics.label')}
      fields={[
        { id: 'version', label: t('help.feedback.diagnostics.appVersion'), value: diagnostics.appVersion },
        { id: 'platform', label: t('help.feedback.diagnostics.platform'), value: diagnostics.platform },
        { id: 'os', label: t('help.feedback.diagnostics.os'), value: diagnostics.os },
        { id: 'locale', label: t('help.feedback.diagnostics.locale'), value: diagnostics.locale },
        {
          id: 'route',
          label: t('help.feedback.diagnostics.route'),
          value: diagnostics.route ?? t('help.feedback.diagnostics.noRoute'),
        },
      ]}
      errors={diagnostics.recentErrors.map((error, index) => ({
        id: String(index),
        title: `${error.name}: ${error.message}`,
        at: error.at,
      }))}
      payload={diagnosticsPayload(diagnostics)}
    />
  );

  const attachment = CAPABILITIES.help.feedbackScreenshot ? (
    <Stack gap="2">
      <FileDropzone
        label={t('help.feedback.screenshot.label')}
        description={t('help.feedback.screenshot.description', { count: FEEDBACK.maxScreenshots })}
        accept={SCREENSHOT_TYPES}
        maxSize={FEEDBACK.maxScreenshotBytes}
        disabled={screenshots.count >= FEEDBACK.maxScreenshots}
        {...(waiting && screenshots.busy ? { error: t('help.feedback.screenshot.waiting') } : {})}
        onFiles={screenshots.add}
      />
      {screenshots.count === 0 ? null : (
        <FileStatusList label={t('help.feedback.screenshot.label')} items={screenshots.items} />
      )}
    </Stack>
  ) : undefined;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={support ? t('help.feedback.supportTitle') : t('help.feedback.title')}
      description={support ? t('help.feedback.supportDescription') : t('help.feedback.description')}
      size={layout === 'compact' ? 'full' : 'md'}
      footer={
        <Inline gap="2" justify="end" wrap>
          <Button variant="ghost" onClick={onClose}>
            {t('help.feedback.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={send.isPending}>
            {send.isPending ? t('ui.help.feedback.sending') : t('ui.help.feedback.submit')}
          </Button>
        </Inline>
      }
    >
      <FeedbackForm
        id={formId}
        hideSubmit
        value={value}
        onChange={setValue}
        categories={categories}
        onSubmit={submit}
        submitting={send.isPending}
        diagnostics={diagnosticsPreview}
        {...(attachment === undefined ? {} : { attachment })}
      />
    </Dialog>
  );
}
