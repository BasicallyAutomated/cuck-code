/**
 * The preview kinds the library ships (the registry's `previews`, ../registry.ts): one small component per kind of
 * `ApprovalPreviewDataMap` (src/api/contract/approval-requests.ts), each with a guard that checks the data's shape.
 * Data is shown as text, never as markup (an email body, an HTTP body and a command are plain, pre-wrapped text).
 * An unknown kind, or data a guard refuses, is drawn by KeyValuePreview.
 */
import type { ApprovalData } from '../../contract/app-contract.generated.ts';
import { t } from '../../adapters/strings.ts';
import { LOCALE } from '../../strings/locale.ts';
import type { ApprovalPreviewProps, DescriptionItem } from '../../types.ts';
import { DiffHunks } from '../../Code/DiffHunks/DiffHunks.tsx';
import { DescriptionList } from '../../DescriptionList/DescriptionList.tsx';
import { MoneyText } from '../../Finance/MoneyText/MoneyText.tsx';
import { formatCount, pluralForm } from '../../lib/count.ts';
import { formatInstant } from '../../lib/instant-format.ts';
import { Text } from '../../Text/Text.tsx';
import { type Data, isRecord, valueText, microsToMoney } from './data.ts';
import styles from './previews.module.css';

const formatBytes = (bytes: number): string =>
  new Intl.NumberFormat(LOCALE, { style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 }).format(bytes / 1e6);

const safeInstant = (iso: string): string => (Number.isNaN(Date.parse(iso)) ? iso : formatInstant(iso, 'dateTime'));

/* ── the previews ─────────────────────────────────────────────────────────────────────────────────────────────── */

function Pre({ children }: { readonly children: string }) {
  return <pre className={styles['pre']}>{children}</pre>;
}

export function DiffPreview({ data }: ApprovalPreviewProps<Data<'diff'>>) {
  return <DiffHunks label={t('ui.approval.preview.diff', { path: data.path })} hunks={data.hunks} collapsedLines={8} />;
}

export function CommandPreview({ data }: ApprovalPreviewProps<Data<'command'>>) {
  return (
    <div className={styles['stack']}>
      <Pre>{`$ ${data.command}`}</Pre>
      {data.cwd === undefined ? null : (
        <Text size="xs" tone="muted">
          {t('ui.approval.preview.command.cwd', { cwd: data.cwd })}
        </Text>
      )}
    </div>
  );
}

export function EmailPreview({ data }: ApprovalPreviewProps<Data<'email'>>) {
  const items: DescriptionItem[] = [
    { id: 'to', term: t('ui.approval.preview.email.to'), details: data.to.join(', ') },
    ...(data.cc === undefined || data.cc.length === 0
      ? []
      : [{ id: 'cc', term: t('ui.approval.preview.email.cc'), details: data.cc.join(', ') }]),
    { id: 'subject', term: t('ui.approval.preview.email.subject'), details: data.subject },
  ];
  return (
    <div className={styles['stack']}>
      <DescriptionList items={items} layout="columns" />
      <div className={styles['letter']} aria-label={t('ui.approval.preview.email.body')} role="group">
        <Text as="p" size="sm" preserveLines>
          {data.body}
        </Text>
      </div>
    </div>
  );
}

export function CalendarPreview({ data }: ApprovalPreviewProps<Data<'calendar_event'>>) {
  const items: DescriptionItem[] = [
    {
      id: 'when',
      term: t('ui.approval.preview.calendar.when'),
      details: t('ui.approval.preview.calendar.range', { start: safeInstant(data.start), end: safeInstant(data.end) }),
    },
    ...(data.location === undefined
      ? []
      : [{ id: 'where', term: t('ui.approval.preview.calendar.where'), details: data.location }]),
    ...(data.attendees === undefined || data.attendees.length === 0
      ? []
      : [{ id: 'attendees', term: t('ui.approval.preview.calendar.attendees'), details: data.attendees.join(', ') }]),
  ];
  return (
    <div className={styles['stack']}>
      <Text as="p" size="sm" weight="semibold">
        {data.title}
      </Text>
      <DescriptionList items={items} layout="columns" />
    </div>
  );
}

export function HttpPreview({ data }: ApprovalPreviewProps<Data<'http_request'>>) {
  const headers = Object.entries(data.headers ?? {});
  return (
    <div className={styles['stack']}>
      <Pre>{`${data.method.toUpperCase()} ${data.url}`}</Pre>
      {headers.length === 0 ? null : (
        <DescriptionList
          label={t('ui.approval.preview.http.headers')}
          layout="columns"
          items={headers.map(([name, value]) => ({ id: name, term: name, details: value }))}
        />
      )}
      {data.body === undefined || data.body === '' ? null : (
        <div role="group" aria-label={t('ui.approval.preview.http.body')}>
          <Pre>{data.body}</Pre>
        </div>
      )}
    </div>
  );
}

export function PaymentPreview({ data }: ApprovalPreviewProps<Data<'payment'>>) {
  const items: DescriptionItem[] = [
    { id: 'payee', term: t('ui.approval.preview.payment.payee'), details: data.payee },
    ...(data.lines ?? []).map((line, index) => ({
      id: `line-${String(index)}`,
      term: line.label,
      details: <MoneyText value={microsToMoney(line.amountMicros, data.currency)} />,
    })),
    ...(data.method === undefined
      ? []
      : [{ id: 'method', term: t('ui.approval.preview.payment.method'), details: data.method }]),
  ];
  return (
    <div className={styles['stack']}>
      <div className={styles['total']}>
        <Text size="xs" tone="muted">
          {t('ui.approval.preview.payment.total')}
        </Text>
        <MoneyText value={microsToMoney(data.amountMicros, data.currency)} size="xl" weight="semibold" />
      </div>
      <DescriptionList items={items} layout="columns" />
    </div>
  );
}

export function FilePreview({ data }: ApprovalPreviewProps<Data<'file_operation'>>) {
  const count = data.paths.length;
  const many = pluralForm(count) === 'one' ? 'one' : 'other';
  return (
    <div className={styles['stack']}>
      <Text as="p" size="sm" weight="semibold">
        {t('ui.approval.preview.file.summary', {
          operation: t(`ui.approval.preview.file.operation.${data.operation}`),
          files: t(`ui.approval.preview.file.files.${many}`, { count: formatCount(count) }),
        })}
      </Text>
      <ul className={styles['paths']}>
        {data.paths.map((path) => (
          <li key={path} className={styles['path']}>
            {path}
          </li>
        ))}
      </ul>
      {data.destination === undefined ? null : (
        <Text size="sm">{t('ui.approval.preview.file.destination', { path: data.destination })}</Text>
      )}
      {data.bytes === undefined ? null : (
        <Text size="xs" tone="muted">
          {t('ui.approval.preview.file.size', { size: formatBytes(data.bytes) })}
        </Text>
      )}
    </div>
  );
}

/** Field titles from the request's form when it has one, else the argument's own name. */
export function FormPreview({ data, request }: ApprovalPreviewProps<ApprovalData>) {
  const properties = request.fields?.properties ?? {};
  return (
    <DescriptionList
      layout="properties"
      items={Object.entries(data).map(([name, value]) => ({
        id: name,
        term: properties[name]?.title ?? name,
        details: valueText(value),
      }))}
    />
  );
}

export function PlanPreview({ data }: ApprovalPreviewProps<Data<'plan'>>) {
  return (
    <div className={styles['stack']}>
      <ol className={styles['steps']} aria-label={t('ui.approval.preview.plan.steps')}>
        {data.steps.map((step, index) => (
          <li key={`${String(index)}:${step}`}>{step}</li>
        ))}
      </ol>
      {data.questions === undefined || data.questions.length === 0 ? null : (
        <div role="group" aria-label={t('ui.approval.preview.plan.questions')}>
          <ul className={styles['questions']}>
            {data.questions.map((question) => (
              <li key={question}>{question}</li>
            ))}
          </ul>
        </div>
      )}
      {data.estimate === undefined ? null : (
        <Text size="xs" tone="muted">
          {t('ui.approval.preview.plan.estimate', { estimate: data.estimate })}
        </Text>
      )}
    </div>
  );
}

/** Any object as name → value rows (the fallback of every kind). Non-objects show as one value. */
export function KeyValuePreview({ data }: ApprovalPreviewProps) {
  if (!isRecord(data)) {
    return data === undefined || data === null ? (
      <Text size="sm" tone="muted">
        {t('ui.approval.preview.empty')}
      </Text>
    ) : (
      <Pre>{valueText(data)}</Pre>
    );
  }
  const entries = Object.entries(data);
  if (entries.length === 0) {
    return (
      <Text size="sm" tone="muted">
        {t('ui.approval.preview.empty')}
      </Text>
    );
  }
  return (
    <DescriptionList
      layout="properties"
      items={entries.map(([name, value]) => ({
        id: name,
        term: name,
        details: <span className={styles['value']}>{valueText(value)}</span>,
      }))}
    />
  );
}
