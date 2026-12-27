/**
 * The Pinned section at the top of the Code tab's home (2026-11-25; 2026-11-29): every pin of the person, the newest first (`listCodePins`,
 * ../project-groups/queries.ts, which falls back to the older pinned-sessions list on a server without it).
 *  - A session (a chat, or a project's session) says its project (or that it is a chat) and whether it runs or needs
 *    the person; Open makes a project's session the one the project opens with, then opens the project.
 *  - A project opens the project; a folder opens the folder on the home.
 * Each unpins with its toggle. A pin of a kind this app does not know, or whose target is gone, is never listed (the
 * client's pin list skips it). The pins live on the server, so they follow the person to every device. The phone
 * shows the same home. Four states via StateView.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { CodePin, CodeSession } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { formatCount, pluralForm, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import {
  Button,
  Heading,
  ListRow,
  RowList,
  Stack,
  StateView,
  useToast,
  type MetaItem,
  type StatusSpec,
} from '@cuckcode/ui';
import { rememberSession } from '../../state/agent.ts';
import { folderPath, projectPath } from '../project-groups/paths.ts';
import { PINS_QUERY_KEY, PROJECT_GROUPS_QUERY_KEY, pinsQuery } from '../project-groups/queries.ts';
import { pinnedSessionPath } from './pinned-path.ts';
import { PinSessionAction } from './PinSessionAction.tsx';
import { usePinRefresh } from './use-pin-refresh.ts';

/** A pin's identity in the list (a session's, a project's and a folder's ids never meet: each kind is its own). */
const keyOf = (pin: CodePin): string =>
  `${pin.kind}:${pin.kind === 'session' ? pin.session.id : pin.kind === 'project' ? pin.project.id : pin.group.id}`;

interface PinRow {
  readonly title: CopyText;
  readonly meta: readonly MetaItem[];
  readonly status?: StatusSpec;
  readonly open: () => void;
}

export function PinnedSection() {
  const t = useCopy();
  const { api } = useServices();
  const navigate = useNavigate();
  const toast = useToast();
  const client = useQueryClient();
  const refreshPins = usePinRefresh();
  const pins = useQuery(pinsQuery(api));
  const state = toAsyncState(pins, () => void pins.refetch());
  const [unpinning, setUnpinning] = useState<string | null>(null);

  const openSession = (session: CodeSession): void => {
    if (session.projectless !== true) rememberSession(session.projectId, session.id);
    void navigate(pinnedSessionPath(session));
  };
  const unpin = (pin: CodePin): void => {
    setUnpinning(keyOf(pin));
    const done =
      pin.kind === 'session'
        ? api.updateCodeSession(pin.session.id, { pinned: false }).then(() => {
            refreshPins(pin.session.projectId);
          })
        : api
            .setCodePin({
              kind: pin.kind,
              targetId: pin.kind === 'project' ? pin.project.id : pin.group.id,
              pinned: false,
            })
            .then(() => {
              void client.invalidateQueries({ queryKey: PINS_QUERY_KEY });
              if (pin.kind === 'group') void client.invalidateQueries({ queryKey: PROJECT_GROUPS_QUERY_KEY });
            });
    done
      .catch(() => {
        toast.show({ title: t('code.pinned.failed'), tone: 'danger' });
      })
      .finally(() => {
        setUnpinning(null);
      });
  };
  // "Needs you" is its own word, never the running state: a session that waits is not one that works.
  const statusOf = (session: CodeSession): StatusSpec | undefined =>
    session.status === 'waiting'
      ? { tone: 'warning', label: t('code.pinned.needsYou'), icon: 'warning' }
      : session.status === 'running'
        ? { tone: 'accent', label: t('code.pinned.running'), icon: 'routeTasks' }
        : undefined;

  /** What one pin's row says, and where Open takes it. Names and titles are the person's own text. */
  const rowOf = (pin: CodePin): PinRow => {
    switch (pin.kind) {
      case 'session': {
        const { session, projectName } = pin;
        const status = statusOf(session);
        return {
          title: (session.title === '' ? t('code.agent.sessions.untitled') : session.title) as CopyText,
          meta: [
            {
              id: 'where',
              icon: projectName === null ? 'assistant' : 'routeCode',
              label: projectName ?? t('code.pinned.chat'),
            },
            { id: 'updated', label: t('code.projects.updated'), time: session.updatedAt },
          ],
          ...(status === undefined ? {} : { status }),
          open: () => {
            openSession(session);
          },
        };
      }
      case 'project':
        return {
          title: pin.project.name as CopyText,
          meta: [
            { id: 'where', icon: 'routeCode', label: t('code.pinned.project') },
            { id: 'updated', label: t('code.projects.updated'), time: pin.project.updatedAt },
          ],
          open: () => {
            void navigate(projectPath(pin.project.id));
          },
        };
      case 'group': {
        const count = pin.group.projectIds.length;
        return {
          title: pin.group.name as CopyText,
          meta: [
            { id: 'where', icon: 'folder', label: t('code.pinned.folder') },
            {
              id: 'count',
              label:
                count === 0
                  ? t('code.folders.empty')
                  : t(`code.folders.count.${pluralForm(count)}`, { count: formatCount(count) }),
            },
          ],
          open: () => {
            void navigate(folderPath(pin.group.id));
          },
        };
      }
    }
  };

  return (
    <Stack gap="2">
      <Heading level={2}>{t('code.pinned.title')}</Heading>
      <StateView
        state={state}
        label={t('code.pinned.regionLabel')}
        errorTitle={t('code.pinned.errorTitle')}
        isEmpty={(list) => list.pins.length === 0}
        // A section of the home, not the page: the quiet icon tile, as the projects below it (10-patterns › Empty
        // states). The page's spot illustration here drew an empty tray that read as a grey placeholder bar.
        empty={{ icon: 'pin', title: t('code.pinned.empty'), description: t('code.pinned.intro') }}
      >
        {(list) => (
          <RowList label={t('code.pinned.regionLabel')}>
            {list.pins.map((pin) => {
              const row = rowOf(pin);
              const key = keyOf(pin);
              return (
                <ListRow
                  key={key}
                  title={row.title}
                  meta={row.meta}
                  {...(row.status === undefined ? {} : { status: row.status })}
                  trailing={
                    <>
                      <Button variant="secondary" onClick={row.open}>
                        {t('code.pinned.open', { title: row.title })}
                      </Button>
                      <PinSessionAction
                        title={row.title}
                        pinned
                        disabled={unpinning === key}
                        onToggle={() => {
                          unpin(pin);
                        }}
                      />
                    </>
                  }
                />
              );
            })}
          </RowList>
        )}
      </StateView>
    </Stack>
  );
}
