import type { ClientID } from "@openfront/engine-api/Schemas";
import type { Game } from "@openfront/engine/game/Game";
import {
  ViewBuilder,
  type PlayerView,
  type UnitObservation,
} from "./ViewBuilder";
import { VisibilityState } from "./VisibilityState";

export interface PrivatePlayerView {
  clientID: ClientID;
  view: PlayerView;
  /** Units previously sent to this client that have since been destroyed. */
  removedUnitIds: number[];
}

/**
 * Builds private unit projections from the authoritative engine state.
 *
 * The initial detection rule is deliberately conservative and easy to verify:
 * a viewer detects enemy units only while they occupy tiles that viewer owns.
 * The map and territory are not filtered. When an enemy leaves owned territory,
 * only its last detected location is kept; when the enemy is destroyed, its
 * contact is removed.
 */
export class ServerVisibilityProjector {
  private readonly visibilityByClient = new Map<ClientID, VisibilityState>();
  private readonly viewBuilder = new ViewBuilder();
  private readonly lastSentUnitIds = new Map<ClientID, Set<number>>();

  build(game: Game): PrivatePlayerView[] {
    const tick = game.ticks();
    const liveUnits = game
      .units()
      .filter((unit) => !unit.isMarkedForDeletion());
    const liveUnitIds = new Set(liveUnits.map((unit) => unit.id()));
    const observations: UnitObservation[] = liveUnits.map((unit) => ({
      unitId: unit.id(),
      ownerSmallId: unit.owner().smallID(),
      unitType: unit.type(),
      tile: unit.tile(),
    }));

    const views: PrivatePlayerView[] = [];
    for (const player of game.players()) {
      const clientID = player.clientID();
      if (clientID === null) continue;

      let visibility = this.visibilityByClient.get(clientID);
      if (visibility === undefined) {
        visibility = new VisibilityState();
        this.visibilityByClient.set(clientID, visibility);
      }
      visibility.forgetDestroyedUnits(liveUnitIds);

      const ownedTiles = player.tiles();
      for (const unit of liveUnits) {
        if (unit.owner().smallID() === player.smallID()) continue;
        if (!ownedTiles.has(unit.tile())) continue;
        visibility.markDetected({
          unitId: unit.id(),
          ownerSmallId: unit.owner().smallID(),
          unitType: unit.type(),
          tile: unit.tile(),
          lastSeenTick: tick,
        });
      }

      const view = this.viewBuilder.buildUnits(
        tick,
        player.smallID(),
        observations,
        visibility,
      );
      const nextUnitIds = new Set(view.units.map((unit) => unit.unitId));
      const previousUnitIds = this.lastSentUnitIds.get(clientID) ?? new Set();
      const removedUnitIds = [...previousUnitIds].filter(
        (unitId) => !nextUnitIds.has(unitId),
      );
      this.lastSentUnitIds.set(clientID, nextUnitIds);

      views.push({
        clientID,
        view,
        removedUnitIds,
      });
    }

    return views;
  }

  forgetClient(clientID: ClientID): void {
    this.visibilityByClient.delete(clientID);
    this.lastSentUnitIds.delete(clientID);
  }

  clear(): void {
    this.visibilityByClient.clear();
    this.lastSentUnitIds.clear();
  }
}
