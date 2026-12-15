import type { UnitUpdate } from "@openfront/engine-api/game/GameUpdates";
import type { UnitUpdate } from "@openfront/engine-api/game/GameUpdates";
import type { ClientID } from "@openfront/engine-api/Schemas";
import type { Game } from "@openfront/engine/game/Game";
import {
  ViewBuilder,
  type PlayerUnitView,
  type PlayerView,
  type UnitObservation,
} from "./ViewBuilder";
import { VisibilityState } from "./VisibilityState";

export interface PrivatePlayerView {
  clientID: ClientID;
  view: PlayerView;
  /** Complete server-built unit state for each contact in view.units. */
  unitUpdates: UnitUpdate[];
  /** Units previously sent to this client that have since been destroyed. */
  removedUnitIds: number[];
}

function copyUnitUpdate(update: UnitUpdate): UnitUpdate {
  return {
    ...update,
    missileTimerQueue: [...update.missileTimerQueue],
    warshipState: update.warshipState
      ? { ...update.warshipState }
      : undefined,
    transportShipState: update.transportShipState
      ? { ...update.transportShipState }
      : undefined,
    nukeState: update.nukeState
      ? {
          ...update.nukeState,
          trajectory: update.nukeState.trajectory
            ? [...update.nukeState.trajectory]
            : undefined,
        }
      : undefined,
    samUpgrade: update.samUpgrade ? { ...update.samUpgrade } : undefined,
  };
}

/** A stale contact must not carry a route or target that predicts hidden movement. */
function freezeUnitUpdate(update: UnitUpdate, tile: number): UnitUpdate {
  const frozen = copyUnitUpdate(update);
  frozen.pos = tile;
  frozen.lastPos = tile;
  frozen.targetTile = undefined;
  frozen.targetUnitId = undefined;
  if (frozen.nukeState) {
    frozen.nukeState = {
      targetedBySam: frozen.nukeState.targetedBySam,
      waitTicks: frozen.nukeState.waitTicks,
    };
  }
  if (frozen.warshipState) {
    frozen.warshipState = {
      ...frozen.warshipState,
      patrolTile: undefined,
      retreatPort: undefined,
      isInCombat: false,
    };
  }
  return frozen;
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
  private readonly lastSeenUnitUpdates = new Map<
    ClientID,
    Map<number, UnitUpdate>
  >();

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
      const lastSeen = this.lastSeenUnitUpdates.get(clientID) ?? new Map();
      this.lastSeenUnitUpdates.set(clientID, lastSeen);
      const liveById = new Map(liveUnits.map((unit) => [unit.id(), unit]));
      const unitUpdates: UnitUpdate[] = [];
      const visibleContacts = [];

      for (const contact of view.units) {
        const live = liveById.get(contact.unitId);
        if (live === undefined) continue;

        const isOwned = contact.ownerSmallId === player.smallID();
        if (isOwned) {
          unitUpdates.push(copyUnitUpdate(live.toUpdate()));
          visibleContacts.push(contact);
          continue;
        }

        if (contact.isCurrent) {
          const current = copyUnitUpdate(live.toUpdate());
          lastSeen.set(contact.unitId, current);
          unitUpdates.push(current);
          visibleContacts.push(contact);
          continue;
        }

        const previous = lastSeen.get(contact.unitId);
        if (previous === undefined) continue;
        unitUpdates.push(freezeUnitUpdate(previous, contact.tile));
        visibleContacts.push(contact);
      }

      view.units = visibleContacts;
      const nextUnitIds = new Set(view.units.map((unit) => unit.unitId));
      const previousUnitIds = this.lastSentUnitIds.get(clientID) ?? new Set();
      const removedUnitIds = [...previousUnitIds].filter(
        (unitId) => !nextUnitIds.has(unitId),
      );
      this.lastSentUnitIds.set(clientID, nextUnitIds);
      for (const unitId of [...lastSeen.keys()]) {
        if (!liveUnitIds.has(unitId)) lastSeen.delete(unitId);
      }

      views.push({
        clientID,
        view,
        unitUpdates,
        removedUnitIds,
      });
    }

    return views;
  }

  forgetClient(clientID: ClientID): void {
    this.visibilityByClient.delete(clientID);
    this.lastSentUnitIds.delete(clientID);
    this.lastSeenUnitUpdates.delete(clientID);
  }

  clear(): void {
    this.visibilityByClient.clear();
    this.lastSentUnitIds.clear();
    this.lastSeenUnitUpdates.clear();
  }
}
