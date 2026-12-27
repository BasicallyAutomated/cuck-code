/**
 * A published page's address as the person opens it. The hub answers a publish with its page as a path on the hub
 * (`/api/plugins/cuck/p/<id>`), and the app's link opener takes only whole http(s) addresses, so "Open page" did
 * nothing (2026-11-26). The card leaves here with the linked hub's own address in front: the cards already kept,
 * and every new outcome. Accounts phase 4b: the address of the hub that holds the card (its link's).
 */
import type { AppServices } from '../../../core/module.ts';
import { loadLink } from '../repo.ts';
import { cardLinkOf } from './cards.ts';

/** `url` on the hub at `hubUrl`: whole addresses as they are, a path joined onto the hub's address. */
export function pageUrlOnHub(url: string | null, hubUrl: string | null): string | null {
  if (url === null || hubUrl === null) return url;
  try {
    return new URL(url, hubUrl.endsWith('/') ? hubUrl : `${hubUrl}/`).href;
  } catch {
    return url;
  }
}

/** The card with its page address whole (a publish card only; an approval card has none). */
export async function onHub<T extends { readonly type: string }>(
  services: AppServices,
  pending: Promise<T>,
): Promise<T> {
  const card = await pending;
  if (card.type !== 'hub_publish') return card;
  const publish = card as T & { readonly url: string | null };
  if (publish.url === null || /^https?:\/\//i.test(publish.url)) return card;
  const linkId = await cardLinkOf(services.db, (card as T & { readonly id: string }).id);
  const link = linkId === undefined ? undefined : await loadLink(services.db, linkId);
  return { ...publish, url: pageUrlOnHub(publish.url, link?.hub_url ?? null) };
}
