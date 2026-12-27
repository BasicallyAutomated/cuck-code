/**
 * The acceptance list (round two, A5.46): how many items pass, each item with its state in words and a badge, how it
 * is checked and its last run (the output behind a disclosure), the frozen spec, and the agent's proposed changes with
 * Accept and Drop for a person who may change the project. Draws from data only (./AcceptanceView.tsx loads it); its
 * states are loading, error, empty (no list and no proposal) and populated.
 */
import {
  Badge,
  Button,
  Callout,
  CodeBlock,
  Disclosure,
  Heading,
  Inline,
  ListRow,
  RowList,
  Stack,
  Text,
} from '@cuckcode/ui';
import type {
  CodeAcceptanceItem,
  CodeAcceptanceProposal,
  CodeAcceptanceState,
  CodeAcceptanceView,
} from '../../../../api/contract/index.ts';
import { formatCount } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';

export interface AcceptanceProps {
  readonly view: CodeAcceptanceView;
  /** The proposal being answered now, if any. */
  readonly answering: string | null;
  readonly onAnswer: (proposalId: string, accept: boolean) => void;
}

const TONE: Readonly<Record<CodeAcceptanceState, 'success' | 'danger' | 'warning'>> = {
  passing: 'success',
  failing: 'danger',
  unverified: 'warning',
  unapproved: 'warning',
  missing: 'danger',
};

function ItemRow({ item }: { readonly item: CodeAcceptanceItem }) {
  const t = useCopy();
  const verify =
    item.verify.kind === 'command'
      ? t('acceptance.verify.command', { command: item.verify.value })
      : t('acceptance.verify.check', { check: item.verify.value });
  const run = item.lastRun;
  const runLine =
    run === null
      ? t('acceptance.run.never')
      : run.passed
        ? t('acceptance.run.passed')
        : run.exitCode === null
          ? t('acceptance.run.unfinished')
          : t('acceptance.run.failed', { code: String(run.exitCode) });
  const hint =
    item.state === 'unverified' || item.state === 'unapproved' || item.state === 'missing'
      ? t(`acceptance.stateHint.${item.state}`)
      : null;
  return (
    <ListRow
      title={item.title}
      description={hint === null ? verify : `${verify} · ${hint}`}
      badges={
        <Inline gap="1">
          <Badge tone="neutral">{t('acceptance.verbatim', { text: item.id })}</Badge>
          <Badge tone={TONE[item.state]}>{t(`acceptance.state.${item.state}`)}</Badge>
        </Inline>
      }
      meta={[{ id: 'run', label: runLine, ...(run === null ? {} : { time: run.at }) }]}
    />
  );
}

function ProposalCard({
  proposal,
  canDecide,
  answering,
  onAnswer,
}: {
  readonly proposal: CodeAcceptanceProposal;
  readonly canDecide: boolean;
  readonly answering: boolean;
  readonly onAnswer: AcceptanceProps['onAnswer'];
}) {
  const t = useCopy();
  const lines = [
    ...proposal.add.map((item) => t('acceptance.proposals.add', { id: item.id, title: item.title })),
    ...proposal.change.map((item) => t('acceptance.proposals.change', { id: item.id, title: item.title })),
    ...proposal.remove.map((id) => t('acceptance.proposals.remove', { id })),
    ...(proposal.init === null
      ? []
      : [
          proposal.init.value === null
            ? t('acceptance.proposals.initNone')
            : t('acceptance.proposals.init', { command: proposal.init.value }),
        ]),
    ...(proposal.smoke === null
      ? []
      : [
          proposal.smoke.value === null
            ? t('acceptance.proposals.smokeNone')
            : t('acceptance.proposals.smoke', { command: proposal.smoke.value }),
        ]),
  ];
  return (
    <Stack gap="2">
      <Inline gap="2">
        <Badge tone={proposal.status === 'pending' ? 'warning' : 'neutral'}>
          {t(`acceptance.proposals.${proposal.status}`)}
        </Badge>
        <Text tone="muted">{proposal.reason}</Text>
      </Inline>
      <Stack gap="1">
        {lines.map((line) => (
          <Text key={line}>{line}</Text>
        ))}
      </Stack>
      {proposal.status === 'pending' && canDecide ? (
        <Inline gap="2">
          <Button
            variant="primary"
            loading={answering}
            disabled={answering}
            onClick={() => {
              onAnswer(proposal.id, true);
            }}
          >
            {t('acceptance.proposals.accept')}
          </Button>
          <Button
            disabled={answering}
            onClick={() => {
              onAnswer(proposal.id, false);
            }}
          >
            {t('acceptance.proposals.drop')}
          </Button>
        </Inline>
      ) : null}
    </Stack>
  );
}

export function Acceptance({ view, answering, onAnswer }: AcceptanceProps) {
  const t = useCopy();
  const pending = view.proposals.filter((proposal) => proposal.status === 'pending');
  return (
    <Stack gap="4">
      <Stack gap="1">
        <Heading level={3} size="md">
          {t('acceptance.summary', {
            passing: formatCount(view.counts.passing),
            total: formatCount(view.counts.total),
          })}
        </Heading>
        <Text tone="muted">{view.enforced ? t('acceptance.enforced') : t('acceptance.notEnforced')}</Text>
        {view.init === null ? null : (
          <Text mono size="sm">
            {t('acceptance.commands.init', { command: view.init })}
          </Text>
        )}
        {view.smoke === null ? null : (
          <Text mono size="sm">
            {t('acceptance.commands.smoke', { command: view.smoke })}
          </Text>
        )}
        {view.commandsChanged ? <Text tone="muted">{t('acceptance.commands.changed')}</Text> : null}
      </Stack>
      {view.error === null ? null : <Callout tone="danger">{t('acceptance.invalid', { error: view.error })}</Callout>}
      {view.items.length === 0 ? null : (
        <RowList label={t('acceptance.items.title')}>
          {view.items.map((item) => (
            <ItemRow key={item.id} item={item} />
          ))}
        </RowList>
      )}
      {view.items.map((item) =>
        item.lastRun === null || item.lastRun.output === '' ? null : (
          <Disclosure
            key={item.id}
            showLabel={t('acceptance.run.show', { id: item.id })}
            hideLabel={t('acceptance.run.hide', { id: item.id })}
            lazy
          >
            <CodeBlock code={item.lastRun.output} collapsedLines={12}>
              {item.lastRun.output}
            </CodeBlock>
          </Disclosure>
        ),
      )}
      <Stack gap="2">
        <Heading level={3} size="md">
          {t('acceptance.proposals.title')}
        </Heading>
        {pending.length === 0 && view.proposals.length === 0 ? (
          <Text tone="muted">{t('acceptance.proposals.none')}</Text>
        ) : null}
        {!view.canDecide && pending.length > 0 ? <Text tone="muted">{t('acceptance.proposals.readOnly')}</Text> : null}
        {view.proposals.map((proposal) => (
          <ProposalCard
            key={proposal.id}
            proposal={proposal}
            canDecide={view.canDecide}
            answering={answering === proposal.id}
            onAnswer={onAnswer}
          />
        ))}
      </Stack>
      {view.spec === null ? null : (
        <Stack gap="2">
          <Heading level={3} size="md">
            {t('acceptance.spec.title')}
          </Heading>
          {view.specChanged ? <Text tone="muted">{t('acceptance.spec.changed')}</Text> : null}
          <Disclosure showLabel={t('acceptance.spec.show')} hideLabel={t('acceptance.spec.hide')} lazy>
            <CodeBlock language="markdown" code={view.spec} collapsedLines={20}>
              {view.spec}
            </CodeBlock>
          </Disclosure>
        </Stack>
      )}
    </Stack>
  );
}
