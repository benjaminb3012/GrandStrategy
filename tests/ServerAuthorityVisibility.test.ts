import { describe, expect, it } from "vitest";
import { ViewBuilder } from "../packages/engine-server/src/ViewBuilder";
import { VisibilityState } from "../packages/engine-server/src/VisibilityState";

describe("private unit views", () => {
  it("shows own units and detected enemies, but never hidden enemy positions", () => {
    const visibility = new VisibilityState();
    visibility.markDetected({
      unitId: 20,
      ownerSmallId: 2,
      unitType: "warship",
      tile: 150,
      lastSeenTick: 8,
    });
    const view = new ViewBuilder().buildUnits(
      8,
      1,
      [
        { unitId: 10, ownerSmallId: 1, unitType: "city", tile: 10 },
        { unitId: 20, ownerSmallId: 2, unitType: "warship", tile: 999 },
        { unitId: 30, ownerSmallId: 3, unitType: "tank", tile: 700 },
      ],
      visibility,
    );

    expect(view.units).toEqual([
      {
        unitId: 10,
        ownerSmallId: 1,
        unitType: "city",
        tile: 10,
        lastSeenTick: 8,
        isCurrent: true,
      },
      {
        unitId: 20,
        ownerSmallId: 2,
        unitType: "warship",
        tile: 150,
        lastSeenTick: 8,
        isCurrent: true,
      },
    ]);
    expect(JSON.stringify(view)).not.toContain("999");
    expect(JSON.stringify(view)).not.toContain("700");
  });

  it("keeps only the last detected enemy position after contact is lost", () => {
    const visibility = new VisibilityState();
    visibility.markDetected({
      unitId: 20,
      ownerSmallId: 2,
      unitType: "warship",
      tile: 150,
      lastSeenTick: 8,
    });
    const view = new ViewBuilder().buildUnits(
      9,
      1,
      [{ unitId: 20, ownerSmallId: 2, unitType: "warship", tile: 999 }],
      visibility,
    );

    expect(view.units).toEqual([
      {
        unitId: 20,
        ownerSmallId: 2,
        unitType: "warship",
        tile: 150,
        lastSeenTick: 8,
        isCurrent: false,
      },
    ]);
    expect(JSON.stringify(view)).not.toContain("999");
  });

  it("rejects duplicate observations and backwards detection timestamps", () => {
    const visibility = new VisibilityState();
    visibility.markDetected({
      unitId: 20,
      ownerSmallId: 2,
      unitType: "warship",
      tile: 1,
      lastSeenTick: 3,
    });
    expect(() =>
      visibility.markDetected({
        unitId: 20,
        ownerSmallId: 2,
        unitType: "warship",
        tile: 2,
        lastSeenTick: 2,
      }),
    ).toThrow(/backwards/);
    expect(() =>
      new ViewBuilder().buildUnits(
        4,
        1,
        [
          { unitId: 20, ownerSmallId: 2, unitType: "warship", tile: 1 },
          { unitId: 20, ownerSmallId: 2, unitType: "warship", tile: 2 },
        ],
        visibility,
      ),
    ).toThrow(/duplicate/);
  });
});
