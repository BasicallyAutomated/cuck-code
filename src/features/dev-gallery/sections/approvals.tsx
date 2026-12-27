/**
 * The "Approvals" gallery section: the approval card kit live. A playground (any sample request, any preset, read-only,
 * a failing or slow server, compact, a required reject comment, no countdown) whose decisions come back as the server
 * would answer them; the seven presets; decided outcomes; the key-value fallback for an unknown preview kind and the
 * same kind registered; a layout of one's own from ApprovalCard's parts; the research plan and sources cards; the
 * approvals center's row and batch bar; the trust-policy and routing editors.
 */
import { useState } from 'react';
import { t, type CopyText } from '../../../copy/index.ts';
import {
  APPROVAL_SAMPLE_NOW,
  approvalSample,
  approvalSampleDecided,
  APPROVALS_PEOPLE,
  RESEARCH_SAMPLE,
} from '../../../mocks/approvals.mock.ts';
import type { ApprovalRequest } from '../../../api/contract/index.ts';
import {
  ActionApprovalCard,
  ApprovalBatchBar,
  ApprovalCard,
  ApprovalProvider,
  ApprovalQueueRow,
  ApprovalRoutingEditor,
  APPROVAL_REGISTRY,
  Button,
  CheckboxGroup,
  defineApprovalPreviewKind,
  DescriptionList,
  extendApprovalRegistry,
  Grid,
  Inline,
  PlanApprovalCard,
  RowList,
  Select,
  SourcesProgressCard,
  Stack,
  Text,
  toRespondToApproval,
  TrustPolicyEditor,
  useApproval,
  type ApprovalDecisionDraft,
  type ApprovalPresetId,
  type ApprovalRoutingDraft,
  type TrustPolicyDraft,
} from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';

const now = () => APPROVAL_SAMPLE_NOW;

const REQUESTS = {
  email: 'appr-dry-1',
  command: 'appr-cmd-1',
  diff: 'appr-diff-1',
  calendar: 'appr-cal-1',
  http: 'appr-http-1',
  payment: 'appr-pay-1',
  file: 'appr-file-1',
  form: 'appr-form-1',
  custom: 'appr-custom-1',
} as const;
type RequestKey = keyof typeof REQUESTS;

const PRESETS = {
  auto: null,
  confirm: 'confirm',
  permission: 'permission',
  reviewEdit: 'review-edit',
  choice: 'choice',
  multiStep: 'multi-step',
  payment: 'payment',
  destructive: 'destructive',
} as const satisfies Record<string, ApprovalPresetId | null>;
type PresetKey = keyof typeof PRESETS;

const OPTIONS = ['readOnly', 'failFirst', 'slow', 'compact', 'requireComment', 'noTimer'] as const;
type OptionKey = (typeof OPTIONS)[number];

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

function Playground() {
  const [requestKey, setRequestKey] = useState<RequestKey>('email');
  const [presetKey, setPresetKey] = useState<PresetKey>('auto');
  const [options, setOptions] = useState<readonly OptionKey[]>([]);
  const [request, setRequest] = useState<ApprovalRequest>(() => approvalSample(REQUESTS.email));
  const [sent, setSent] = useState<ApprovalDecisionDraft | null>(null);
  const [failures, setFailures] = useState(0);
  const on = (option: OptionKey) => options.includes(option);
  const reset = (key: RequestKey = requestKey) => {
    setRequest(approvalSample(REQUESTS[key]));
    setSent(null);
    setFailures(0);
  };
  const decide = async (draft: ApprovalDecisionDraft) => {
    setSent(draft);
    if (on('slow')) await wait(2_000);
    if (on('failFirst') && failures === 0) {
      setFailures(1);
      throw new Error('The sample server failed once.');
    }
    setRequest((current) => approvalSampleDecided(current, draft));
  };
  const preset = PRESETS[presetKey];
  return (
    <Stack gap="4">
      <Grid gap="4" minColumn="sm">
        <Select
          label={t('gallery.approvals.playground.request')}
          value={requestKey}
          options={Object.keys(REQUESTS).map((key) => ({
            value: key as RequestKey,
            label: t(`gallery.approvals.playground.requests.${key as RequestKey}`),
          }))}
          onChange={(key: RequestKey) => {
            setRequestKey(key);
            reset(key);
          }}
        />
        <Select
          label={t('gallery.approvals.playground.preset')}
          value={presetKey}
          options={Object.keys(PRESETS).map((key) => ({
            value: key as PresetKey,
            label: t(`gallery.approvals.playground.presets.${key as PresetKey}`),
          }))}
          onChange={setPresetKey}
        />
      </Grid>
      <CheckboxGroup
        label={t('gallery.approvals.playground.options')}
        columns={2}
        groups={[
          {
            id: 'options',
            options: OPTIONS.map((option) => ({
              value: option,
              label: t(`gallery.approvals.playground.option.${option}`),
            })),
          },
        ]}
        value={options}
        onChange={setOptions}
      />
      <ActionApprovalCard
        // A new preset or behaviour starts a fresh card (its own edits, comment and countdown).
        key={`${request.id}-${presetKey}-${options.join(',')}`}
        request={request}
        {...(preset === null ? {} : { preset })}
        overrides={{
          ...(on('requireComment') ? { requireCommentOnReject: true } : {}),
          ...(on('noTimer') ? { timer: false } : {}),
        }}
        {...(on('readOnly') ? {} : { onDecision: decide })}
        compact={on('compact')}
        now={now}
      />
      <Inline gap="2" wrap>
        <Button
          variant="secondary"
          icon="regenerate"
          onClick={() => {
            reset();
          }}
        >
          {t('gallery.approvals.playground.reset')}
        </Button>
      </Inline>
      {sent === null ? null : (
        <Text as="p" size="sm" mono>
          {t('gallery.approvals.playground.sent', { body: JSON.stringify(toRespondToApproval(sent)) })}
        </Text>
      )}
    </Stack>
  );
}

const PRESET_SAMPLES: readonly { readonly id: string; readonly preset: ApprovalPresetId }[] = [
  { id: 'appr-cal-1', preset: 'confirm' },
  { id: 'appr-cmd-1', preset: 'permission' },
  { id: 'appr-dry-2', preset: 'review-edit' },
  { id: 'appr-form-1', preset: 'choice' },
  { id: 'appr-diff-1', preset: 'multi-step' },
  { id: 'appr-pay-1', preset: 'payment' },
  { id: 'appr-file-1', preset: 'destructive' },
];

/** A team's own compact layout: the header, the actions and the outcome (no preview). */
function OwnLayout({ request }: { readonly request: ApprovalRequest }) {
  const [current, setCurrent] = useState(request);
  const approval = useApproval({
    request: current,
    preset: 'confirm',
    onDecision: (draft) => {
      setCurrent((value) => approvalSampleDecided(value, draft));
    },
    now,
  });
  return (
    <ApprovalCard.Frame approval={approval} compact>
      <ApprovalCard.Header approval={approval} hideRequester />
      <ApprovalCard.Timer approval={approval} />
      <ApprovalCard.Comment approval={approval} />
      <ApprovalCard.Actions approval={approval} />
      <ApprovalCard.Status request={current} />
    </ApprovalCard.Frame>
  );
}

interface VaultSecret {
  readonly secret: string;
  readonly purpose: string;
  readonly ttl: string;
}

const isVaultSecret = (data: unknown): data is VaultSecret =>
  typeof data === 'object' &&
  data !== null &&
  ['secret', 'purpose', 'ttl'].every((key) => typeof (data as Record<string, unknown>)[key] === 'string');

/** The recipe's first example (docs/recipes/build-your-own-approval.md): a preview kind of one's own. */
const CUSTOM_REGISTRY = extendApprovalRegistry(APPROVAL_REGISTRY, {
  previews: {
    vault_secret: defineApprovalPreviewKind<VaultSecret>({
      accepts: isVaultSecret,
      icon: 'warning',
      component: ({ data }) => (
        <DescriptionList
          layout="properties"
          items={[
            { id: 'secret', term: t('gallery.approvals.vault.secret'), details: data.secret },
            { id: 'purpose', term: t('gallery.approvals.vault.purpose'), details: data.purpose },
            { id: 'ttl', term: t('gallery.approvals.vault.ttl'), details: data.ttl },
          ]}
        />
      ),
    }),
  },
});

function Queue() {
  const rows = ['appr-dry-1', 'appr-http-1', 'appr-cal-1', 'appr-pay-1'].map((id) => approvalSample(id));
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set(['appr-dry-1', 'appr-pay-1']));
  const [active, setActive] = useState('appr-http-1');
  const lowRisk = rows.filter((row) => selected.has(row.id) && row.risk === 'low').length;
  return (
    <Stack gap="3">
      <ApprovalBatchBar
        selected={selected.size}
        approvable={lowRisk}
        onApprove={() => {
          setSelected(new Set());
        }}
        onReject={() => {
          setSelected(new Set());
        }}
        onClear={() => {
          setSelected(new Set());
        }}
      />
      <RowList label={t('gallery.approvals.queue.label')}>
        {rows.map((row) => (
          <ApprovalQueueRow
            key={row.id}
            request={row}
            selected={selected.has(row.id)}
            onSelectedChange={(on) => {
              setSelected((current) => {
                const next = new Set(current);
                if (on) next.add(row.id);
                else next.delete(row.id);
                return next;
              });
            }}
            active={active === row.id}
            onOpen={() => {
              setActive(row.id);
            }}
            now={now}
          />
        ))}
      </RowList>
    </Stack>
  );
}

/** Tools to offer an override for (data, from the samples). */
const OVERRIDE_TOOLS = [approvalSample('appr-dry-1').tool, approvalSample('appr-cmd-1').tool];

const TRUST_START: TrustPolicyDraft = {
  level: 'dry_run',
  toolOverrides: [{ tool: approvalSample('appr-dry-1').tool, level: 'ask_all' }],
  spendCap: { amountMicros: 25_000_000, currency: 'USD' },
  rateCap: null,
  quietHours: null,
};

const TRUST_ORG: TrustPolicyDraft = {
  level: 'ask_risky',
  toolOverrides: [],
  spendCap: null,
  rateCap: { count: 30, perMinutes: 60 },
  quietHours: { start: '22:00', end: '07:00', timeZone: 'UTC' },
};

const TARGETS = [APPROVALS_PEOPLE.teammate, APPROVALS_PEOPLE.financeRole].map((person) => ({
  kind: person.kind,
  id: person.id,
  name: person.name,
}));

function TrustSpecimen() {
  const [trust, setTrust] = useState(TRUST_START);
  return (
    <Grid gap="6" minColumn="md">
      <TrustPolicyEditor
        label={t('gallery.approvals.trust.user')}
        value={trust}
        onChange={setTrust}
        tools={OVERRIDE_TOOLS}
      />
      <TrustPolicyEditor
        label={t('gallery.approvals.trust.org')}
        value={TRUST_ORG}
        onChange={() => undefined}
        readOnly
      />
    </Grid>
  );
}

function RoutingSpecimen() {
  const [routing, setRouting] = useState<ApprovalRoutingDraft>({
    escalateAfterMinutes: 30,
    escalateTo: TARGETS[1] ?? null,
    delegate: null,
    defaultExpiryMinutes: 60,
    lowRiskOneTap: true,
  });
  return <ApprovalRoutingEditor value={routing} onChange={setRouting} targets={TARGETS} />;
}

const caption = (key: 'presets' | 'outcomes' | 'fallback' | 'parts' | 'plan' | 'selfDeploy'): CopyText =>
  t(`gallery.approvals.${key}.caption`);

export function ApprovalsSection() {
  return (
    <GallerySection name="approvals" title={t('gallery.approvals.title')}>
      <Specimen caption={t('gallery.approvals.playground.caption')}>
        <Playground />
      </Specimen>
      <Specimen caption={caption('presets')}>
        <Grid gap="4" minColumn="md">
          {PRESET_SAMPLES.map(({ id, preset }) => (
            <ActionApprovalCard
              key={id}
              request={approvalSample(id)}
              preset={preset}
              onDecision={() => undefined}
              now={now}
            />
          ))}
        </Grid>
      </Specimen>
      <Specimen caption={caption('outcomes')}>
        <Grid gap="4" minColumn="md">
          {['appr-hist-2', 'appr-hist-3', 'appr-hist-1', 'appr-hist-4'].map((id) => (
            <ActionApprovalCard key={id} request={approvalSample(id)} now={now} />
          ))}
        </Grid>
      </Specimen>
      <Specimen caption={caption('fallback')}>
        <Grid gap="4" minColumn="md">
          <ActionApprovalCard request={approvalSample('appr-custom-1')} now={now} />
          <ApprovalProvider registry={CUSTOM_REGISTRY}>
            <ActionApprovalCard request={approvalSample('appr-custom-1')} now={now} />
          </ApprovalProvider>
        </Grid>
      </Specimen>
      <Specimen caption={caption('parts')}>
        <OwnLayout request={approvalSample('appr-http-1')} />
      </Specimen>
      <Specimen caption={caption('plan')}>
        <PlanApprovalCard request={approvalSample('appr-plan-1')} onDecision={() => undefined} now={now} />
      </Specimen>
      <Specimen caption={caption('selfDeploy')}>
        <Grid gap="4" minColumn="md">
          {['appr-self-deploy-1', 'appr-self-deploy-2'].map((id) => (
            <ActionApprovalCard key={id} request={approvalSample(id)} onDecision={() => undefined} now={now} />
          ))}
        </Grid>
      </Specimen>
      <Specimen caption={t('gallery.approvals.sources.caption')}>
        <Grid gap="4" minColumn="md">
          <SourcesProgressCard
            title={RESEARCH_SAMPLE.title}
            step={RESEARCH_SAMPLE.step}
            status="running"
            sources={RESEARCH_SAMPLE.sources}
            sourcesPlanned={RESEARCH_SAMPLE.sourcesPlanned}
            onStop={() => undefined}
          />
          <SourcesProgressCard
            title={RESEARCH_SAMPLE.title}
            step=""
            status="done"
            sources={RESEARCH_SAMPLE.sources.map((source) => ({
              ...source,
              status: source.status === 'skipped' ? source.status : ('read' as const),
            }))}
            sourcesPlanned={null}
          />
        </Grid>
      </Specimen>
      <Specimen caption={t('gallery.approvals.queue.caption')}>
        <Queue />
      </Specimen>
      <Specimen caption={t('gallery.approvals.trust.caption')}>
        <TrustSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.approvals.routing.caption')}>
        <RoutingSpecimen />
      </Specimen>
      {/* @gen:specimens:approvals */}
    </GallerySection>
  );
}
