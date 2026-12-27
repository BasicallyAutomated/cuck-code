/**
 * Who may ask for a deploy from a session (ledger P.1, L.9; DESIGN § "keeps running when AutoHUB doesn't" › 2):
 * the targets are the app's settings (./local.ts), each a `target` coupling (the sessions keep running while it
 * deploys) except the settings' `self` target (D.7: this app's own deployment, the `self` coupling), and the asker is
 * the one local person. Anything else is refused before a card exists. (the old hosted build's
 * rules, the deployment itself and its paired hub asked for by CUCK_DEPLOY_ASKERS, are archived with it, L.11.)
 */
import type { Coupling } from './protocol.ts';

export interface DeployTargetRule {
  readonly id: string;
  /** What the person sees on the card. */
  readonly name: string;
  readonly coupling: Exclude<Coupling, 'none'>;
}

export interface DeployAsker {
  readonly userId: string;
}

export interface DeployRules {
  readonly targets: readonly DeployTargetRule[];
  /** A refusal reason, or null when this person may ask for a deploy of this target. */
  mayAsk(asker: DeployAsker | null, targetId: string): string | null;
  readonly coupling: (targetId: string) => Coupling;
}

/**
 * Local mode's rules: the app settings' targets, asked for only by the one local person (`localUserId`). `self`, when
 * the settings name one, is this app's own deployment: listed beside the others, with the `self` coupling.
 */
export function localDeployRules(
  targets: readonly { readonly id: string; readonly name: string }[],
  localUserId: string,
  self: { readonly targetId: string; readonly name: string } | null = null,
): DeployRules {
  const rules: DeployTargetRule[] = [
    ...targets.map((t) => ({ id: t.id, name: t.name, coupling: 'target' as const })),
    ...(self === null ? [] : [{ id: self.targetId, name: self.name, coupling: 'self' as const }]),
  ];
  return {
    targets: rules,
    coupling: (targetId) => rules.find((t) => t.id === targetId)?.coupling ?? 'none',
    mayAsk(asker, targetId) {
      if (!rules.some((t) => t.id === targetId))
        return `a session may deploy only the app's deploy targets (${rules.map((t) => t.id).join(', ') || 'none configured'})`;
      if (asker === null) return 'the session has no person to accept the card';
      if (asker.userId !== localUserId) return 'only the person of this app may ask for a deploy';
      return null;
    },
  };
}
