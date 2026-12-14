import { VisibilityState, type KnownContact } from "./VisibilityState";

export interface UnitObservation {
  unitId: number;
  ownerSmallId: number;
  unitType: string;
  tile: number;
}

export interface PlayerUnitView extends KnownContact {
  isCurrent: boolean;
}

export interface PlayerView {
  tick: number;
  units: PlayerUnitView[];
}

/**
 * Builds the unit portion of a private player view.
 *
 * The observation list is trusted server state. Undetected enemy observations
 * are never copied into the output. A previously detected enemy is represented
 * only by its last known position and timestamp until detected again.
 */
export class ViewBuilder {
  buildUnits(
    tick: number,
    viewerSmallId: number,
    observations: readonly UnitObservation[],
    visibility: VisibilityState,
  ): PlayerView {
    if (!Number.isSafeInteger(tick) || tick < 0) {
      throw new Error("invalid view tick");
    }
    const units: PlayerUnitView[] = [];
    const seenIds = new Set<number>();

    for (const unit of observations) {
      if (seenIds.has(unit.unitId)) {
        throw new Error(`duplicate unit observation: ${unit.unitId}`);
      }
      seenIds.add(unit.unitId);

      if (unit.ownerSmallId === viewerSmallId) {
        units.push({
          unitId: unit.unitId,
          ownerSmallId: unit.ownerSmallId,
          unitType: unit.unitType,
          tile: unit.tile,
          lastSeenTick: tick,
          isCurrent: true,
        });
        continue;
      }

      const detected = visibility.lastKnown(unit.unitId);
      if (detected && detected.lastSeenTick === tick) {
        // Only a detection stamped for this tick is allowed to expose the
        // current observation. The detection system writes the actual tile.
        units.push({ ...detected, isCurrent: true });
      } else if (detected) {
        // Preserve the last known contact, not the unit's hidden current tile.
        units.push({ ...detected, isCurrent: false });
      }
    }

    return { tick, units };
  }
}
