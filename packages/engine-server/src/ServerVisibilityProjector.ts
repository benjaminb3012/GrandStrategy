import type { UnitUpdate } from "@openfront/engine-api/game/GameUpdates";
import type { ClientID } from "@openfront/engine-api/Schemas";
import { UnitType } from "@openfront/engine-api/game/GameTypes";
import type { Game } from "@openfront/engine/game/Game";
import {
  ViewBuilder,
  type PlayerUnitView,
  type PlayerView,
  type UnitObservation,
} from "./ViewBuilder";
import { VisibilityState, type KnownTileState } from "./VisibilityState";

export interface PrivatePlayerView {
  clientID: ClientID;
  view: PlayerView;
  /** Complete server-built unit state for each contact in view.units. */
  unitUpdates: UnitUpdate[];
  /** Units previously sent to this client that have since been destroyed. */
  removedUnitIds: number[];
  /** Newly visible tiles, or the full current set for a snapshot. */
  visibleTiles: number[];
  /** Tiles that just left vision and should become dimmed memory. */
  hiddenTiles: number[];
  /** Newly explored tile refs, or the full explored set for a snapshot. */
  exploredTiles: number[];
  /** Last-known tile state and terrain observations; full on snapshots. */
  tileStateUpdates: KnownTileState[];
  /** True when this view carries a complete fog-of-war memory snapshot. */
  fogSnapshot: boolean;
}

// Units provide a modest local sight radius. Territory gives a one-tile
// surrounding buffer so borders do not reveal only their own cells.
const UNIT_SIGHT_RADIUS = 4;
const RADAR_SIGHT_RADIUS = UNIT_SIGHT_RADIUS + 2;

function copyUnitUpdate(update: UnitUpdate): UnitUpdate {
  return {
    ...update,
    missileTimerQueue: [...update.missileTimerQueue],
    warshipState: update.warshipState ? { ...update.warshipState } : undefined,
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

/**
 * A stale contact must not carry a route or target that predicts hidden
 * movement.
 */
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
 * Builds private map and unit projections from the authoritative engine.
 *
 * Visibility is determined by the player's land and owned units: owned tiles
 * and their eight neighboring tiles are visible, and each owned unit reveals
 * a radius around its current tile. Tile state is remembered only while seen;
 * unexplored tiles are never sent, and explored tiles retain their last
 * observed owner/terrain until they are seen again.
 */
export class ServerVisibilityProjector {
  private readonly visibilityByClient = new Map<ClientID, VisibilityState>();
  private readonly viewBuilder = new ViewBuilder();
  private readonly lastSentUnitIds = new Map<ClientID, Set<number>>();
  private readonly lastSeenUnitUpdates = new Map<
    ClientID,
    Map<number, UnitUpdate>
  >();
  private readonly hasSentFogSnapshot = new Set<ClientID>();
  private readonly lastVisibleTiles = new Map<ClientID, Set<number>>();

  build(
    game: Game,
    options: { onlyClientID?: ClientID; fullSnapshotClientID?: ClientID } = {},
  ): PrivatePlayerView[] {
    // Spawn selection needs the full map to remain usable. Start fog only
    // after the authoritative engine has ended its spawn phase.
    if (game.inSpawnPhase()) return [];

    const tick = game.ticks();
    const map = game.map();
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
      if (
        clientID === null ||
        (options.onlyClientID !== undefined &&
          clientID !== options.onlyClientID)
      ) {
        continue;
      }

      let visibility = this.visibilityByClient.get(clientID);
      if (visibility === undefined) {
        visibility = new VisibilityState();
        this.visibilityByClient.set(clientID, visibility);
      }
      visibility.forgetDestroyedUnits(liveUnitIds);

      const visible = new Set<number>();
      const addVisible = (tile: number): void => {
        if (!map.isValidRef(tile)) return;
        visible.add(tile);
      };

      // The player sees their own territory plus the immediate surrounding
      // cells, giving territory edges a useful visual boundary.
      const neighborScratch: number[] = new Array(8);
      for (const ownedTile of player.tiles()) {
        addVisible(ownedTile);
        const neighborCount = map.neighbors8(ownedTile, neighborScratch);
        for (let i = 0; i < neighborCount; i++) {
          addVisible(neighborScratch[i]);
        }
      }

      // Owned units provide mobile reconnaissance even outside the player's
      // land. This is intentionally a small fixed radius for every unit type.
      for (const unit of liveUnits) {
        if (unit.owner().smallID() !== player.smallID()) continue;
        // A radar only provides reconnaissance once construction is complete.
        // This calculation runs independently for each authenticated player,
        // so neither public multiplayer nor private-lobby opponents inherit
        // another player's radar coverage.
        if (
          unit.type() === UnitType.Radar &&
          unit.isUnderConstruction()
        ) {
          continue;
        }
        const sightRadius =
          unit.type() === UnitType.Radar
            ? RADAR_SIGHT_RADIUS
            : UNIT_SIGHT_RADIUS;
        map.forEachTileInCircle(unit.tile(), sightRadius, (tile) => {
          addVisible(tile);
        });
      }

      const visibleTiles = [...visible].sort((a, b) => a - b);
      const newlyExploredTiles: number[] = [];
      const changedTileStates: KnownTileState[] = [];

      // Capture tile ownership and terrain only while currently visible. Never
      // refresh an explored tile from hidden authoritative state.
      for (const tile of visibleTiles) {
        if (visibility.markExplored(tile)) newlyExploredTiles.push(tile);
        if (
          visibility.rememberTileState(
            tile,
            map.tileState(tile),
            map.terrainByte(tile),
          )
        ) {
          changedTileStates.push({
            tile,
            state: map.tileState(tile),
            terrainByte: map.terrainByte(tile),
          });
        }
      }

      // Enemy reconnaissance shares the same map visibility rule. Own units
      // are always visible to their owner.
      for (const unit of liveUnits) {
        if (unit.owner().smallID() === player.smallID()) continue;
        if (!visible.has(unit.tile())) continue;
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
      const visibleContacts: PlayerUnitView[] = [];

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

      const fogSnapshot =
        !this.hasSentFogSnapshot.has(clientID) ||
        options.fullSnapshotClientID === clientID;
      this.hasSentFogSnapshot.add(clientID);
      const previousVisible = this.lastVisibleTiles.get(clientID) ?? new Set();
      const visibleTileSet = new Set(visibleTiles);
      const visibleTileDelta = fogSnapshot
        ? visibleTiles
        : visibleTiles.filter((tile) => !previousVisible.has(tile));
      const hiddenTiles = fogSnapshot
        ? []
        : [...previousVisible].filter((tile) => !visibleTileSet.has(tile));
      this.lastVisibleTiles.set(clientID, visibleTileSet);

      views.push({
        clientID,
        view,
        unitUpdates,
        removedUnitIds,
        visibleTiles: visibleTileDelta,
        hiddenTiles,
        exploredTiles: fogSnapshot
          ? visibility.exploredTiles()
          : newlyExploredTiles,
        tileStateUpdates: fogSnapshot
          ? visibility.tileStateSnapshots()
          : changedTileStates,
        fogSnapshot,
      });
    }

    return views;
  }

  forgetClient(clientID: ClientID): void {
    this.visibilityByClient.delete(clientID);
    this.lastSentUnitIds.delete(clientID);
    this.lastSeenUnitUpdates.delete(clientID);
    this.hasSentFogSnapshot.delete(clientID);
    this.lastVisibleTiles.delete(clientID);
  }

  clear(): void {
    this.visibilityByClient.clear();
    this.lastSentUnitIds.clear();
    this.lastSeenUnitUpdates.clear();
    this.hasSentFogSnapshot.clear();
    this.lastVisibleTiles.clear();
  }
}
