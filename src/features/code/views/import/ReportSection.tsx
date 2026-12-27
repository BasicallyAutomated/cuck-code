/**
 * One section of the import report (A2d.7): its entries, each kept or left out and editable while the section waits
 * for a decision, and Accept / Drop. A decision replaces the cached report with the server's answer; a refusal is
 * shown in place. A decided section shows what was decided and nothing to press.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Badge, Button, Callout, Card, Checkbox, Heading, Inline, Stack, Text, TextArea } from '@cuckcode/ui';
import type { CodeImportEntry, CodeImportReport, CodeImportSection } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { formatCount, toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { reportKey } from './import-queries.ts';

const DECISION_TONE = { pending: 'warning', accepted: 'success', dropped: 'neutral' } as const;

export function ReportSection({
  report,
  section,
}: {
  readonly report: CodeImportReport;
  readonly section: CodeImportSection;
}) {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const headingId = useId();
  const [omitted, setOmitted] = useState<ReadonlySet<string>>(new Set());
  const [edits, setEdits] = useState<ReadonlyMap<string, string>>(new Map());
  const open = section.decision === 'pending';
  const decide = useMutation({
    mutationFn: (decision: 'accepted' | 'dropped') =>
      api.decideCodeImportSection(report.importId, report.itemId, section.key, {
        decision,
        ...(decision === 'accepted' ? { omit: [...omitted] } : {}),
        ...(decision === 'accepted' && edits.size > 0 ? { edits: [...edits].map(([id, body]) => ({ id, body })) } : {}),
      }),
    onSuccess: (next) => {
      client.setQueryData(reportKey(report.importId, report.itemId), next);
    },
  });
  const failure = decide.error === null ? null : toApiErrorBody(decide.error);
  return (
    <Card as="li" aria-labelledby={headingId}>
      <Stack gap="3">
        <Inline gap="2" align="center" wrap>
          <Heading level={3} size="sm" id={headingId}>
            {t(`code.imports.report.section.${section.key}`)}
          </Heading>
          <Badge tone={DECISION_TONE[section.decision]}>{t(`code.imports.report.decision.${section.decision}`)}</Badge>
        </Inline>
        {section.note === null ? null : (
          <Text size="sm" tone="muted">
            {section.note}
          </Text>
        )}
        {section.unchanged > 0 ? (
          <Text size="sm" tone="muted">
            {t('code.imports.report.unchanged', { count: formatCount(section.unchanged) })}
          </Text>
        ) : null}
        <Stack as="ul" gap="3">
          {section.entries.map((entry) => (
            <EntryRow
              key={entry.id}
              entry={entry}
              open={open}
              included={!omitted.has(entry.id)}
              body={edits.get(entry.id) ?? entry.body}
              onInclude={(include) => {
                setOmitted((current) => {
                  const next = new Set(current);
                  if (include) next.delete(entry.id);
                  else next.add(entry.id);
                  return next;
                });
              }}
              onEdit={(body) => {
                setEdits((current) => new Map(current).set(entry.id, body));
              }}
            />
          ))}
        </Stack>
        {open ? (
          <Inline gap="2" wrap>
            <Button
              variant="primary"
              icon="check"
              loading={decide.isPending && decide.variables === 'accepted'}
              disabled={decide.isPending}
              onClick={() => {
                decide.mutate('accepted');
              }}
            >
              {t('code.imports.report.accept')}
            </Button>
            <Button
              variant="secondary"
              icon="close"
              loading={decide.isPending && decide.variables === 'dropped'}
              disabled={decide.isPending}
              onClick={() => {
                decide.mutate('dropped');
              }}
            >
              {t('code.imports.report.drop')}
            </Button>
          </Inline>
        ) : null}
        {failure === null || decide.isPending ? null : (
          <Callout tone="danger" icon="warning" title={t('code.imports.report.failed')}>
            <Text size="sm">{failure.message}</Text>
          </Callout>
        )}
      </Stack>
    </Card>
  );
}

function EntryRow({
  entry,
  open,
  included,
  body,
  onInclude,
  onEdit,
}: {
  readonly entry: CodeImportEntry;
  readonly open: boolean;
  readonly included: boolean;
  readonly body: string;
  readonly onInclude: (include: boolean) => void;
  readonly onEdit: (body: string) => void;
}) {
  const t = useCopy();
  const [editing, setEditing] = useState(false);
  const fieldId = useId();
  return (
    <Stack as="li" gap="2">
      <Inline gap="2" align="center" wrap>
        {open ? (
          <Checkbox
            label={t('code.imports.report.include', { title: entry.title })}
            checked={included}
            onChange={onInclude}
          />
        ) : (
          <Text weight="medium">{entry.title}</Text>
        )}
        <Badge tone={entry.change === 'new' ? 'accent' : 'warning'}>
          {t(`code.imports.report.change.${entry.change}`)}
        </Badge>
        {entry.memory === null ? null : (
          <Text size="sm" tone="muted">
            {t('code.imports.report.confidence', { value: formatCount(Math.round(entry.memory.confidence * 100)) })}
          </Text>
        )}
        {entry.memory?.personal === true ? <Badge tone="neutral">{t('code.imports.report.personal')}</Badge> : null}
      </Inline>
      {editing ? (
        <TextArea
          id={fieldId}
          label={t('code.imports.report.editLabel', { title: entry.title })}
          value={body}
          onChange={onEdit}
          rows={6}
        />
      ) : (
        <Text size="sm" preserveLines>
          {body}
        </Text>
      )}
      {entry.source === null ? null : (
        <Text size="sm" tone="muted" mono>
          {t('code.imports.report.from', { source: entry.source })}
        </Text>
      )}
      {open && included ? (
        <Inline gap="2">
          <Button
            variant="ghost"
            icon={editing ? 'check' : 'edit'}
            onClick={() => {
              setEditing((value) => !value);
            }}
          >
            {t(editing ? 'code.imports.report.editDone' : 'code.imports.report.edit')}
          </Button>
        </Inline>
      ) : null}
    </Stack>
  );
}
