import type { UnitSystem } from '../ui/units';
import type { ActiveLevel } from '../ui/levelState';

type Handler<T> = (payload: T) => void;

/** Minimal typed pub/sub used for cross-layer communication. */
export class EventBus<Events extends Record<string, unknown>> {
  private handlers = new Map<keyof Events, Set<Handler<never>>>();

  on<K extends keyof Events>(type: K, fn: Handler<Events[K]>): () => void {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    set.add(fn as Handler<never>);
    return () => set!.delete(fn as Handler<never>);
  }

  emit<K extends keyof Events>(type: K, payload: Events[K]): void {
    this.handlers.get(type)?.forEach((fn) => (fn as Handler<Events[K]>)(payload));
  }
}

/** Application-wide events. Add new ones here as layers need them. */
export type AppEvents = {
  /** Sun moved: elevation/azimuth in degrees (true azimuth), date in UTC. */
  'sun:changed': { date: Date; elevation: number; azimuth: number; direction: [number, number, number] };
  /** Camera mode switched. */
  'view:mode': { mode: 'walk' | 'orbit' };
  /** Request to move the walker to a position (plan metres), optionally at an explicit floor elevation (e.g. Roof Terrace). */
  'walk:teleport': { x: number; z: number; headingDeg?: number; footY?: number };
  /** Request to frame an arbitrary target in orbit mode. */
  'orbit:frame': { target: [number, number, number]; position: [number, number, number] };
  /** Request to jump to the full-campus overview (all 8 towers). */
  'view:campus': Record<string, never>;
  /** Request to change the sun's local IST time of day (minutes since midnight, e.g. for day/night interior lighting preview). */
  'sun:setTime': { minutes: number };
  /** Temporarily pause camera orbit/drag-look while dragging an interactive object (e.g. furniture placement). */
  'interaction:lock': { locked: boolean };
  /** Suppress click-to-re-lock Pointer Lock while a cursor-driven tool (e.g. interior editing or tape measure) is active. */
  'interaction:suppressPointerLock': { source: string; suppressed: boolean };
  /** Measurement unit system toggled between Imperial (`ft·in` / `sq ft`) and Metric (`m` / `mm` / `m²`). */
  'units:changed': { units: UnitSystem };
  /** Active vertical floor level changed on multi-level layouts (`ground` ↔ `terrace`). */
  'level:changed': { level: ActiveLevel };
  /** Interior artificial lighting state changed (used for evening exposure & IBL probe blending). */
  'lighting:interior': { enabled: boolean; cctK: number; intensity: number };
};
