/**
 * The test drive under a granted folder (Settings › Local folders): one message to the coding agent, run on the
 * folder through the desktop app's tool host — its permission prompts answered here (allow once, allow for this
 * session, deny), its edits and test runs summarized, then its reply. It is how an owner checks a folder from the
 * settings (the Code tab works on it in full), and how the native e2e spec drives it.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { MessagePart, PermissionRequestPart } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import type { LocalPermissionMode, PlatformLocalTools } from '../../../platform/index.ts';
import { Button, Card, Disclosure, Inline, SettingRow, Stack, StatusIndicator, Text, TextField } from '@cuckcode/ui';
import { useServices } from '../../services.ts';
import { codeWorkspaceSwitches } from '../switches.ts';
import { createLocalDrive, type LocalDrive, type LocalDriveState } from './local-drive.ts';

export function LocalTestDrive({
  tools,
  projectId,
  mode,
}: {
  readonly tools: PlatformLocalTools;
  readonly projectId: string;
  readonly mode: LocalPermissionMode;
}) {
  const t = useCopy();
  return (
    <SettingRow>
      <Disclosure showLabel={t('localMode.drive.show')} hideLabel={t('localMode.drive.hide')} lazy>
        <Drive tools={tools} projectId={projectId} mode={mode} />
      </Disclosure>
    </SettingRow>
  );
}

function useDrive(tools: PlatformLocalTools, projectId: string): LocalDrive {
  const { api, platform } = useServices();
  const [drive] = useState(() =>
    createLocalDrive({ api, tools, projectId, switches: codeWorkspaceSwitches(platform.kind) }),
  );
  useEffect(
    () => () => {
      void drive.dispose();
    },
    [drive],
  );
  return drive;
}

function Drive({
  tools,
  projectId,
  mode,
}: {
  readonly tools: PlatformLocalTools;
  readonly projectId: string;
  readonly mode: LocalPermissionMode;
}) {
  const t = useCopy();
  const drive = useDrive(tools, projectId);
  const state = useSyncExternalStore(drive.subscribe, drive.state);
  const [prompt, setPrompt] = useState<string>(() => t('localMode.drive.defaultPrompt'));
  const running = state.status === 'running';
  return (
    <Stack gap="3">
      <Inline gap="2" align="end" wrap>
        <TextField label={t('localMode.drive.prompt')} value={prompt} onChange={setPrompt} autoComplete="off" />
        <Button
          variant="primary"
          disabled={running || prompt.trim() === ''}
          onClick={() => {
            void drive.send(prompt.trim(), mode);
          }}
        >
          {t('localMode.drive.run')}
        </Button>
        {running ? (
          <Button
            variant="ghost"
            onClick={() => {
              drive.stop();
            }}
          >
            {t('localMode.drive.stop')}
          </Button>
        ) : null}
      </Inline>
      {state.permissions.map((part) => (
        <PermissionCard key={part.id} part={part} drive={drive} />
      ))}
      <Stack gap="2" role="status">
        <StatusLine state={state} />
        {state.parts.map((part, index) => (
          <PartLine key={index} part={part} />
        ))}
        {state.reply === null ? null : <Text>{state.reply}</Text>}
      </Stack>
    </Stack>
  );
}

function StatusLine({ state }: { readonly state: LocalDriveState }) {
  const t = useCopy();
  switch (state.status) {
    case 'idle':
      return null;
    case 'running':
      return <Text tone="muted">{t('localMode.drive.working')}</Text>;
    case 'completed':
      return <StatusIndicator tone="success">{t('localMode.drive.done')}</StatusIndicator>;
    case 'stopped':
      return <StatusIndicator tone="neutral">{t('localMode.drive.stopped')}</StatusIndicator>;
    case 'failed':
      return <StatusIndicator tone="danger">{t('localMode.drive.failed')}</StatusIndicator>;
  }
}

function PartLine({ part }: { readonly part: MessagePart }) {
  const t = useCopy();
  if (part.type === 'file_edit') {
    const key =
      part.status === 'applied'
        ? 'localMode.drive.edit.applied'
        : part.status === 'rejected'
          ? 'localMode.drive.edit.rejected'
          : 'localMode.drive.edit.pending';
    return <Text tone="muted">{t(key, { path: part.path })}</Text>;
  }
  if (part.type === 'test_run') {
    if (part.status === 'running') return <Text tone="muted">{t('localMode.drive.tests.running')}</Text>;
    const counts = { passed: part.summary.passed, failed: part.summary.failed, total: part.summary.total };
    if (part.status === 'passed') {
      return <StatusIndicator tone="success">{t('localMode.drive.tests.passed', counts)}</StatusIndicator>;
    }
    if (part.status === 'failed') {
      return <StatusIndicator tone="danger">{t('localMode.drive.tests.failed', counts)}</StatusIndicator>;
    }
    return <StatusIndicator tone="warning">{t('localMode.drive.tests.other')}</StatusIndicator>;
  }
  return null;
}

function PermissionCard({ part, drive }: { readonly part: PermissionRequestPart; readonly drive: LocalDrive }) {
  const t = useCopy();
  const question = t(`localMode.drive.permission.${part.action}`, { target: part.target });
  return (
    <Card padding="3">
      <Stack gap="2">
        <Text weight="medium">{question}</Text>
        {part.cwd === null ? null : (
          <Text tone="muted" size="sm">
            {t('localMode.drive.permission.where', { cwd: part.cwd })}
          </Text>
        )}
        {part.status === 'pending' ? (
          <Inline gap="2" wrap role="group" aria-label={question}>
            <Button
              variant="primary"
              onClick={() => {
                void drive.answer(part.id, 'allow_once');
              }}
            >
              {t('localMode.drive.permission.allowOnce')}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                void drive.answer(part.id, 'allow_session');
              }}
            >
              {t('localMode.drive.permission.allowSession')}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                void drive.answer(part.id, 'deny');
              }}
            >
              {t('localMode.drive.permission.deny')}
            </Button>
          </Inline>
        ) : (
          <StatusIndicator tone={part.status === 'allowed' ? 'success' : 'neutral'}>
            {part.status === 'allowed'
              ? t('localMode.drive.permission.allowed')
              : t('localMode.drive.permission.denied')}
          </StatusIndicator>
        )}
      </Stack>
    </Card>
  );
}
