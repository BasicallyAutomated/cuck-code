/**
 * Settings › Hub connection (L.19; contributed through src/app/shell/settings-sections.ts with local mode's
 * sections). Accounts phase 4b: this app may be paired with several AutoHUBs at once, and each is its own card, read
 * from GET /v1/app-links (the primary first) and changed by its link id:
 *
 *   none paired  the hub address and the one-time code the hub showed, then Link
 *   paired       one card per hub: its name and address, its state in words (connecting, reconnecting after a drop,
 *                connected, can't reach it, with what is wrong), its facts, each led by its icon so a wrapped line
 *                never ends on a separator (the last contact as a time ago, its exact time on hover; its version
 *                and who linked it; what waits to be sent and the work it handed off), "Primary" on the first of
 *                several, its own "Open this app inside <hub>" (hub API 2.8, `hostedUi`: the hub's plugin shows this
 *                app's own UI; a change reconnects that link only, so the card says "Applying…" until it is up again,
 *                not "Reconnecting…") and its own Unlink, which asks first, naming the hub (the key is deleted and a
 *                new code is needed to pair it again). Then "Pair another AutoHUB" (the same form in a dialog: a hub
 *                already paired is refused, 409, and said once, beside its address; the dialog's error summary only
 *                points there), and once, for every
 *                hub, which projects they can reach (hiding is the app's) and, for each reachable one, its Launch
 *                Site job (P.5's picker: ./ProjectJob.tsx), which is the primary hub's.
 *
 * Never the single-link routes: with two hubs the engine refuses their changes.
 */
import { useId, useState } from 'react';
import type { AppLinkProjectEntry, AppLinkStatus, AppLinkState } from '../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../copy/index.ts';
import {
  Badge,
  Button,
  Callout,
  Card,
  CardHeader,
  Divider,
  Form,
  FormDialog,
  Inline,
  ListRow,
  MetaLine,
  RowList,
  SettingRow,
  Stack,
  StateView,
  Switch,
  Text,
  TextField,
  useConfirm,
  type FormFieldError,
  type MetaItem,
  type Tone,
} from '@cuckcode/ui';
import { formatDateTime, formatTimeAgo, pluralForm, toAsyncState } from '../shell/index.ts';
import { ProjectJobRow } from './ProjectJob.tsx';
import {
  alreadyPaired,
  useAppLinkActions,
  useAppLinkProjects,
  useAppLinks,
  useHubLinkActions,
} from './use-app-link.ts';

const STATE_TONE: Readonly<Record<AppLinkState, Tone>> = {
  unlinked: 'neutral',
  connecting: 'accent',
  connected: 'success',
  unreachable: 'warning',
};

const FIELDS = { hubUrl: 'app-link-hub-url', code: 'app-link-code', name: 'app-link-name' } as const;

export function AppLinkSection() {
  const t = useCopy();
  const links = useAppLinks();
  return (
    <Stack gap="4">
      <Text tone="muted">{t('appLink.intro')}</Text>
      <StateView
        state={toAsyncState(links, () => {
          void links.refetch();
        })}
        label={t('appLink.title')}
        errorTitle={t('appLink.loadFailed')}
      >
        {(data) => (data.links.length === 0 ? <PairForm /> : <Paired links={data.links} />)}
      </StateView>
    </Stack>
  );
}

/** The pairing form's values and checks, shared by the first pairing and "Pair another AutoHUB". */
function usePairForm(links: readonly AppLinkStatus[], onPaired?: () => void) {
  const t = useCopy();
  const { pair } = useAppLinkActions();
  const [hubUrl, setHubUrl] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [missing, setMissing] = useState(false);
  const same = pair.isError ? alreadyPaired(pair.error, pair.variables.hubUrl, links) : undefined;
  const sameHub: FormFieldError | null =
    same === undefined ? null : { fieldId: FIELDS.hubUrl, message: t('appLink.pair.sameHub', { hub: hubName(same) }) };
  const errors: FormFieldError[] = [
    ...(missing && hubUrl.trim() === '' ? [{ fieldId: FIELDS.hubUrl, message: t('appLink.pair.missing') }] : []),
    ...(sameHub === null ? [] : [sameHub]),
    ...(missing && code.trim() === '' ? [{ fieldId: FIELDS.code, message: t('appLink.pair.missing') }] : []),
  ];
  // The hub already paired is said once, beside its address: the error summary only points there.
  const summary = errors.map((error) =>
    error === sameHub ? { fieldId: error.fieldId, message: t('appLink.pair.sameHubSummary') } : error,
  );
  const submit = () => {
    if (hubUrl.trim() === '' || code.trim() === '') {
      setMissing(true);
      return;
    }
    setMissing(false);
    const trimmed = name.trim();
    pair.mutate(
      { hubUrl: hubUrl.trim(), code: code.trim(), ...(trimmed === '' ? {} : { name: trimmed }) },
      { onSuccess: () => onPaired?.() },
    );
  };
  return {
    hubUrl,
    // Another address is another question: what the engine said about the last one no longer applies.
    setHubUrl: (value: string) => {
      setHubUrl(value);
      if (pair.isError) pair.reset();
    },
    code,
    setCode,
    name,
    setName,
    errors,
    summary,
    submit,
    pending: pair.isPending,
  };
}

type PairFormState = ReturnType<typeof usePairForm>;

const errorOf = (errors: readonly FormFieldError[], fieldId: string): { readonly error?: CopyText } => {
  const found = errors.find((entry) => entry.fieldId === fieldId);
  return found === undefined ? {} : { error: found.message };
};

function PairFields({ form }: { readonly form: PairFormState }) {
  const t = useCopy();
  return (
    <>
      <TextField
        id={FIELDS.hubUrl}
        type="url"
        autoComplete="off"
        label={t('appLink.pair.hubUrl')}
        description={t('appLink.pair.hubUrlDescription')}
        value={form.hubUrl}
        onChange={form.setHubUrl}
        required
        {...errorOf(form.errors, FIELDS.hubUrl)}
      />
      <TextField
        id={FIELDS.code}
        autoComplete="off"
        label={t('appLink.pair.code')}
        value={form.code}
        onChange={form.setCode}
        required
        {...errorOf(form.errors, FIELDS.code)}
      />
      <TextField
        id={FIELDS.name}
        autoComplete="off"
        label={t('appLink.pair.name')}
        description={t('appLink.pair.nameDescription')}
        value={form.name}
        onChange={form.setName}
      />
    </>
  );
}

/** None paired: the form in place (the section's empty state). */
function PairForm() {
  const t = useCopy();
  const form = usePairForm([]);
  return (
    <Form label={t('appLink.title')} onSubmit={form.submit}>
      <Stack gap="3">
        {/* Its own size, not the column's width. */}
        <Inline gap="2">
          <Badge tone={STATE_TONE.unlinked}>{t('appLink.state.unlinked')}</Badge>
        </Inline>
        <Text size="sm" tone="muted">
          {t('appLink.pair.description')}
        </Text>
        <PairFields form={form} />
        <Inline gap="2">
          <Button type="submit" variant="primary" loading={form.pending}>
            {t('appLink.pair.submit')}
          </Button>
        </Inline>
      </Stack>
    </Form>
  );
}

/** "Pair another AutoHUB": the same form in a dialog, mounted while open; a pairing closes it. */
function PairAnotherDialog({
  links,
  onClose,
}: {
  readonly links: readonly AppLinkStatus[];
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const form = usePairForm(links, onClose);
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('appLink.hubs.pairAnother')}
      description={t('appLink.pair.description')}
      submitLabel={t('appLink.pair.submit')}
      onSubmit={form.submit}
      errors={form.summary}
      pending={form.pending}
    >
      <Stack gap="4">
        <PairFields form={form} />
      </Stack>
    </FormDialog>
  );
}

const hubName = (link: AppLinkStatus): string => link.hub?.name ?? link.linkId ?? '';

/** One or more paired: a card per hub, "Pair another AutoHUB", then what every hub can reach. */
function Paired({ links }: { readonly links: readonly AppLinkStatus[] }) {
  const t = useCopy();
  const [pairing, setPairing] = useState(false);
  const several = links.length > 1;
  const primary = links[0];
  return (
    <Stack gap="5">
      <Stack gap="3">
        <Stack as="ul" gap="3" aria-label={t('appLink.hubs.title')}>
          {links.map((link, index) => (
            <HubCard key={link.linkId ?? index} link={link} primary={several && index === 0} />
          ))}
        </Stack>
        <Inline gap="2">
          <Button
            variant="secondary"
            size="sm"
            icon="plus"
            aria-haspopup="dialog"
            onClick={() => {
              setPairing(true);
            }}
          >
            {t('appLink.hubs.pairAnother')}
          </Button>
        </Inline>
      </Stack>
      {pairing ? (
        <PairAnotherDialog
          links={links}
          onClose={() => {
            setPairing(false);
          }}
        />
      ) : null}
      <Divider />
      <Text size="sm" tone="muted">
        {t('appLink.linked.secrets')}
      </Text>
      <Projects primaryHub={several && primary !== undefined ? hubName(primary) : null} />
    </Stack>
  );
}

/** One hub's card: who and where it is, how its link is, its own switch and Unlink (by its id). */
function HubCard({ link, primary }: { readonly link: AppLinkStatus; readonly primary: boolean }) {
  const t = useCopy();
  const confirm = useConfirm();
  const titleId = useId();
  const { unlink, setHostedUi } = useHubLinkActions(link.linkId ?? '');
  const name = hubName(link);
  // The switch's change reconnects this link so its hub hears it: while the change is on its way, and until the link
  // is heard from again (the hub answered and the contact moved on, or it can't be reached), it is being applied, not
  // a drop. A link that was already reconnecting when it was switched is still reconnecting once the change is made.
  const [switchedFrom, setSwitchedFrom] = useState<AppLinkState | null>(null);
  const applying =
    setHostedUi.isPending ||
    (setHostedUi.isSuccess &&
      switchedFrom !== 'connecting' &&
      link.state === 'connecting' &&
      link.lastContactAt === setHostedUi.data.lastContactAt);
  const reconnecting = link.state === 'connecting' && link.lastContactAt !== null;
  let stateLabel = t(`appLink.state.${link.state}`);
  if (applying) stateLabel = t('appLink.state.applying');
  else if (reconnecting) stateLabel = t('appLink.state.reconnecting');
  // Each fact led by its icon, spaced apart (no separators: a wrapped line never ends on one).
  const facts: MetaItem[] = [
    link.lastContactAt === null
      ? { id: 'contact', icon: 'clock', label: t('appLink.linked.never') }
      : {
          id: 'contact',
          icon: 'clock',
          label: t('appLink.linked.lastContact', {
            when: formatTimeAgo(link.lastContactAt, t('appLink.linked.justNow')),
          }),
          title: formatDateTime(link.lastContactAt),
        },
  ];
  if (link.hub !== null)
    facts.push(
      { id: 'version', icon: 'label', label: t('appLink.hubs.version', { version: link.hub.version }) },
      { id: 'owner', icon: 'user', label: t('appLink.linked.owner', { name: link.hub.ownerName }) },
    );
  if (link.pendingRows > 0)
    facts.push({
      id: 'pending',
      icon: 'upload',
      label: t(`appLink.linked.pending.${pluralForm(link.pendingRows)}`, { count: link.pendingRows }),
    });
  // P.6/P.7: hub tasks handed off here, checked by the verifier and reported back.
  for (const kind of ['running', 'reporting', 'reported'] as const) {
    const count = link.handedOffWork[kind];
    if (count > 0)
      facts.push({
        id: `work-${kind}`,
        icon: 'taskList',
        label: t(`appLink.linked.work.${kind}.${pluralForm(count)}`, { count }),
      });
  }
  const ask = async () => {
    const yes = await confirm({
      title: t('appLink.unlinkConfirm.title', { hub: name }),
      description: t('appLink.unlinkConfirm.description'),
      confirmLabel: t('appLink.unlinkConfirm.confirm'),
      cancelLabel: t('appLink.unlinkConfirm.cancel'),
      tone: 'danger',
    });
    if (yes) unlink.mutate();
  };
  return (
    <Card as="li" variant="outline" aria-labelledby={titleId}>
      <Stack gap="3">
        <CardHeader
          title={t('appLink.linked.hub', { hub: name })}
          titleId={titleId}
          headingLevel={4}
          size="sm"
          icon="server"
          {...(primary ? { badges: <Badge tone="neutral">{t('appLink.hubs.primary')}</Badge> } : {})}
          {...(link.hub === null ? {} : { subtitle: link.hub.url })}
          status={{ tone: applying ? 'accent' : STATE_TONE[link.state], label: stateLabel }}
        />
        <MetaLine items={facts} size="sm" separator="none" label={t('appLink.hubs.facts', { hub: name })} />
        {link.problem === null ? null : (
          <Callout tone={link.problem === 'network' || link.problem === 'refused' ? 'warning' : 'danger'}>
            {t(`appLink.problem.${link.problem}`)}
          </Callout>
        )}
        <SettingRow>
          <Switch
            label={t('appLink.hostedUi.label', { hub: name })}
            description={t('appLink.hostedUi.description')}
            checked={link.hostedUi}
            disabled={setHostedUi.isPending}
            onChange={(value) => {
              setSwitchedFrom(link.state);
              setHostedUi.mutate(value);
            }}
          />
        </SettingRow>
        <Inline gap="2" justify="end">
          <Button
            variant="secondary"
            size="sm"
            icon="unlink"
            loading={unlink.isPending}
            aria-describedby={titleId}
            aria-haspopup="dialog"
            onClick={() => {
              void ask();
            }}
          >
            {t('appLink.linked.unlink')}
          </Button>
        </Inline>
      </Stack>
    </Card>
  );
}

/** Once for every hub: which projects they reach (hiding is the app's), then the primary hub's Launch Site jobs. */
function Projects({ primaryHub }: { readonly primaryHub: string | null }) {
  const t = useCopy();
  const projects = useAppLinkProjects(true);
  const { setVisible } = useAppLinkActions();
  return (
    <Stack gap="2">
      <Text weight="semibold">{t('appLink.projects.title')}</Text>
      <Text size="sm" tone="muted">
        {t('appLink.projects.description')}
      </Text>
      <StateView
        state={toAsyncState(projects, () => {
          void projects.refetch();
        })}
        label={t('appLink.projects.title')}
      >
        {(data) => (
          <RowList
            label={t('appLink.projects.title')}
            isEmpty={data.projects.length === 0}
            empty={t('appLink.projects.empty')}
          >
            {data.projects.map((project) => (
              <ListRow
                key={project.projectId}
                title={project.name}
                trailing={
                  <Switch
                    label={t('appLink.projects.visible')}
                    description={project.visible ? t('appLink.projects.visible') : t('appLink.projects.hidden')}
                    checked={project.visible}
                    disabled={setVisible.isPending}
                    onChange={(visible) => {
                      setVisible.mutate({ projectId: project.projectId, visible });
                    }}
                  />
                }
              />
            ))}
          </RowList>
        )}
      </StateView>
      <StateView
        state={toAsyncState(projects, () => {
          void projects.refetch();
        })}
        label={t('appLink.jobs.listTitle')}
      >
        {(data) => <Jobs projects={data.projects.filter((project) => project.visible)} primaryHub={primaryHub} />}
      </StateView>
    </Stack>
  );
}

/**
 * P.5: each reachable project's Launch Site job, linked or unlinked from here (./ProjectJob.tsx): the primary hub's
 * (the picker's routes name no link), so with several hubs it says which (`primaryHub`).
 */
function Jobs({
  projects,
  primaryHub,
}: {
  readonly projects: readonly AppLinkProjectEntry[];
  readonly primaryHub: string | null;
}) {
  const t = useCopy();
  return (
    <Stack gap="2">
      <Text weight="semibold">{t('appLink.jobs.listTitle')}</Text>
      <Text size="sm" tone="muted">
        {t('appLink.jobs.listDescription')}
      </Text>
      {primaryHub === null ? null : (
        <Text size="sm" tone="muted">
          {t('appLink.jobs.primaryOnly', { hub: primaryHub })}
        </Text>
      )}
      <RowList label={t('appLink.jobs.listTitle')} isEmpty={projects.length === 0} empty={t('appLink.projects.empty')}>
        {projects.map((project) => (
          <ProjectJobRow key={project.projectId} projectId={project.projectId} projectName={project.name} />
        ))}
      </RowList>
    </Stack>
  );
}

export const Component = AppLinkSection;
