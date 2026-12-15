import { UnitType } from "@openfront/engine-api/game/GameTypes";
import { GameUpdateType, type UnitUpdate } from "@openfront/engine-api/game/GameUpdates";
import type { ClientID } from "@openfront/engine-api/Schemas";
import { ServerVisibilityProjector } from "@openfront/engine-server";
import type { Game, Player, Unit } from "@openfront/engine/game/Game";
import { describe, expect, it } from "vitest";

function makeUnit(id: number, owner: Player, tile: number): Unit {
  return {
    id: () => id,
    owner: () => owner,
    type: () => UnitType.TransportShip,
    tile: () => tile,
    isMarkedForDeletion: () => false,
    toUpdate: () =>
      ({
        type: GameUpdateType.Unit,
        unitType: UnitType.TransportShip,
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
      }) satisfies UnitUpdate,
  } as unknown as Unit);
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

describe("server visibility projection", () => {
  it("reveals enemies on owned tiles and preserves only their last known position after they leave", () => {
    const ownedTiles = new Set([10]);
    const viewer = makePlayer("viewer", 1, ownedTiles);
    const enemy = makePlayer("enemy", 2, new Set());
    const ownUnit = makeUnit(11, viewer, 5);
    let enemyInTerritory = makeUnit(22, enemy, 10);
    const enemyHidden = makeUnit(33, enemy, 99);
    let tick = 1;
    let units: Unit[] = [ownUnit, enemyInTerritory, enemyHidden];

    const game = {
      ticks: () => tick,
      players: () => [viewer, enemy],
      units: () => units,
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
    expect(firstProjection.unitUpdates.map((unit) => unit.id)).toEqual([11, 22]);
    expect(first.units.find((unit) => unit.unitId === 22)).toMatchObject({
      tile: 10,
      lastSeenTick: 1,
      isCurrent: true,
    });
    expect(JSON.stringify(first)).not.toContain('"tile":99');

    // The enemy moves beyond the viewer's owned territory. Its new position
    // must not be copied into the private projection.
    enemyInTerritory = makeUnit(22, enemy, 20);
    units = [ownUnit, enemyInTerritory, enemyHidden];
    tick = 2;
    const secondProjection = playerProjection();
    const second = secondProjection.view;
    expect(second.units.find((unit) => unit.unitId === 22)).toMatchObject({
      tile: 10,
      lastSeenTick: 1,
      isCurrent: false,
    });
    expect(JSON.stringify(second)).not.toContain('"tile":20');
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

  it("does not share reconnaissance memory between different players", () => {
    const firstPlayer = makePlayer("first", 1, new Set([10]));
    const secondPlayer = makePlayer("second", 2, new Set());
    const owner = makePlayer("owner", 3, new Set());
    const unit = makeUnit(77, owner, 10);
    const game = {
      ticks: () => 1,
      players: () => [firstPlayer, secondPlayer, owner],
      units: () => [unit],
    } as unknown as Game;

    const views = new ServerVisibilityProjector().build(game);
    const firstView = views.find((v) => v.clientID === ("first" as ClientID))!;
    const secondView = views.find(
      (v) => v.clientID === ("second" as ClientID),
    )!;

    expect(firstView.view.units.map((u) => u.unitId)).toEqual([77]);
    expect(firstView.unitUpdates.map((u) => u.id)).toEqual([77]);
    expect(secondView.view.units).toEqual([]);
  });
});
