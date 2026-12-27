/**
 * The Forks tab served by the api (A5.7, A5.13): the views over ./api-source.ts. The app is one person (L.11), so there
 * is no presence to beat and no colleague to hear arrive.
 */
import { useMemo } from 'react';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { apiWorkTogetherSource } from './api-source.ts';
import { WorkTogetherContext } from './source.ts';
import { WorkTogetherView } from './WorkTogetherView.tsx';

export function ServedWorkTogether() {
  const t = useCopy();
  const { api } = useServices();
  const { backend } = useWorkspace();
  const projectId = backend.projectId;
  const source = useMemo(
    () =>
      apiWorkTogetherSource({
        api,
        projectId,
        turnLabel: (turnNumber) => t('code.forks.turn', { number: turnNumber }),
      }),
    [api, projectId, t],
  );
  return (
    <WorkTogetherContext value={source}>
      <WorkTogetherView />
    </WorkTogetherContext>
  );
}
