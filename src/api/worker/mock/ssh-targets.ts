/**
 * The SSH targets panel's mock fragment: serves the variants in src/mocks/ssh-targets.mock.ts (it holds no data
 * itself) and keeps each change, so the panel reads it back: adding a target, on/off (off ends every lease), rules,
 * ending a lease and the kill switch. Only a target the person manages changes; a lease its holder may end.
 */
import { codeApi } from '../../contract/code.ts';
import type { ApiErrorBody, SshTargetEntry, SshTargetsData, sshTargetsApi } from '../../contract/index.ts';
import { createSshTargetsMocks } from '../../../mocks/ssh-targets.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createSshTargetsMock: MockFeature<typeof sshTargetsApi> = (mock) => {
  const changed = new Map<string, SshTargetEntry>();
  const added: SshTargetEntry[] = [];
  const data = mock.data.endpoints;
  /** An unknown code project answers not_found, like the server's routes (null: code is switched off). */
  const projectOf = (projectId: string): void => {
    mock.code?.requireProject(projectId);
  };
  const all = (): readonly SshTargetEntry[] => [...data.listSshTargets.populated.targets, ...added];
  const current = (targetId: string): SshTargetEntry | undefined =>
    changed.get(targetId) ?? all().find((target) => target.id === targetId);
  const view = (base: SshTargetsData): SshTargetsData => ({
    ...base,
    targets: [...base.targets, ...added].map((target) => current(target.id) ?? target),
  });
  const change = (
    targetId: string,
    refusal: ApiErrorBody,
    next: (target: SshTargetEntry) => SshTargetEntry,
    allowed: (target: SshTargetEntry) => boolean = (target) => target.canManage,
  ): SshTargetEntry => {
    const target = current(targetId);
    if (target === undefined || !allowed(target)) throw new ApiFailure(refusal);
    const updated = next(target);
    changed.set(targetId, updated);
    return updated;
  };
  return {
    listSshTargets: ({ path }, ctx) => {
      const variants = data.listSshTargets;
      return mock.query('listSshTargets', path.projectId, null, ctx, variants, (mode) => {
        projectOf(path.projectId);
        return mode === 'empty' ? variants.empty : view(variants.populated);
      });
    },
    createSshTarget: ({ path, body }, ctx) => {
      const variants = data.createSshTarget;
      return mock.mutation('createSshTarget', null, ctx, variants, () => {
        projectOf(path.projectId);
        const target: SshTargetEntry = {
          ...variants.success,
          id: mock.newId(),
          name: body.name,
          host: body.host,
          port: body.port,
          username: body.username,
          credentialSecret: body.credentialSecret,
          via: { machineId: body.viaMachineId, online: true },
          viaRoot: body.viaRoot,
          readCommands: body.readCommands,
          leases: [],
          createdAt: mock.iso(),
        };
        added.push(target);
        return target;
      });
    },
    scanSshHostKeys: ({ path }, ctx) => {
      const variants = data.scanSshHostKeys;
      return mock.mutation('scanSshHostKeys', null, ctx, variants, () => {
        projectOf(path.projectId);
        return variants.success;
      });
    },
    updateSshTarget: ({ path, body }, ctx) => {
      const variants = data.updateSshTarget;
      return mock.mutation('updateSshTarget', null, ctx, variants, () =>
        change(path.targetId, variants.error.error, (target) => ({
          ...target,
          disabled: body.disabled,
          leases: body.disabled ? [] : target.leases,
          level: body.disabled ? 'none' : 'write',
          levelReason: body.disabled ? 'disabled' : 'owner',
        })),
      );
    },
    endSshTargetLease: ({ path }, ctx) => {
      const variants = data.endSshTargetLease;
      return mock.mutation('endSshTargetLease', null, ctx, variants, () =>
        change(
          path.targetId,
          variants.error.error,
          (target) => ({ ...target, leases: target.leases.filter((lease) => lease.id !== path.leaseId) }),
          (target) => target.canManage || target.leases.some((lease) => lease.id === path.leaseId && lease.mine),
        ),
      );
    },
    killSshTargetLeases: ({ path }, ctx) => {
      const variants = data.killSshTargetLeases;
      return mock.mutation('killSshTargetLeases', null, ctx, variants, () => {
        const target = current(path.targetId);
        const mine = (target?.leases ?? []).filter((lease) => target?.canManage === true || lease.mine);
        if (target === undefined || mine.length === 0) throw new ApiFailure(variants.error.error);
        changed.set(path.targetId, { ...target, leases: target.leases.filter((lease) => !mine.includes(lease)) });
        return { ended: mine.length };
      });
    },
    // @gen:handlers
  };
};

/** SSH targets' fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const sshTargetsMockFragment: MockFragment<typeof sshTargetsApi> = {
  // Reads the code workspace (an unknown code project answers not_found).
  needs: [codeApi],
  data: createSshTargetsMocks,
  handlers: createSshTargetsMock,
};
