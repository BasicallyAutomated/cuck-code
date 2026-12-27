/**
 * The project's hooks (A5.2): each one's event, tools, command and state, and its latest runs. A hook made here starts
 * reviewed by its maker; one imported from Claude Code's settings is off and unreviewed and offers only Review, which
 * shows the exact command and sends its SHA-256 (./ReviewHookDialog.tsx). Loading, error, empty and populated through
 * StateView; changes are for whoever manages the project (the server refuses anyone else).
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { CodeHook, CodeHookPatch, HookEvent, SaveCodeHookRequest } from '../../../../api/contract/index.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  FieldsDialog,
  Inline,
  ListRow,
  RowList,
  SettingsSection,
  Skeleton,
  Stack,
  StateView,
  Switch,
  Text,
} from '@cuckcode/ui';
import { HookRuns } from './HookRuns.tsx';
import { extensionsKey, useExtensionFeedback } from './queries.ts';
import { ReviewHookDialog } from './ReviewHookDialog.tsx';

const HOOK_EVENTS: readonly HookEvent[] = ['PreToolUse', 'PostToolUse', 'Stop', 'SessionStart', 'UserPromptSubmit'];

const ADD_PREFIX = 'code-hook-add';
const IMPORT_PREFIX = 'code-hook-import';
const DEFAULT_TIMEOUT_SECONDS = '30';
const LET_RUN = 'continue';
const REFUSE = 'refuse';
/** Where Claude Code keeps a project's hooks (a path, not prose). */
const CLAUDE_SETTINGS = '.claude/settings.json';

type Open =
  { readonly kind: 'add' } | { readonly kind: 'import' } | { readonly kind: 'review'; readonly hook: CodeHook };

export function HooksSection({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const { api } = useServices();
  const feedback = useExtensionFeedback(projectId, 'hooks');
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => {
    setOpen(null);
  };
  const hooks = useQuery({
    queryKey: extensionsKey(projectId, 'hooks'),
    queryFn: ({ signal }) => api.listCodeHooks(projectId, { signal }),
  });
  const failed = (error: unknown) => {
    feedback.failed(t('code.extensions.hooks.failed'), error);
  };
  const changed = async () => {
    await feedback.refresh();
    close();
  };
  const create = useMutation({
    mutationFn: (body: SaveCodeHookRequest) => api.createCodeHook(projectId, body),
    onSuccess: changed,
    onError: failed,
  });
  const update = useMutation({
    mutationFn: ({ hook, patch }: { readonly hook: CodeHook; readonly patch: CodeHookPatch }) =>
      api.updateCodeHook(projectId, hook.id, patch),
    onSuccess: changed,
    onError: failed,
  });
  const importHooks = useMutation({
    mutationFn: (body: { readonly settingsJson: string; readonly source: string }) =>
      api.importCodeHooks(projectId, body),
    onSuccess: async () => {
      await changed();
      feedback.done(t('code.extensions.hooks.importDialog.done'));
    },
    onError: failed,
  });
  const remove = useMutation({
    mutationFn: (hook: CodeHook) => api.deleteCodeHook(projectId, hook.id),
    onSuccess: async () => {
      await feedback.refresh();
      feedback.done(t('code.extensions.hooks.removed'));
    },
    onError: failed,
  });
  const manage = hooks.data?.canManage === true;
  const actions = manage ? (
    <Inline gap="2" wrap>
      <Button
        variant="secondary"
        icon="plus"
        onClick={() => {
          setOpen({ kind: 'add' });
        }}
      >
        {t('code.extensions.hooks.add')}
      </Button>
      <Button
        variant="ghost"
        icon="upload"
        onClick={() => {
          setOpen({ kind: 'import' });
        }}
      >
        {t('code.extensions.hooks.import')}
      </Button>
    </Inline>
  ) : (
    <Text tone="muted">{t('code.extensions.hooks.readOnly')}</Text>
  );
  const reviewed = (hook: CodeHook) => hook.reviewedAt !== null;
  return (
    <SettingsSection
      id="code-extensions-hooks"
      headingLevel={3}
      title={t('code.extensions.hooks.title')}
      description={t('code.extensions.hooks.description')}
    >
      <StateView
        state={toAsyncState(hooks, () => void hooks.refetch())}
        label={t('code.extensions.hooks.title')}
        errorTitle={t('code.extensions.hooks.errorTitle')}
        isEmpty={(data) => data.hooks.length === 0 && data.runs.length === 0}
        empty={{
          icon: 'tool',
          title: t('code.extensions.hooks.empty'),
          description: t('code.extensions.hooks.emptyDescription'),
          action: actions,
        }}
        loading={<Skeleton lines={3} />}
      >
        {(data) => (
          <Stack gap="3">
            <RowList label={t('code.extensions.hooks.listLabel')} isEmpty={data.hooks.length === 0}>
              {data.hooks.map((hook) => (
                <ListRow
                  key={hook.id}
                  title={hook.command}
                  titleMono
                  description={hook.matcher ?? t('code.extensions.hooks.everyTool')}
                  meta={
                    hook.reviewedBy === null
                      ? []
                      : [
                          {
                            id: 'reviewed',
                            label: t('code.extensions.hooks.reviewedBy', { name: hook.reviewedBy }),
                            ...(hook.reviewedAt === null ? {} : { time: hook.reviewedAt }),
                          },
                        ]
                  }
                  badges={
                    <Inline>
                      <Badge tone="accent">{t(`code.extensions.hooks.event.${hook.event}`)}</Badge>
                      <Badge tone={hook.enabled ? 'success' : 'neutral'}>
                        {hook.enabled ? t('code.extensions.hooks.on') : t('code.extensions.hooks.off')}
                      </Badge>
                      {hook.source === 'import' ? <Badge>{t('code.extensions.hooks.imported')}</Badge> : null}
                      {reviewed(hook) ? null : <Badge tone="warning">{t('code.extensions.hooks.unreviewed')}</Badge>}
                      {hook.required ? <Badge>{t('code.extensions.hooks.required')}</Badge> : null}
                    </Inline>
                  }
                  {...(data.canManage
                    ? {
                        trailing: (
                          <Inline gap="2">
                            {reviewed(hook) ? (
                              <Switch
                                label={t('code.extensions.hooks.toggle')}
                                checked={hook.enabled}
                                disabled={update.isPending}
                                onChange={(enabled) => {
                                  update.mutate({ hook, patch: { enabled } });
                                }}
                              />
                            ) : (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                  setOpen({ kind: 'review', hook });
                                }}
                              >
                                {t('code.extensions.hooks.review')}
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              icon="trash"
                              loading={remove.isPending && remove.variables.id === hook.id}
                              onClick={() => {
                                remove.mutate(hook);
                              }}
                            >
                              {t('code.extensions.hooks.remove')}
                            </Button>
                          </Inline>
                        ),
                      }
                    : {})}
                />
              ))}
            </RowList>
            {actions}
            <HookRuns runs={data.runs} hooks={data.hooks} />
          </Stack>
        )}
      </StateView>
      {open?.kind === 'review' ? (
        <ReviewHookDialog hook={open.hook} projectId={projectId} onClose={close} onReviewed={changed} />
      ) : null}
      {open?.kind === 'add' ? (
        <FieldsDialog
          idPrefix={ADD_PREFIX}
          title={t('code.extensions.hooks.dialog.title')}
          submitLabel={t('code.extensions.hooks.dialog.submit')}
          pending={create.isPending}
          onClose={close}
          initial={{ timeout: DEFAULT_TIMEOUT_SECONDS, required: LET_RUN }}
          fields={[
            {
              key: 'event',
              label: t('code.extensions.hooks.dialog.event'),
              options: HOOK_EVENTS.map((event) => ({ value: event, label: t(`code.extensions.hooks.event.${event}`) })),
            },
            {
              key: 'matcher',
              label: t('code.extensions.hooks.dialog.matcher'),
              description: t('code.extensions.hooks.dialog.matcherDescription'),
            },
            {
              key: 'command',
              label: t('code.extensions.hooks.dialog.command'),
              required: t('code.extensions.hooks.dialog.commandRequired'),
              rows: 3,
            },
            {
              key: 'timeout',
              label: t('code.extensions.hooks.dialog.timeout'),
              required: t('code.extensions.hooks.dialog.timeoutRequired'),
            },
            {
              key: 'required',
              label: t('code.extensions.hooks.dialog.required'),
              options: [
                { value: LET_RUN, label: t('code.extensions.hooks.dialog.requiredNo') },
                { value: REFUSE, label: t('code.extensions.hooks.dialog.requiredYes') },
              ],
            },
          ]}
          onSubmit={(values) => {
            const seconds = Number.parseInt(values.timeout, 10);
            create.mutate({
              event: HOOK_EVENTS.find((event) => event === values.event) ?? 'PreToolUse',
              matcher: values.matcher.trim() === '' ? null : values.matcher.trim(),
              command: values.command,
              timeoutMs: Number.isFinite(seconds) ? Math.min(600, Math.max(1, seconds)) * 1000 : 30_000,
              required: values.required === REFUSE,
              enabled: true,
            });
          }}
        />
      ) : null}
      {open?.kind === 'import' ? (
        <FieldsDialog
          idPrefix={IMPORT_PREFIX}
          title={t('code.extensions.hooks.importDialog.title')}
          description={t('code.extensions.hooks.importDialog.description')}
          submitLabel={t('code.extensions.hooks.importDialog.submit')}
          pending={importHooks.isPending}
          onClose={close}
          initial={{ source: CLAUDE_SETTINGS }}
          fields={[
            {
              key: 'settings',
              label: t('code.extensions.hooks.importDialog.settings'),
              required: t('code.extensions.hooks.importDialog.settingsRequired'),
              rows: 10,
            },
            { key: 'source', label: t('code.extensions.hooks.importDialog.source') },
          ]}
          onSubmit={(values) => {
            importHooks.mutate({
              settingsJson: values.settings,
              source: values.source.trim() || CLAUDE_SETTINGS,
            });
          }}
        />
      ) : null}
    </SettingsSection>
  );
}
