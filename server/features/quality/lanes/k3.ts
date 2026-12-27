/**
 * Lane K3's wiring (docs/architecture/quality-program.md): the session map's start slot (../../knowledge-bases/map/start-slot.ts) under the project's knowledge mode.
 * A stub until the lane replaces this body: it plugs in nothing, so every port is the runtime's.
 */
import { NOTHING, type QualityLane } from './types.ts';

export const k3Quality: QualityLane = () => NOTHING;
