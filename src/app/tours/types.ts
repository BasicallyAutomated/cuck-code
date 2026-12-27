/**
 * Tour definitions (capability `tours.enabled`): the shell's first-run tour (./shell-tour.ts) and those feature
 * manifests declare (`tours`). Data only: the library's Tour shows them, src/app/tours/TourHost decides when.
 */
import type { FlagName } from '../../../config/flags.ts';
import type { PlainCopyKey } from '../../copy/index.ts';
import type { RouteId } from '../route-paths.ts';

export interface TourStepDefinition {
  /** Unique within the tour. */
  readonly id: string;
  /** The `TourAnchor` id it points at (`shell.nav`, `chat.composer`). Not on the page: the step is left out. */
  readonly anchor: string;
  readonly titleKey: PlainCopyKey;
  readonly bodyKey: PlainCopyKey;
  /** Which side of the anchor the popup prefers (default `bottom`). */
  readonly side?: 'top' | 'bottom' | 'inline-start' | 'inline-end';
}

export interface TourDefinition {
  /** Unique across the app: prefix it with the owner (`shell.firstRun`, `chat.firstVisit`). Remembered by it. */
  readonly id: string;
  /** The page it runs on (a route id); omitted: any page of the shell. */
  readonly route?: RouteId;
  /** A remote flag that must be on for it to run (config/flags.ts): roll a tour out, or switch it off remotely. */
  readonly flag?: FlagName;
  /** Names the tour for assistive technology; default "Welcome tour". */
  readonly labelKey?: PlainCopyKey;
  readonly steps: readonly TourStepDefinition[];
}
