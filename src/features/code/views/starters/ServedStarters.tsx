/** The Starters tab served by the api (A5.8): the gallery view over ./api-source.ts. */
import { useMemo } from 'react';
import { useServices } from '../../../../app/services.ts';
import { apiStartersSource } from './api-source.ts';
import { StartersContext } from './source.ts';
import { StartersView } from './StartersView.tsx';

export function ServedStarters() {
  const { api } = useServices();
  const source = useMemo(() => apiStartersSource(api), [api]);
  return (
    <StartersContext value={source}>
      <StartersView />
    </StartersContext>
  );
}
