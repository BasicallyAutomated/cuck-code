/**
 * The analytics event catalog — THE list of product events the app records (capability `analytics.events`):
 * each event's name and the shape of its properties. `track()` accepts nothing else, so an event is added here
 * first (docs/recipes/wire-an-analytics-vendor.md › Add an event).
 *
 * Content-free by rule: ids of things the app defines (a page id, a plan id, a meter, a locale), counts and
 * flags — never user text, names, emails, message content or ids of a user's records. A vendor sink adds its
 * own user id after consent; the catalog never carries one.
 */
import type { LocaleId } from '../../../config/locales.ts';
import type { BillingInterval, MeterId } from '../../api/contract/index.ts';

export interface AnalyticsEvents {
  /** A page of the app was shown (route changes; not search-param changes). */
  readonly page_viewed: { readonly page: string };
  /** The user sent a message (the chat's composer). */
  readonly message_sent: { readonly kind: 'assistant' | 'direct' | 'group' | 'channel'; readonly attachments: number };
  /** The plans dialog opened; `reason` is what led there (a meter, a plan gate, the settings). */
  readonly plans_viewed: { readonly reason: string };
  /** A plan change was asked for. */
  readonly plan_change_started: { readonly plan: string; readonly interval: BillingInterval | 'none' };
  /** The server took a plan change (`changed`, `scheduled`, or sent to `checkout`). */
  readonly plan_change_finished: { readonly plan: string; readonly outcome: 'changed' | 'scheduled' | 'checkout' };
  /** A usage limit showed its warning or its hard stop. */
  readonly limit_shown: { readonly meter: MeterId; readonly level: 'warning' | 'reached' };
  /** The user picked a language (the app reloads in it). */
  readonly locale_changed: { readonly locale: LocaleId | 'system' };
  /** A tour ended. */
  readonly tour_finished: { readonly tour: string; readonly outcome: 'completed' | 'skipped'; readonly steps: number };
  // @gen:analytics-events (new events go above this line)
}

export type AnalyticsEventName = keyof AnalyticsEvents;
