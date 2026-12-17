import { UnitType } from "@openfront/engine-api/game/GameTypes";
import {
  GameUpdateType,
  type UnitUpdate,
} from "@openfront/engine-api/game/GameUpdates";
import type { ClientID } from "@openfront/engine-api/Schemas";
import { ServerVisibilityProjector } from "@openfront/engine-server";
import type { Game, Player, Unit } from "@openfront/engine/game/Game";
import { describe, expect, it } from "vitest";

function makeUnit(
  id: number,
  owner: Player,
  tile: number,
  type: UnitType = UnitType.TransportShip,
  underConstruction = false,
): Unit {
  const update: UnitUpdate = {
    type: GameUpdateType.Unit,
    unitType: type,
    troops: 30,
    id,
    ownerID: owner.smallID(),
    pos: tile,
    lastPos: tile,
    isActive: true,
    reachedTarget: false,
    targetable: true,
    markedForDeletion: false,
    targetTile: tile + 1,
    targetUnitId: id + 100,
    missileTimerQueue: [2, 4],
    nukeState: {
      trajectory: [tile, tile + 1, tile + 2],
      targetedBySam: false,
      waitTicks: 1,
    },
    level: 1,
    hasTrainStation: false,
  };
  return {
    id: () => id,
    owner: () => owner,
    type: () => type,
    tile: () => tile,
    isUnderConstruction: () => underConstruction,
    isMarkedForDeletion: () => false,
    toUpdate: () => ({ ...update, pos: tile, lastPos: tile }),
  } as unknown as Unit;
}

function makePlayer(
  clientID: string,
  smallID: number,
  tiles: ReadonlySet<number>,
): Player {
  return {
    clientID: () => clientID as ClientID,
    smallID: () => smallID,
    tiles: () => tiles,
  } as unknown as Player;
}

function makeMap(width = 20, height = 20) {
  const tileStates = new Uint16Array(width * height);
  const terrainBytes = new Uint8Array(width * height);
  return {
    tileStates,
    terrainBytes,
    isValidRef: (tile: number) =>
      Number.isInteger(tile) && tile >= 0 && tile < width * height,
    neighbors8: (tile: number, out: number[]) => {
      const x = tile % width;
      const y = Math.floor(tile / width);
      let count = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          out[count++] = ny * width + nx;
        }
      }
      return count;
    },
    forEachTileInCircle: (
      tile: number,
      radius: number,
      callback: (tile: number, distanceSquared: number) => void,
    ) => {
      const cx = tile % width;
      const cy = Math.floor(tile / width);
      const radiusSquared = radius * radius;
      for (
        let y = Math.max(0, cy - radius);
        y <= Math.min(height - 1, cy + radius);
        y++
      ) {
        for (
          let x = Math.max(0, cx - radius);
          x <= Math.min(width - 1, cx + radius);
          x++
        ) {
          const dx = x - cx;
          const dy = y - cy;
          const distanceSquared = dx * dx + dy * dy;
          if (distanceSquared <= radiusSquared) {
            callback(y * width + x, distanceSquared);
          }
        }
      }
    },
    tileState: (tile: number) => tileStates[tile],
    terrainByte: (tile: number) => terrainBytes[tile],
  };
}

describe("server visibility projection", () => {
  it("does not activate fog during the spawn-selection phase", () => {
    const viewer = makePlayer("spawn-viewer", 1, new Set([10]));
    const map = makeMap();
    const game = {
      ticks: () => 0,
      inSpawnPhase: () => true,
      players: () => [viewer],
      units: () => [],
      map: () => map,
    } as unknown as Game;

    expect(new ServerVisibilityProjector().build(game)).toEqual([]);
  });

  it("does not extend fog-of-war visibility for completed radar buildings", () => {
    const owner = makePlayer("radar-owner", 1, new Set());
    const opponent = makePlayer("radar-opponent", 2, new Set());
    const radar = makeUnit(90, owner, 210, UnitType.Radar);
    const game = {
      ticks: () => 1,
      inSpawnPhase: () => false,
      players: () => [owner, opponent],
      units: () => [radar],
      map: () => makeMap(30, 30),
    } as unknown as Game;

    const projections = new ServerVisibilityProjector().build(game);
    const ownerView = projections.find(
      (view) => view.clientID === ("radar-owner" as ClientID),
    )!;
    const opponentView = projections.find(
      (view) => view.clientID === ("radar-opponent" as ClientID),
    )!;

    // Radar uses the same ordinary unit sight radius (4) as every other unit.
    expect(ownerView.visibleTiles).toContain(7 * 30 + 4);
    expect(ownerView.visibleTiles).not.toContain(7 * 30 + 5);
    expect(opponentView.visibleTiles).not.toContain(210);
    expect(opponentView.visibleTiles).not.toContain(7 * 30 + 4);
  });

  it("does not extend fog-of-war visibility while under construction either", () => {
    const owner = makePlayer("building-radar-owner", 1, new Set());
    const radar = makeUnit(91, owner, 210, UnitType.Radar, true);
    const game = {
      ticks: () => 1,
      inSpawnPhase: () => false,
      players: () => [owner],
      units: () => [radar],
      map: () => makeMap(30, 30),
    } as unknown as Game;

    const projection = new ServerVisibilityProjector().build(game)[0];
    expect(projection.visibleTiles).toContain(7 * 30 + 4);
    expect(projection.visibleTiles).not.toContain(7 * 30 + 5);
  });

  it("reveals enemies in vision, then preserves only their last known position after they leave", () => {
    const ownedTiles = new Set([10]);
    const viewer = makePlayer("viewer", 1, ownedTiles);
    const enemy = makePlayer("enemy", 2, new Set());
    const ownUnit = makeUnit(11, viewer, 5);
    let enemyInTerritory = makeUnit(22, enemy, 10);
    const enemyHidden = makeUnit(33, enemy, 99);
    let tick = 1;
    let units: Unit[] = [ownUnit, enemyInTerritory, enemyHidden];
    const map = makeMap();
    map.tileStates[10] = 0x1001;
    map.tileStates[99] = 0x2002;
    map.terrainBytes[10] = 3;
    map.terrainBytes[99] = 7;

    const game = {
      ticks: () => tick,
      inSpawnPhase: () => false,
      players: () => [viewer, enemy],
      units: () => units,
      map: () => map,
    } as unknown as Game;
    const projector = new ServerVisibilityProjector();

    const playerProjection = () =>
      projector
        .build(game)
        .find((projection) => projection.clientID === ("viewer" as ClientID))!;
    const playerView = () => playerProjection().view;

    const firstProjection = playerProjection();
    const first = firstProjection.view;
    expect(first.units.map((unit) => unit.unitId)).toEqual([11, 22]);
    expect(firstProjection.unitUpdates.map((unit) => unit.id)).toEqual([
      11, 22,
    ]);
    expect(first.units.find((unit) => unit.unitId === 22)).toMatchObject({
      tile: 10,
      lastSeenTick: 1,
      isCurrent: true,
    });
    expect(firstProjection.fogSnapshot).toBe(true);
    expect(firstProjection.visibleTiles).toContain(10);
    expect(firstProjection.visibleTiles).toContain(11);
    expect(firstProjection.exploredTiles).toContain(10);
    expect(firstProjection.tileStateUpdates).toContainEqual({
      tile: 10,
      state: 0x1001,
      terrainByte: 3,
    });
    expect(firstProjection.tileStateUpdates.map((x) => x.tile)).not.toContain(
      99,
    );
    expect(JSON.stringify(first)).not.toContain('"tile":99');

    // The enemy moves beyond the viewer's owned territory. Its new position
    // must not be copied into the private projection or remembered map state.
    enemyInTerritory = makeUnit(22, enemy, 20);
    units = [ownUnit, enemyInTerritory, enemyHidden];
    map.tileStates[99] = 0x3003;
    tick = 2;
    const secondProjection = playerProjection();
    const second = secondProjection.view;
    expect(second.units.find((unit) => unit.unitId === 22)).toMatchObject({
      tile: 10,
      lastSeenTick: 1,
      isCurrent: false,
    });
    expect(JSON.stringify(second)).not.toContain('"tile":20');
    expect(secondProjection.fogSnapshot).toBe(false);
    expect(secondProjection.visibleTiles).toEqual([]);
    expect(secondProjection.hiddenTiles).toEqual([]);
    expect(secondProjection.exploredTiles).toEqual([]);
    expect(secondProjection.tileStateUpdates).toEqual([]);
    expect(secondProjection.tileStateUpdates.map((x) => x.tile)).not.toContain(
      99,
    );
    const staleUpdate = secondProjection.unitUpdates.find(
      (unit) => unit.id === 22,
    );
    expect(staleUpdate).toMatchObject({
      pos: 10,
      lastPos: 10,
      targetTile: undefined,
      targetUnitId: undefined,
    });
    expect(staleUpdate?.nukeState?.trajectory).toBeUndefined();

    // Re-entering owned territory refreshes the known position and timestamp.
    enemyInTerritory = makeUnit(22, enemy, 10);
    units = [ownUnit, enemyInTerritory, enemyHidden];
    tick = 3;
    expect(playerView().units.find((unit) => unit.unitId === 22)).toMatchObject(
      {
        tile: 10,
        lastSeenTick: 3,
        isCurrent: true,
      },
    );

    // A destroyed contact disappears instead of leaving a stale ghost.
    units = [ownUnit, enemyHidden];
    tick = 4;
    const afterDestruction = playerProjection();
    expect(afterDestruction.view.units.map((unit) => unit.unitId)).toEqual([
      11,
    ]);
    expect(afterDestruction.removedUnitIds).toEqual([22]);
  });

  it("shares neither unit nor explored-tile memory between players", () => {
    const firstPlayer = makePlayer("first", 1, new Set([10]));
    const secondPlayer = makePlayer("second", 2, new Set());
    const owner = makePlayer("owner", 3, new Set());
    const unit = makeUnit(77, owner, 10);
    const map = makeMap();
    const game = {
      ticks: () => 1,
      inSpawnPhase: () => false,
      players: () => [firstPlayer, secondPlayer, owner],
      units: () => [unit],
      map: () => map,
    } as unknown as Game;

    const views = new ServerVisibilityProjector().build(game);
    const firstView = views.find((v) => v.clientID === ("first" as ClientID))!;
    const secondView = views.find(
      (v) => v.clientID === ("second" as ClientID),
    )!;

    expect(firstView.view.units.map((u) => u.unitId)).toEqual([77]);
    expect(firstView.unitUpdates.map((u) => u.id)).toEqual([77]);
    expect(firstView.exploredTiles.length).toBeGreaterThan(0);
    expect(secondView.view.units).toEqual([]);
    expect(secondView.exploredTiles).toEqual([]);
    expect(secondView.visibleTiles).toEqual([]);
    expect(secondView.tileStateUpdates).toEqual([]);
  });

  it("only sends tile changes after a friendly unit reveals a new region", () => {
    const viewer = makePlayer("scout", 1, new Set([10]));
    const enemy = makePlayer("other", 2, new Set());
    let scout = makeUnit(1, viewer, 5);
    const enemyUnit = makeUnit(2, enemy, 399);
    const map = makeMap();
    map.tileStates[399] = 0x2002;
    map.terrainBytes[399] = 9;
    let tick = 1;
    let units: Unit[] = [scout, enemyUnit];
    const game = {
      ticks: () => tick,
      inSpawnPhase: () => false,
      players: () => [viewer, enemy],
      units: () => units,
      map: () => map,
    } as unknown as Game;
    const projector = new ServerVisibilityProjector();

    const first = projector.build(game)[0];
    expect(first.tileStateUpdates.map((state) => state.tile)).not.toContain(
      399,
    );
    expect(first.visibleTiles).not.toContain(399);

    // A hidden ownership change is not sent until a friendly scout sees it.
    map.tileStates[399] = 0x3003;
    tick++;
    const second = projector.build(game)[0];
    expect(second.tileStateUpdates.map((state) => state.tile)).not.toContain(
      399,
    );

    scout = makeUnit(1, viewer, 399);
    units = [scout, enemyUnit];
    tick++;
    const third = projector.build(game)[0];
    expect(third.visibleTiles).toContain(399);
    expect(third.exploredTiles).toContain(399);
    expect(third.tileStateUpdates).toContainEqual({
      tile: 399,
      state: 0x3003,
      terrainByte: 9,
    });
  });

  it("can request a full fog snapshot for one reconnecting player without resetting other viewers", () => {
    const firstPlayer = makePlayer("rejoin-a", 1, new Set([10]));
    const secondPlayer = makePlayer("rejoin-b", 2, new Set([30]));
    const map = makeMap();
    const game = {
      ticks: () => 1,
      inSpawnPhase: () => false,
      players: () => [firstPlayer, secondPlayer],
      units: () => [],
      map: () => map,
    } as unknown as Game;
    const projector = new ServerVisibilityProjector();

    const initial = projector.build(game);
    expect(initial.every((view) => view.fogSnapshot)).toBe(true);

    const reconnect = projector.build(game, {
      onlyClientID: "rejoin-a" as ClientID,
      fullSnapshotClientID: "rejoin-a" as ClientID,
    });
    expect(reconnect.map((view) => view.clientID)).toEqual(["rejoin-a"]);
    expect(reconnect[0].fogSnapshot).toBe(true);

    // Rebuilding the normal tick views does not lose the non-reconnecting
    // player's pending visibility state or force another full snapshot.
    const nextTickViews = projector.build(game);
    expect(
      nextTickViews.find((view) => view.clientID === ("rejoin-b" as ClientID))
        ?.fogSnapshot,
    ).toBe(false);
  });
});
