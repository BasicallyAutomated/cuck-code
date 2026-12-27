/**
 * The report flow (capability `moderation.report`) for any target, as one component the features render while a
 * report is open: the library's ReportDialog with the registry's reasons for the target kind, "also block" when a
 * person is behind it (and `moderation.blockMute` is on), the moderation contact, `createReport`, then the receipt
 * (what happens next; "View your reports" opens the settings, where the section lists them). A failure keeps the
 * form and says why.
 */
import { MODERATION_CONTACT, REPORT_DETAILS_MAX } from '../../../config/moderation.ts';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { ReportTarget } from '../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../copy/index.ts';
import { ModerationContact, ReportDialog, type ReportReceiptProps } from '@cuckcode/ui';
import { toApiErrorBody } from '../shell/index.ts';
import { useSettingsDialog } from '../shell/settings-dialog.ts';
import { useCreateReport } from './queries.ts';
import { DETAILS_REQUIRED, reasonOptions } from './words.ts';

export interface ReportFlowProps {
  /** What is reported; null while no report is open (the dialog is closed). */
  readonly target: ReportTarget | null;
  /** The dialog's title ("Report message"). */
  readonly title: CopyText;
  /** The person behind the target (its author, or the person reported): offers "Also block {name}". */
  readonly person?: string | null;
  readonly onClose: () => void;
}

export function ReportFlow({ target, title, person = null, onClose }: ReportFlowProps) {
  const t = useCopy();
  const report = useCreateReport();
  const settings = useSettingsDialog();
  const sent = report.isSuccess ? report.variables : undefined;
  const blockedToo = sent?.alsoBlock === true && person !== null;
  const receipt: ReportReceiptProps | null =
    sent === undefined
      ? null
      : {
          title: t('moderation.report.receipt.title'),
          description: t('moderation.report.receipt.description'),
          steps: [
            t('moderation.report.receipt.review'),
            t('moderation.report.receipt.notify'),
            ...(blockedToo ? [t('moderation.report.receipt.blocked', { name: person })] : []),
          ],
          actions: [
            {
              id: 'reports',
              label: t('moderation.report.receipt.yourReports'),
              onSelect: () => {
                onClose();
                report.reset();
                settings.show('privacy/moderation-reports');
              },
            },
          ],
        };
  const close = (): void => {
    onClose();
    report.reset();
  };
  return (
    <ReportDialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={title}
      description={t('moderation.report.description')}
      reasons={reasonOptions(target?.kind ?? 'message')}
      detailsRequiredFor={DETAILS_REQUIRED}
      detailsMax={REPORT_DETAILS_MAX}
      {...(person !== null &&
      CAPABILITIES.moderation.blockMute &&
      (target?.kind === 'message' || target?.kind === 'person')
        ? { blockLabel: t('moderation.report.block', { name: person }) }
        : {})}
      pending={report.isPending}
      error={
        report.isError
          ? t('moderation.report.failed', { reason: t(`errors.code.${toApiErrorBody(report.error).code}`) })
          : null
      }
      receipt={receipt}
      onSubmit={(submission) => {
        if (target === null) return;
        report.mutate({ target, ...submission, alsoBlock: submission.alsoBlock });
      }}
      contact={
        <ModerationContact
          text={t('moderation.contact.text')}
          email={MODERATION_CONTACT.email}
          emailLabel={t('moderation.contact.email')}
          guidelinesUrl={MODERATION_CONTACT.guidelinesUrl}
          guidelinesLabel={t('moderation.contact.guidelines')}
        />
      }
    />
  );
}
