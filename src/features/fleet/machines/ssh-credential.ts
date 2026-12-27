/**
 * The credential an SSH machine signs in with, as the add dialog and Replace key keep it while it is being chosen
 * (./SshCredentialFields.tsx draws it): the draft, and the credential the API takes (null while it is incomplete).
 */
import { useQuery } from '@tanstack/react-query';
import type { SshMachineCredential, SshMachineKey } from '../../../api/contract/index.ts';
import { projectsQuery } from '../../../app/code/projects.ts';
import { useServices } from '../../../app/services.ts';

export type SshCredentialKind = SshMachineCredential['kind'];

export const SSH_CREDENTIAL_KINDS: readonly SshCredentialKind[] = ['generated', 'key', 'secret'];

export interface SshCredentialDraft {
  readonly kind: SshCredentialKind;
  /** The key made here (kind `generated`), once made. */
  readonly key: SshMachineKey | null;
  readonly privateKey: string;
  readonly passphrase: string;
  /** The project and secret picked ('' : the first one). */
  readonly projectId: string;
  readonly secretName: string;
}

export const EMPTY_SSH_CREDENTIAL: SshCredentialDraft = {
  kind: 'generated',
  key: null,
  privateKey: '',
  passphrase: '',
  projectId: '',
  secretName: '',
};

/** The draft's credential (null while incomplete), and the secret picker's projects and names. */
export function useSshCredential(draft: SshCredentialDraft, enabled: boolean) {
  const { api } = useServices();
  const wantsSecret = enabled && draft.kind === 'secret';
  const projects = useQuery({ ...projectsQuery(api), enabled: wantsSecret });
  const projectList = projects.data?.data ?? [];
  const project = draft.projectId === '' ? (projectList[0]?.id ?? '') : draft.projectId;
  const secrets = useQuery({
    queryKey: ['machines', 'ssh-secrets', project],
    queryFn: ({ signal }) => api.listCodeProjectSecrets(project, { signal }),
    enabled: wantsSecret && project !== '',
  });
  const names = (secrets.data?.items ?? []).map((item) => item.name);
  const secret = draft.secretName === '' ? (names[0] ?? '') : draft.secretName;
  const passphrase = draft.passphrase === '' ? {} : { passphrase: draft.passphrase };
  const credential: SshMachineCredential | null =
    draft.kind === 'generated'
      ? draft.key === null
        ? null
        : { kind: 'generated', keyId: draft.key.keyId }
      : draft.kind === 'key'
        ? draft.privateKey.trim() === ''
          ? null
          : { kind: 'key', privateKey: draft.privateKey, ...passphrase }
        : secret === '' || project === ''
          ? null
          : { kind: 'secret', projectId: project, name: secret, ...passphrase };
  return { credential, projectList, project, names, secret };
}
