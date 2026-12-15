import type { ServerPlayerViewMessage } from "@openfront/shared/WireSchemas";
import { describe, expect, it } from "vitest";
import {
  FogOfWarState,
  FogVisibility,
} from "../../src/client/view/FogOfWarState";

function playerView(
  tick: number,
  overrides: Partial<ServerPlayerViewMessage> = {},
): ServerPlayerViewMessage {
  return {
    type: "player_view",
    tick,
    units: [],
    unitUpdates: [],
    removedUnitIds: [],
    visibleTiles: [],
    hiddenTiles: [],
    exploredTiles: [],
    tileStateUpdates: [],
    fogSnapshot: false,
    ...overrides,
  };
}

describe("FogOfWarState", () => {
  it("starts unexplored and applies an initial complete snapshot", () => {
    const fog = new FogOfWarState(4, 3);

    expect(
      fog.visibility.every((state) => state === FogVisibility.Unexplored),
    ).toBe(true);
    expect(fog.tileState.every((state) => state === 0)).toBe(true);

    const changes = fog.apply(
      playerView(1, {
        fogSnapshot: true,
        visibleTiles: [4, 5],
        exploredTiles: [1, 2, 4, 5],
        tileStateUpdates: [
          { tile: 1, state: 0x1001, terrainByte: 6 },
          { tile: 2, state: 0x1002, terrainByte: 7 },
          { tile: 4, state: 0x2001, terrainByte: 8 },
          { tile: 5, state: 0x2002, terrainByte: 9 },
        ],
      }),
    );

    expect(fog.visibility[0]).toBe(FogVisibility.Unexplored);
    expect(fog.visibility[1]).toBe(FogVisibility.Explored);
    expect(fog.visibility[4]).toBe(FogVisibility.Visible);
    expect(fog.visibility[5]).toBe(FogVisibility.Visible);
    expect(fog.tileState[4]).toBe(0x2001);
    expect(fog.terrainByte(4)).toBe(8);
    expect(changes.changedTiles).toHaveLength(12);
    expect(changes.terrainChangedTiles).toEqual([1, 2, 4, 5]);
  });

  it("downgrades only cells that leave vision and preserves explored memory", () => {
    const fog = new FogOfWarState(4, 3);

    fog.apply(
      playerView(1, {
        fogSnapshot: true,
        visibleTiles: [4, 5],
        exploredTiles: [1, 2, 4, 5],
        tileStateUpdates: [
          { tile: 4, state: 44, terrainByte: 4 },
          { tile: 5, state: 55, terrainByte: 5 },
        ],
      }),
    );

    const changes = fog.apply(
      playerView(2, {
        visibleTiles: [6],
        hiddenTiles: [4],
        exploredTiles: [6],
        tileStateUpdates: [{ tile: 6, state: 66, terrainByte: 6 }],
      }),
    );

    expect(fog.visibility[4]).toBe(FogVisibility.Explored);
    expect(fog.visibility[5]).toBe(FogVisibility.Visible);
    expect(fog.visibility[6]).toBe(FogVisibility.Visible);
    expect(fog.visibility[1]).toBe(FogVisibility.Explored);
    expect(fog.tileState[4]).toBe(44);
    expect(fog.tileState[5]).toBe(55);
    expect(fog.tileState[6]).toBe(66);
    expect(changes.changedTiles).toEqual([6]);
    expect(changes.terrainChangedTiles).toEqual([6]);
  });

  it("replaces old memory on reconnect snapshots", () => {
    const fog = new FogOfWarState(4, 3);

    fog.apply(
      playerView(10, {
        fogSnapshot: true,
        visibleTiles: [1, 2],
        exploredTiles: [1, 2, 3],
        tileStateUpdates: [
          { tile: 1, state: 11, terrainByte: 3 },
          { tile: 2, state: 22, terrainByte: 4 },
          { tile: 3, state: 33, terrainByte: 5 },
        ],
      }),
    );

    fog.apply(
      playerView(11, {
        fogSnapshot: true,
        visibleTiles: [6],
        exploredTiles: [0, 6],
        tileStateUpdates: [
          { tile: 0, state: 100, terrainByte: 7 },
          { tile: 6, state: 600, terrainByte: 8 },
        ],
      }),
    );

    expect(fog.visibility[0]).toBe(FogVisibility.Explored);
    expect(fog.visibility[1]).toBe(FogVisibility.Unexplored);
    expect(fog.visibility[2]).toBe(FogVisibility.Unexplored);
    expect(fog.visibility[3]).toBe(FogVisibility.Unexplored);
    expect(fog.visibility[6]).toBe(FogVisibility.Visible);
    expect(fog.tileState[1]).toBe(0);
    expect(fog.tileState[6]).toBe(600);
    expect(fog.terrainByte(1)).toBe(0);
    expect(fog.terrainByte(6)).toBe(8);
  });

  it("builds local visibility and preserves explored memory in solo games", () => {
    const fog = new FogOfWarState(4, 3);

    const first = fog.applyLocalObservation(
      [4, 5],
      [
        { tile: 4, state: 44, terrainByte: 4 },
        { tile: 5, state: 55, terrainByte: 5 },
      ],
    );
    expect(fog.visibility[4]).toBe(FogVisibility.Visible);
    expect(fog.visibility[5]).toBe(FogVisibility.Visible);
    expect(first.changedTiles).toEqual([4, 5]);

    fog.applyLocalObservation([6], [
      { tile: 6, state: 66, terrainByte: 6 },
    ]);
    expect(fog.visibility[4]).toBe(FogVisibility.Explored);
    expect(fog.visibility[5]).toBe(FogVisibility.Explored);
    expect(fog.visibility[6]).toBe(FogVisibility.Visible);
    expect(fog.tileState[4]).toBe(44);
    expect(fog.terrainByte(4)).toBe(4);
  });

  it("rejects out-of-range tile references instead of writing outside the map", () => {
    const fog = new FogOfWarState(2, 2);

    expect(() =>
      fog.apply(
        playerView(1, {
          visibleTiles: [4],
        }),
      ),
    ).toThrow("fog-of-war tile out of bounds: 4");
  });
});
