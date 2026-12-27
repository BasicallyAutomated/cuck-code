/**
 * How a person wipes working trees (devices D6), the same in the Code tab's panel and the fleet machine view:
 *
 *  - a tree that holds work (`treeHoldsWork`: uncommitted files, commits the canonical repository lacks, or counts
 *    not reported yet) is never wiped on a plain confirm: the person picks save-first or discard (WipeChoiceDialog);
 *  - a clean tree asks a plain danger confirm, then wipes without a mode;
 *  - "wipe all" asks the choice when any tree it covers holds work, else the plain confirm;
 *  - if the server answers `needs_choice` anyway (the tree changed since the list was read), the choice opens with
 *    the counts it answered, and nothing was deleted;
 *  - the answer is said in a toast (wiped, queued for an offline device, saved to a branch, or not wiped and why).
 *
 * The canonical repository is never offered: it is not a tree (the panels draw it apart, with no Wipe).
 */
import { useConfirm, useToast } from '@cuckcode/ui';
import { useState, type ReactNode } from 'react';
import {
  treeHoldsWork,
  type WipeMode,
  type WipeWorkingTreesAnswer,
  type WorkingTree,
} from '../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../copy/index.ts';
import { formatCount } from '../shell/index.ts';
import { useWipeWorktrees, type WipeTarget } from './queries.ts';
import { WipeChoiceDialog, type WipeChoiceSubject } from './WipeChoiceDialog.tsx';

/** A tree a person may wipe now: theirs to change, and not already on its way out. */
export const isWipeable = (tree: WorkingTree): boolean =>
  tree.canChange && tree.status !== 'wipe_queued' && tree.status !== 'wiping' && tree.status !== 'wiped';

interface Pending {
  readonly target: WipeTarget;
  readonly subject: WipeChoiceSubject;
}

export interface WipeFlow {
  /** Wipe one tree (the choice first when it holds work). */
  wipeTree(tree: WorkingTree): Promise<void>;
  /** Wipe every tree a scope covers (`trees`: what the person sees of it, to know whether any holds work). */
  wipeMany(
    target: Exclude<WipeTarget, { scope: 'tree' }>,
    trees: readonly WorkingTree[],
    words: { readonly title: CopyText; readonly description: CopyText; readonly confirm: CopyText },
  ): Promise<void>;
  /** The choice dialog while it is open (render it once, anywhere in the panel). */
  readonly dialog: ReactNode;
  readonly pending: boolean;
}

export function useWipeFlow(): WipeFlow {
  const t = useCopy();
  const confirm = useConfirm();
  const toast = useToast();
  const wipe = useWipeWorktrees();
  const [choice, setChoice] = useState<Pending | null>(null);

  const report = (answer: WipeWorkingTreesAnswer): void => {
    const counted = answer.results.filter((result) => result.outcome !== 'needs_choice');
    if (counted.length === 0) return;
    const one = counted.length === 1 ? counted[0] : undefined;
    if (one !== undefined) {
      const title =
        one.outcome === 'queued'
          ? t('worktrees.done.queued')
          : one.outcome === 'refused'
            ? t('worktrees.done.refused', { reason: t(`worktrees.refusal.${one.refusal ?? 'failed'}`) })
            : one.savedTo !== null
              ? t('worktrees.done.saved', { branch: one.savedTo })
              : t('worktrees.done.wiped');
      toast.show({ title, tone: one.outcome === 'refused' ? 'warning' : 'success' });
      return;
    }
    const count = (outcome: string) => formatCount(counted.filter((result) => result.outcome === outcome).length);
    toast.show({
      title: t('worktrees.done.summary', { wiped: count('wiped'), queued: count('queued'), refused: count('refused') }),
    });
  };

  const run = (target: WipeTarget, mode?: WipeMode): void => {
    wipe.mutate(mode === undefined ? { target } : { target, mode }, {
      onSuccess: (answer) => {
        report(answer);
        const waiting = answer.results.filter((result) => result.outcome === 'needs_choice');
        const first = waiting[0];
        if (mode !== undefined || first === undefined) return;
        setChoice({
          target,
          subject:
            waiting.length === 1
              ? { kind: 'one', dirtyFiles: first.dirtyFiles, ahead: first.ahead }
              : { kind: 'many', count: waiting.length },
        });
      },
    });
  };

  const wipeTree = async (tree: WorkingTree): Promise<void> => {
    const target: WipeTarget = { scope: 'tree', projectId: tree.projectId, treeId: tree.id };
    if (treeHoldsWork(tree)) {
      setChoice({ target, subject: { kind: 'one', dirtyFiles: tree.dirtyFiles, ahead: tree.ahead } });
      return;
    }
    const ok = await confirm({
      title: t('worktrees.wipe.title'),
      description: t('worktrees.wipe.description', { device: deviceLabel(t, tree) }),
      confirmLabel: t('worktrees.wipe.confirm'),
      tone: 'danger',
    });
    if (ok) run(target);
  };

  const wipeMany: WipeFlow['wipeMany'] = async (target, trees, words) => {
    const holding = trees.filter((tree) => isWipeable(tree) && treeHoldsWork(tree));
    if (holding.length > 0) {
      setChoice({ target, subject: { kind: 'many', count: holding.length } });
      return;
    }
    const ok = await confirm({
      title: words.title,
      description: words.description,
      confirmLabel: words.confirm,
      tone: 'danger',
    });
    if (ok) run(target);
  };

  const dialog =
    choice === null ? null : (
      <WipeChoiceDialog
        subject={choice.subject}
        pending={wipe.isPending}
        onClose={() => {
          setChoice(null);
        }}
        onChoose={(mode) => {
          run(choice.target, mode);
          setChoice(null);
        }}
      />
    );

  return { wipeTree, wipeMany, dialog, pending: wipe.isPending };
}

/** A tree's device as the panels name it: "This server" for the hub. */
export function deviceLabel(
  t: ReturnType<typeof useCopy>,
  tree: Pick<WorkingTree, 'machineId' | 'deviceName'>,
): string {
  return tree.machineId === null ? t('worktrees.device.hub') : tree.deviceName;
}
