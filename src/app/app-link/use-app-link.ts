/**
 * Settings › Hub connection's state (L.19; contract src/api/contract/app-link.ts): every paired hub's link (accounts
 * phase 4b: GET /v1/app-links, the primary first), polled while one is paired (connecting, connected and unreachable
 * change without anyone asking), the projects with whether the hubs may reach each, and the actions: pairing another
 * hub, and each link's own unlink and "Open this app inside", by its id (the single-link routes refuse a change once
 * two are paired). Each action answers the engine's truth, which replaces what is shown.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AppLinkProjectJob,
  AppLinkProjects,
  AppLinks,
  AppLinkStatus,
  Id,
  LinkAppLinkProjectJobRequest,
  PairAppLinkRequest,
} from '../../api/contract/index.ts';
import { t } from '../../copy/index.ts';
import { sameHubUrl } from '../../lib/hub-url.ts';
import { useMutationErrorToast } from '../mutation-toast.ts';
import { useServices } from '../services.ts';
import { toApiErrorBody } from '../shell/index.ts';

export const APP_LINKS_QUERY_KEY = ['app-links'] as const;
export const APP_LINK_PROJECTS_QUERY_KEY = ['app-link', 'projects'] as const;
/**
 * How often the paired hubs' links are read again while its settings section is open and the window visible (closing
 * the group unmounts the section, which stops the reads); a link on its way up (`connecting`) is read sooner.
 */
export const APP_LINK_POLL_MS = 15_000;
const APP_LINK_CONNECTING_POLL_MS = 5_000;

/** Accounts phase 4b: every paired hub's link, the primary first; read sooner while one is on its way up. */
export function useAppLinks() {
  const { api } = useServices();
  return useQuery({
    queryKey: APP_LINKS_QUERY_KEY,
    queryFn: ({ signal }) => api.listAppLinks({ signal }),
    refetchInterval: (query) => {
      const links = query.state.data?.links ?? [];
      if (links.length === 0) return false;
      return links.some((link) => link.state === 'connecting') ? APP_LINK_CONNECTING_POLL_MS : APP_LINK_POLL_MS;
    },
    refetchIntervalInBackground: false,
    retry: false,
  });
}

export function useAppLinkProjects(enabled: boolean) {
  const { api } = useServices();
  return useQuery({
    queryKey: APP_LINK_PROJECTS_QUERY_KEY,
    queryFn: ({ signal }) => api.listAppLinkProjects({ signal }),
    enabled,
    retry: false,
  });
}

/** P.5: a project's Launch Site job (what this app keeps, and the hub's view of it). */
export const appLinkProjectJobKey = (projectId: Id) => ['app-link', 'projects', projectId, 'job'] as const;
export const appLinkJobsKey = (search: string) => ['app-link', 'jobs', search] as const;

export function useAppLinkProjectJob(projectId: Id, enabled: boolean) {
  const { api } = useServices();
  return useQuery({
    queryKey: appLinkProjectJobKey(projectId),
    queryFn: ({ signal }) => api.getAppLinkProjectJob(projectId, { signal }),
    enabled,
    retry: false,
  });
}

/** P.5: the jobs the hub's owner may link a project to (the picker's list, filtered by `search` at the hub). */
export function useAppLinkJobs(search: string, enabled: boolean) {
  const { api } = useServices();
  return useQuery({
    queryKey: appLinkJobsKey(search),
    queryFn: ({ signal }) => api.listAppLinkJobs(search === '' ? {} : { search }, { signal }),
    enabled,
    retry: false,
  });
}

/** P.5: link a project to a job, or unlink it; each answers the project's job as it now is. */
export function useAppLinkJobActions(projectId: Id) {
  const { api } = useServices();
  const client = useQueryClient();
  const failed = useMutationErrorToast();
  const setJob = (job: AppLinkProjectJob) => {
    client.setQueryData(appLinkProjectJobKey(projectId), job);
  };
  const link = useMutation({
    mutationFn: (body: LinkAppLinkProjectJobRequest) => api.linkAppLinkProjectJob(projectId, body),
    onSuccess: setJob,
    onError: failed(t('appLink.jobs.linkFailed')),
  });
  const unlink = useMutation({
    mutationFn: () => api.unlinkAppLinkProjectJob(projectId),
    onSuccess: setJob,
    onError: failed(t('appLink.jobs.unlinkFailed')),
  });
  return { link, unlink };
}

/** P.9: Publish to AutoHUB: the project's demo build as a private Front Page build at the hub. */
export function useAppLinkPublish(projectId: Id) {
  const { api } = useServices();
  const failed = useMutationErrorToast();
  return useMutation({
    mutationFn: (input: { readonly title: string; readonly network?: boolean; readonly businessId?: string }) =>
      api.publishAppLinkProject(projectId, {
        title: input.title,
        ...(input.network === true ? { network: true } : {}),
        ...(input.businessId === undefined ? {} : { businessId: input.businessId }),
      }),
    onError: failed(t('appLink.jobs.publish.failed')),
  });
}

/** P.5: send one file of the project to the linked job's files (a hub refusal arrives as `sent: false`). */
export function useAppLinkSendFile(projectId: Id) {
  const { api } = useServices();
  const failed = useMutationErrorToast();
  return useMutation({
    mutationFn: (input: { readonly path: string; readonly offer?: boolean }) =>
      api.sendAppLinkProjectFile(projectId, { path: input.path, ...(input.offer === true ? { offer: true } : {}) }),
    onError: failed(t('appLink.jobs.files.failed')),
  });
}

/** P.9: how the project's newest publish is going; read often while `active` (the dialog is open and it runs). */
export function useAppLinkPublishProgress(projectId: Id, active: boolean) {
  const { api } = useServices();
  return useQuery({
    queryKey: [...APP_LINK_PROJECTS_QUERY_KEY, projectId, 'publish'],
    queryFn: ({ signal }) => api.getAppLinkPublish(projectId, { signal }),
    enabled: active,
    refetchInterval: active ? 600 : false,
    staleTime: 0,
    retry: false,
  });
}

/**
 * The paired hub a refused pairing names (accounts phase 4b): the engine answers 409 for a hub address this app is
 * already linked to, and a listed hub with that address is the one. Undefined for any other failure.
 */
export function alreadyPaired(
  error: unknown,
  hubUrl: string,
  links: readonly AppLinkStatus[],
): AppLinkStatus | undefined {
  if (toApiErrorBody(error).code !== 'conflict') return undefined;
  return links.find((link) => link.hub !== null && sameHubUrl(link.hub.url, hubUrl));
}

/** Replaces the cached list of links (nothing when it was never read). */
function editLinks(
  client: ReturnType<typeof useQueryClient>,
  edit: (links: readonly AppLinkStatus[]) => readonly AppLinkStatus[],
): void {
  client.setQueryData<AppLinks>(APP_LINKS_QUERY_KEY, (current) =>
    current === undefined ? current : { links: edit(current.links) },
  );
}

/** Pairing a hub (the first, or another) and hiding a project from every hub. */
export function useAppLinkActions() {
  const { api } = useServices();
  const client = useQueryClient();
  const failed = useMutationErrorToast();
  const pair = useMutation({
    mutationFn: (body: PairAppLinkRequest) => api.pairAppLink(body),
    onSuccess: (status: AppLinkStatus) => {
      editLinks(client, (links) => [...links.filter((link) => link.linkId !== status.linkId), status]);
      void client.invalidateQueries({ queryKey: APP_LINKS_QUERY_KEY, exact: true });
    },
    onError: (error: unknown, body: PairAppLinkRequest) => {
      // A hub already paired is said beside its address (the form reads `alreadyPaired`), not in a toast.
      const links = client.getQueryData<AppLinks>(APP_LINKS_QUERY_KEY)?.links ?? [];
      if (alreadyPaired(error, body.hubUrl, links) === undefined) failed(t('appLink.pair.failed'))(error);
    },
  });
  const setVisible = useMutation({
    mutationFn: (input: { readonly projectId: Id; readonly visible: boolean }) =>
      api.setAppLinkProject(input.projectId, { visible: input.visible }),
    onSuccess: (projects: AppLinkProjects) => {
      client.setQueryData(APP_LINK_PROJECTS_QUERY_KEY, projects);
      void client.invalidateQueries({ queryKey: APP_LINKS_QUERY_KEY, exact: true });
    },
    onError: failed(t('appLink.projects.saveFailed')),
  });
  return { pair, setVisible };
}

/** One paired hub's own actions, by its link id (accounts phase 4b): unlink it, and its "Open this app inside". */
export function useHubLinkActions(linkId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const failed = useMutationErrorToast();
  const unlink = useMutation({
    mutationFn: () => api.unlinkAppLinkById(linkId),
    onSuccess: () => {
      // The next hub may be the primary now: the list is read again.
      editLinks(client, (links) => links.filter((link) => link.linkId !== linkId));
      void client.invalidateQueries({ queryKey: APP_LINKS_QUERY_KEY, exact: true });
    },
    onError: failed(t('appLink.linked.unlinkFailed')),
  });
  const setHostedUi = useMutation({
    mutationFn: (enabled: boolean) => api.setAppLinkHostedUiById(linkId, { enabled }),
    onSuccess: (status: AppLinkStatus) => {
      editLinks(client, (links) => links.map((link) => (link.linkId === linkId ? status : link)));
    },
    onError: failed(t('appLink.hostedUi.saveFailed')),
  });
  return { unlink, setHostedUi };
}

/** P.12: the packed plugins (`.ahplugin`) in the project, read while the Stage dialog is open. */
export function useAppLinkPluginPackages(projectId: Id, active: boolean) {
  const { api } = useServices();
  return useQuery({
    queryKey: [...APP_LINK_PROJECTS_QUERY_KEY, projectId, 'plugin-packages'],
    queryFn: ({ signal }) => api.listAppLinkPluginPackages(projectId, { signal }),
    enabled: active,
    staleTime: 0,
    retry: false,
  });
}

/** P.12: Stage in AutoHUB: the answer (staged, refused, app offline) is data, not an error; only a failed call is one. */
export function useAppLinkStagePlugin(projectId: Id) {
  const { api } = useServices();
  const failed = useMutationErrorToast();
  return useMutation({
    mutationFn: (input: { readonly path: string }) => api.stageAppLinkPlugin(projectId, { path: input.path }),
    onError: failed(t('appLink.jobs.stage.failed')),
  });
}
