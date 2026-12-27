/** The names of the projects a database or deployment is linked to, apart from the chips (./projects.tsx), so that file exports components only. */
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { Id } from '../../../api/contract/index.ts';
import { projectsQuery } from '../../../app/code/projects.ts';
import { useServices } from '../../../app/services.ts';
import type { ComboboxOption } from '@cuckcode/ui';

/** Project id → name, for the projects the person can see (empty while loading or when the list fails). */
export function useProjectNames(): ReadonlyMap<Id, string> {
  const { api } = useServices();
  const { data } = useQuery(projectsQuery(api));
  return useMemo(() => new Map((data?.data ?? []).map((project) => [project.id, project.name])), [data]);
}

/** The person's projects as Combobox options, plus any linked one they cannot see (so a save never drops it). */
export function projectOptions(
  names: ReadonlyMap<Id, string>,
  linked: readonly Id[],
  unknown: string,
): ComboboxOption[] {
  const options: ComboboxOption[] = [...names].map(([value, label]) => ({ value, label }));
  for (const id of linked) if (!names.has(id)) options.push({ value: id, label: unknown, detail: id });
  return options;
}
