/**
 * The session header's "Working in" control (docs/design/DESIGN.md § Shared memory › Areas): the session's focus, one
 * of the project's confirmed areas or the whole project. The focus is where the session's instructions load from and
 * its primary memory area (the notes of other areas stay out); files elsewhere stay reachable. The server derives the
 * area from the folder and may have picked it from the first folder the session worked in, which the hint says.
 *
 * A focus inside an area that became its own project offers that project instead (its notes moved there). "Areas…"
 * opens the project's areas (./AreasDialog.tsx): confirm, ignore, rename, add, look again, promote.
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { CodeSession, ProjectArea } from '../../../../api/contract/index.ts';
import { paths } from '../../../../app/route-paths.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import { Button, Callout, Inline, Select, Stack, Text } from '@cuckcode/ui';
import { CODE_PROJECT_PARAM } from '../../params.ts';
import { AreasDialog } from './AreasDialog.tsx';
import { areasKey } from './keys.ts';

const WHOLE = 'whole';
/** A focus folder that is not an area's own folder (a subfolder, or under no area): `folder:<path>`. */
const FOLDER = 'folder:';

interface Focus {
  readonly focusPath: string | null;
  readonly areaId: string | null;
}

export function FocusPicker({ session, disabled }: { readonly session: CodeSession; readonly disabled: boolean }) {
  const t = useCopy();
  const { api } = useServices();
  const navigate = useNavigate();
  const [focus, setFocus] = useState<Focus>({
    focusPath: session.focusPath ?? null,
    areaId: session.areaId ?? null,
  });
  const [failed, setFailed] = useState(false);
  const [manage, setManage] = useState(false);
  const query = useQuery({
    queryKey: areasKey(session.projectId),
    queryFn: ({ signal }) => api.listCodeProjectAreas(session.projectId, { signal }),
  });
  const areas = query.data?.areas ?? [];
  const confirmed = areas.filter((area) => area.status === 'confirmed' && area.promotedProjectId === null);
  const current = areas.find((area) => area.id === focus.areaId) ?? null;
  const ownFolder = current !== null && current.path === focus.focusPath;
  const value = focus.focusPath === null ? WHOLE : ownFolder ? current.id : `${FOLDER}${focus.focusPath}`;
  const options = [
    { value: WHOLE, label: t('code.areas.focus.whole') },
    ...confirmed.map((area: ProjectArea) => ({
      value: area.id,
      // An area's name and folder are the project's own text, shown as they are.
      label: t('code.areas.focus.option', { name: area.name, path: area.path }),
    })),
    ...(value.startsWith(FOLDER) ? [{ value, label: (focus.focusPath ?? '') as CopyText }] : []),
  ];

  const change = async (next: string) => {
    if (next === value) return;
    setFailed(false);
    try {
      const answer = await api.updateCodeSession(session.id, next === WHOLE ? { focusPath: null } : { areaId: next });
      setFocus({ focusPath: answer.focusPath ?? null, areaId: answer.areaId ?? null });
    } catch (error) {
      toApiErrorBody(error);
      setFailed(true);
    }
  };

  const promoted = current?.promotedProjectId ?? null;
  return (
    <Stack gap="1">
      <Inline gap="2" align="end" wrap>
        <Select
          label={t('code.areas.focus.label')}
          description={t('code.areas.focus.hint')}
          value={value}
          options={options}
          disabled={disabled || query.data === undefined}
          onChange={(next) => void change(next)}
        />
        <Button
          variant="ghost"
          size="sm"
          icon="settings"
          onClick={() => {
            setManage(true);
          }}
        >
          {t('code.areas.focus.manage')}
        </Button>
      </Inline>
      {failed ? (
        <Text size="sm" tone="danger">
          {t('code.areas.focus.failed')}
        </Text>
      ) : null}
      {promoted !== null && current !== null ? (
        <Callout tone="neutral">
          <Stack gap="1">
            <Text size="sm">{t('code.areas.focus.promoted', { name: current.name })}</Text>
            <Inline gap="2">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  void navigate(`${paths.route('code')}?${CODE_PROJECT_PARAM}=${encodeURIComponent(promoted)}`);
                }}
              >
                {t('code.areas.focus.openPromoted', { name: current.name })}
              </Button>
            </Inline>
          </Stack>
        </Callout>
      ) : null}
      <AreasDialog projectId={session.projectId} open={manage} onOpenChange={setManage} />
    </Stack>
  );
}
