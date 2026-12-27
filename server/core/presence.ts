/**
 * Presence for the people an answer names (`Person.presence`): `online` while they hold a realtime connection (the
 * `onlineUsers` hook, the realtime module), else `offline`. `away` and `busy` need a status of the person's own, which
 * no module offers yet. Without the realtime module everyone is `offline`.
 *
 *   const presence = await presenceOf(services, rows.map((row) => row.id));
 *   … { presence: presence(row.id) }
 */
import type { Presence } from '../../src/api/contract/index.ts';
import type { AppServices } from './module.ts';

export async function presenceOf(
  services: AppServices,
  userIds: readonly string[],
): Promise<(userId: string) => Presence> {
  const online = await services.hooks.onlineUsers(userIds);
  return (userId) => (online.has(userId) ? 'online' : 'offline');
}
