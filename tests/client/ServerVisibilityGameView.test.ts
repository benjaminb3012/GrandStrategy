import { UnitType } from "@openfront/engine-api/game/GameTypes";
import {
  GameUpdateType,
  type UnitUpdate,
} from "@openfront/engine-api/game/GameUpdates";
import type { ServerPlayerViewMessage } from "@openfront/shared/WireSchemas";
import { describe, expect, it, vi } from "vitest";
import { GameView } from "../../src/client/view/GameView";
import type { UnitView } from "../../src/client/view/UnitView";

function makeUnit(id: number, ownerID: number, tile: number): UnitView {
  const state = {
    id,
    unitType: UnitType.TransportShip,
    ownerID,
    lastOwnerID: null,
    pos: tile,
    lastPos: tile,
    isActive: true,
    reachedTarget: false,
    retreating: false,
    targetable: true,
    waitTicks: 0,
    markedForDeletion: false,
    health: null,
    underConstruction: false,
    targetUnitId: null,
    targetTile: null,
    troops: 50,
    missileTimerQueue: [],
    level: 1,
    veterancy: 0,
    hasTrainStation: false,
    trainType: null,
    loaded: null,
    constructionStartTick: null,
    samUpgradeStartTick: null,
    samUpgradeStartRange: null,
    samUpgradeTargetLevel: null,
    samUpgradeDuration: null,
  };
  const lastPos = [tile];
  const snapshot = (): UnitUpdate => ({
    type: GameUpdateType.Unit,
    unitType: UnitType.TransportShip,
    id,
    troops: state.troops,
    ownerID,
    pos: state.pos,
    lastPos: state.lastPos,
    isActive: state.isActive,
    reachedTarget: false,
    targetable: true,
    markedForDeletion: false,
    missileTimerQueue: [],
    level: 1,
    hasTrainStation: false,
  });
  return {
    state,
    lastPos,
    id: () => id,
    tile: () => state.pos,
    lastTile: () => lastPos[0] ?? state.pos,
    type: () => UnitType.TransportShip,
    isActive: () => state.isActive,
    update: (update: UnitUpdate) => {
      state.pos = update.pos;
      state.lastPos = update.lastPos;
      lastPos.splice(0, lastPos.length, update.pos);
    },
    snapshotUpdate: snapshot,
  } as unknown as UnitView;
}

function makeGameView(units: UnitView[], known: Map<number, UnitUpdate>) {
  const unitMap = new Map(units.map((unit) => [unit.id(), unit]));
  const unitStates = new Map(units.map((unit) => [unit.id(), unit.state]));
  const gameView = Object.create(GameView.prototype) as GameView;
  const unitGrid = {
    addUnit: vi.fn(),
    removeUnit: vi.fn(),
  };
  const motion = { unitRemoved: vi.fn() };
  Object.assign(gameView, {
    lastUpdate: { tick: 10 },
    _units: unitMap,
    _unitStates: unitStates,
    lastVisibleUnitUpdates: known,
    lastVisibleUnitTicks: new Map(),
    _myPlayer: null,
    unitGrid,
    motion,
    toDelete: new Set([5]),
    _unitsByOwnerStale: false,
    _structuresDirty: false,
    _frame: { structuresDirty: false },
  });
  return { gameView, unitMap, unitStates, unitGrid, motion };
}

describe("GameView private server visibility filter", () => {
  it("keeps owned/current contacts, freezes stale contacts, and removes hidden or destroyed units", () => {
    const own = makeUnit(1, 1, 11);
    const staleEnemy = makeUnit(2, 2, 99);
    const hiddenEnemy = makeUnit(3, 3, 33);
    const currentEnemy = makeUnit(4, 4, 44);
    const destroyedEnemy = makeUnit(5, 5, 55);
    const known = new Map<number, UnitUpdate>([
      [
        2,
        {
          ...staleEnemy.snapshotUpdate(),
          pos: 20,
          lastPos: 20,
        },
      ],
      [5, destroyedEnemy.snapshotUpdate()],
    ]);
    const { gameView, unitMap, unitStates, unitGrid, motion } = makeGameView(
      [own, staleEnemy, hiddenEnemy, currentEnemy, destroyedEnemy],
      known,
    );

    const projection: ServerPlayerViewMessage = {
      type: "player_view",
      tick: 10,
      units: [
        {
          unitId: 1,
          ownerSmallId: 1,
          unitType: UnitType.TransportShip,
          tile: 11,
          lastSeenTick: 10,
          isCurrent: true,
        },
        {
          unitId: 2,
          ownerSmallId: 2,
          unitType: UnitType.TransportShip,
          tile: 20,
          lastSeenTick: 8,
          isCurrent: false,
        },
        {
          unitId: 4,
          ownerSmallId: 4,
          unitType: UnitType.TransportShip,
          tile: 44,
          lastSeenTick: 10,
          isCurrent: true,
        },
      ],
      removedUnitIds: [5],
      visibleTiles: [],
      hiddenTiles: [],
      exploredTiles: [],
      tileStateUpdates: [],
      fogSnapshot: false,
      unitUpdates: [
        own.snapshotUpdate(),
        {
          ...staleEnemy.snapshotUpdate(),
          pos: 20,
          lastPos: 20,
        },
        currentEnemy.snapshotUpdate(),
      ],
    };

    expect(gameView.applyServerPlayerView(projection)).toBe(true);
    expect([...unitMap.keys()]).toEqual([1, 2, 4]);
    expect([...unitStates.keys()]).toEqual([1, 2, 4]);
    expect(staleEnemy.tile()).toBe(20);
    expect(staleEnemy.state.pos).toBe(20);
    expect(hiddenEnemy.tile()).toBe(33);
    expect(destroyedEnemy.tile()).toBe(55);
    expect(unitGrid.removeUnit).toHaveBeenCalledWith(staleEnemy);
    expect(unitGrid.addUnit).toHaveBeenCalledWith(staleEnemy);
    expect(motion.unitRemoved).toHaveBeenCalledWith(2);
    expect(motion.unitRemoved).toHaveBeenCalledWith(3);
    expect(motion.unitRemoved).toHaveBeenCalledWith(5);
    expect(known.has(5)).toBe(false);
  });

  it("reapplies an older current-contact view to freeze a newer hidden local position", () => {
    const enemy = makeUnit(2, 2, 99);
    const { gameView } = makeGameView([enemy], new Map());

    const projection: ServerPlayerViewMessage = {
      type: "player_view",
      tick: 9,
      units: [
        {
          unitId: 2,
          ownerSmallId: 2,
          unitType: UnitType.TransportShip,
          tile: 20,
          lastSeenTick: 9,
          isCurrent: true,
        },
      ],
      removedUnitIds: [],
      visibleTiles: [],
      hiddenTiles: [],
      exploredTiles: [],
      tileStateUpdates: [],
      fogSnapshot: false,
      unitUpdates: [
        {
          ...enemy.snapshotUpdate(),
          pos: 20,
          lastPos: 20,
        },
      ],
    };

    expect(gameView.applyServerPlayerView(projection)).toBe(true);
    expect(enemy.tile()).toBe(20);

    // The local worker advances the unit while the server projection is still
    // the latest one. Reapplying that projection must restore the last seen
    // location instead of exposing this newer hidden movement.
    enemy.state.pos = 30;
    enemy.state.lastPos = 30;
    enemy.lastPos.splice(0, enemy.lastPos.length, 30);
    expect(gameView.applyServerPlayerView(projection)).toBe(true);
    expect(enemy.tile()).toBe(20);
  });

  it("does not apply a projection from another simulation tick", () => {
    const own = makeUnit(1, 1, 11);
    const { gameView, unitMap } = makeGameView([own], new Map());

    expect(
      gameView.applyServerPlayerView({
        type: "player_view",
        tick: 11,
        units: [],
        removedUnitIds: [1],
        visibleTiles: [],
        hiddenTiles: [],
        exploredTiles: [],
        tileStateUpdates: [],
        fogSnapshot: false,
        unitUpdates: [],
      }),
    ).toBe(false);
    expect(unitMap.has(1)).toBe(true);
  });
});
