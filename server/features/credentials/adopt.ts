/**
 * A credential the linked AutoHUB shares with this app is usable BY NAME from the moment it is shared
 * (2026-12-08). The hub names it in what it answers an agent (an accepted card made a website's key and shared it), and
 * the agent uses that name; before this, the name was refused until the person also linked it in Credentials by hand.
 *
 * So a name the person has no credential for is looked for among the hub's offers (./hub.ts › hubOffers, asked live
 * every time: a credential shared a moment ago is found without a restart): an offer of exactly that name, not linked
 * yet, is linked here (./service.ts › linkHub) for the asking project, the asking tool and (http) the asking host only,
 * and NOT trusted, so its first use still asks the person (./broker.ts). Nothing else is linked, and a hub that cannot
 * be reached adopts nothing: the refusal then says why and how the person gets it (`adoptRefusal`).
 *
 * list_credentials names those offers too (`sharedNotLinked`, one report): a card told the agent a credential
 * was shared, so the agent must see it there before its first use links it.
 */
import type { CredentialTool, HubCredentialOffer } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { hubCredentialKey, hubLinkIds, hubOffers, type HubState } from './hub.ts';
import { linkHub, rowsOf, type CredentialRow, type StoreEnv } from './service.ts';

export interface AdoptUse {
  readonly projectId: string;
  readonly tool: CredentialTool;
  readonly host: string | null;
}

/** What became of a name the person had no credential for. */
export type AdoptOutcome = 'linked' | 'not-shared' | 'ambiguous' | 'hub-unavailable' | 'no-host' | 'link-failed';

/**
 * The offers of every paired hub that are not linked here, of a name no credential of the person has and that only
 * one hub shares (two hubs sharing a name is ambiguous: neither is offered by name), with the hubs' state. Never a
 * value: an offer is a name, a type and a description.
 */
export async function hubSharesNotLinked(
  services: AppServices,
  env: StoreEnv,
  userId: string,
  rows?: readonly CredentialRow[],
): Promise<{
  readonly state: HubState;
  readonly offers: readonly HubCredentialOffer[];
  readonly ambiguous: ReadonlySet<string>;
}> {
  const mine = rows ?? (await rowsOf(env, userId));
  // Each hub's offer is "linked as" only by a credential of that hub (as the Credentials page lists them, ./module.ts).
  const linked = new Map(
    mine.flatMap((row) => {
      const link = row.hub_link_id ?? null;
      return row.hub_credential_id === null || link === null
        ? []
        : [[hubCredentialKey(link, row.hub_credential_id), row.id] as const];
    }),
  );
  let answer;
  try {
    answer = await hubOffers(services, env.db, linked, userId, await hubLinkIds(services, env.db));
  } catch {
    return { state: 'error', offers: [], ambiguous: new Set() };
  }
  const names = new Set(mine.map((row) => row.name));
  const open = answer.items.filter((item) => item.linkedAs === null && !names.has(item.name));
  const count = new Map<string, number>();
  for (const item of open) count.set(item.name, (count.get(item.name) ?? 0) + 1);
  const ambiguous = new Set([...count].filter(([, n]) => n > 1).map(([name]) => name));
  return {
    state: answer.state,
    offers: answer.state === 'ok' ? open.filter((item) => !ambiguous.has(item.name)) : [],
    ambiguous,
  };
}

/** Links each of `names` the hub shares and the person has not linked; answers what became of each name. */
export async function adoptHubSharesByName(
  services: AppServices,
  env: StoreEnv,
  userId: string,
  names: readonly string[],
  use: AdoptUse,
): Promise<ReadonlyMap<string, AdoptOutcome>> {
  const outcomes = new Map<string, AdoptOutcome>();
  if (names.length === 0) return outcomes;
  // An http credential must name its hosts (./service.ts › checkRules): without the asking host there is nothing to link.
  if (use.tool === 'http' && use.host === null) {
    for (const name of names) outcomes.set(name, 'no-host');
    return outcomes;
  }
  const shares = await hubSharesNotLinked(services, env, userId);
  for (const name of new Set(names)) {
    const offer = shares.offers.find((item) => item.name === name);
    if (shares.state !== 'ok') outcomes.set(name, 'hub-unavailable');
    else if (shares.ambiguous.has(name)) outcomes.set(name, 'ambiguous');
    else if (offer?.linkId === undefined) outcomes.set(name, 'not-shared');
    else {
      try {
        await linkHub(
          env,
          userId,
          {
            hubCredentialId: offer.hubCredentialId,
            linkId: offer.linkId,
            rules: {
              projectIds: [use.projectId],
              tools: [use.tool],
              hosts: use.tool === 'http' && use.host !== null ? [use.host] : [],
              trusted: false,
              fillAnywhere: false,
            },
          },
          offer,
        );
        outcomes.set(name, 'linked');
      } catch {
        // Its name taken meanwhile, or the link refused: left for the person to link in Credentials.
        outcomes.set(name, 'link-failed');
      }
    }
  }
  return outcomes;
}

const LINK_IT = 'ask the person to link it in Settings › Credentials (or add it there)';

/** The refusal of a name that is still not one of the person's credentials: why, and how the person gets it. */
export function adoptRefusal(name: string, outcome: AdoptOutcome | undefined): string {
  const head = `${name} is not one of your credentials`;
  switch (outcome) {
    case 'hub-unavailable':
      return `${head} here, and AutoHUB could not be asked whether it shares it now: try again shortly, or ${LINK_IT}.`;
    case 'ambiguous':
      return `${head} here, and more than one linked AutoHUB shares a credential named ${name}: ${LINK_IT} from the right hub.`;
    case 'no-host':
      return `${head} here, and an http request without a host cannot link a shared one: name the host it is for.`;
    case 'link-failed':
      return `${head} here; AutoHUB shares it, but linking it here failed: ${LINK_IT}.`;
    default:
      return (
        `${head}, and no linked AutoHUB shares one of that name now (list_credentials names both). If AutoHUB said ` +
        `it shared it, check the exact name there; otherwise ${LINK_IT}.`
      );
  }
}
