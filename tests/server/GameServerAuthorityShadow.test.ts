import { UnitType } from "@openfront/engine-api/game/GameTypes";
import type {
  GameUpdateViewData,
  UnitUpdate,
} from "@openfront/engine-api/game/GameUpdates";
import { GameUpdateType } from "@openfront/engine-api/game/GameUpdates";
import type { Turn } from "@openfront/engine-api/Schemas";
import type { AuthoritativeGame } from "@openfront/engine-server";
import { createGameWireContext } from "@openfront/shared/ZbinWire";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cid,
  makeClient,
  makeGame,
  makeMockWs,
  mockLogger,
  mockWsOf,
  startGame,
} from "../util/GameServerHarness";

function simulationDouble(
  buildPlayerViews: () => Array<{
    clientID: ReturnType<typeof cid>;
    view: {
      tick: number;
      units: Array<{
        unitId: number;
        ownerSmallId: number;
        unitType: string;
        tile: number;
        lastSeenTick: number;
        isCurrent: boolean;
      }>;
    };
    unitUpdates: UnitUpdate[];
    removedUnitIds: number[];
    visibleTiles?: number[];
    hiddenTiles?: number[];
    exploredTiles?: number[];
    tileStateUpdates?: Array<{
      tile: number;
      state: number;
      terrainByte: number;
    }>;
    fogSnapshot?: boolean;
  }> = () => [],
  takeUpdates: () => GameUpdateViewData[] = () => [],
) {
  let pending = 0;
  return {
    submitCommittedTurn: vi.fn((_turn: Turn) => {
      pending++;
    }),
    pendingTurns: vi.fn(() => pending),
    executeNextTick: vi.fn(async () => {
      pending--;
      return true;
    }),
    buildPlayerViews: vi.fn(() =>
      buildPlayerViews().map((projection) => ({
        ...projection,
        visibleTiles: projection.visibleTiles ?? [],
        hiddenTiles: projection.hiddenTiles ?? [],
        exploredTiles: projection.exploredTiles ?? [],
        tileStateUpdates: projection.tileStateUpdates ?? [],
        fogSnapshot: projection.fogSnapshot ?? true,
      })),
    ),
    takeUpdates: vi.fn(takeUpdates),
    forgetClient: vi.fn(),
    recoveryState: vi.fn(() => "ready" as const),
  } as unknown as AuthoritativeGame;
}

describe("GameServer server-simulation shadow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("keeps authenticated committed turns ordered while the server engine initializes", async () => {
    let resolveSimulation!: (simulation: AuthoritativeGame) => void;
    const ready = new Promise<AuthoritativeGame>((resolve) => {
      resolveSimulation = resolve;
    });
    const createAuthoritativeGame = vi.fn(() => ready);
    const simulation = simulationDouble();
    const game = makeGame({
      deps: {
        serverSimulationMode: () => "shadow",
        createAuthoritativeGame,
      },
    });
    const player = makeClient({ clientID: cid("shadowp") });

    expect(game.joinClient(player)).toBe("joined");
    startGame(game);
    expect(createAuthoritativeGame).toHaveBeenCalledOnce();

    const actor = {
      clientID: player.clientID,
      isLobbyCreator: false,
      isAdmin: false,
      isAdminBot: false,
    };
    expect(game.handleIntent({ type: "spawn", tile: 42 }, actor).status).toBe(
      200,
    );

    // Commit two turns before the async map/engine initialization completes.
    await vi.advanceTimersByTimeAsync(200);
    expect(simulation.submitCommittedTurn).not.toHaveBeenCalled();

    resolveSimulation(simulation);
    await vi.advanceTimersByTimeAsync(0);

    expect(simulation.submitCommittedTurn).toHaveBeenCalledTimes(2);
    expect(simulation.submitCommittedTurn).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        turnNumber: 0,
        intents: expect.arrayContaining([
          expect.objectContaining({
            type: "spawn",
            clientID: player.clientID,
            tile: 42,
          }),
        ]),
      }),
    );
    expect(simulation.submitCommittedTurn).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ turnNumber: 1, intents: [] }),
    );
    expect(simulation.executeNextTick).toHaveBeenCalledTimes(2);
    expect(simulation.takeUpdates).toHaveBeenCalledTimes(2);
  });

  it("sends each shadow visibility view only to its matching active player", async () => {
    const playerA = makeClient({ clientID: cid("viewa") });
    const playerB = makeClient({ clientID: cid("viewb") });
    const spectator = makeClient({
      clientID: cid("viewc"),
      spectator: true,
    });
    const views = [
      {
        clientID: playerA.clientID,
        view: {
          tick: 1,
          units: [
            {
              unitId: 101,
              ownerSmallId: 1,
              unitType: "TransportShip",
              tile: 11,
              lastSeenTick: 1,
              isCurrent: true,
            },
          ],
        },
        unitUpdates: [
          {
            type: GameUpdateType.Unit as GameUpdateType.Unit,
            unitType: UnitType.TransportShip,
            troops: 50,
            id: 101,
            ownerID: 1,
            pos: 11,
            lastPos: 10,
            isActive: true,
            reachedTarget: false,
            targetable: true,
            markedForDeletion: false as const,
            missileTimerQueue: [],
            level: 1,
            hasTrainStation: false,
          },
        ],
        removedUnitIds: [],
      },
      {
        clientID: playerB.clientID,
        view: {
          tick: 1,
          units: [
            {
              unitId: 202,
              ownerSmallId: 2,
              unitType: "Warship",
              tile: 22,
              lastSeenTick: 1,
              isCurrent: true,
            },
          ],
        },
        unitUpdates: [
          {
            type: GameUpdateType.Unit as GameUpdateType.Unit,
            unitType: UnitType.Warship,
            troops: 60,
            id: 202,
            ownerID: 2,
            pos: 22,
            lastPos: 21,
            isActive: true,
            reachedTarget: false,
            targetable: true,
            markedForDeletion: false as const,
            missileTimerQueue: [],
            level: 2,
            hasTrainStation: false,
          },
        ],
        removedUnitIds: [],
      },
    ];
    const simulation = simulationDouble(() => views);
    const game = makeGame({
      deps: {
        serverSimulationMode: () => "shadow",
        createAuthoritativeGame: async () => simulation,
      },
    });

    expect(game.joinClient(playerA)).toBe("joined");
    expect(game.joinClient(playerB)).toBe("joined");
    expect(game.joinClient(spectator)).toBe("joined");
    startGame(game);

    const ctx = createGameWireContext([
      { clientID: playerA.clientID },
      { clientID: playerB.clientID },
    ]);
    await vi.advanceTimersByTimeAsync(100);
    await vi.advanceTimersByTimeAsync(0);

    const aMessages = mockWsOf(playerA).sent(ctx);
    const bMessages = mockWsOf(playerB).sent(ctx);
    const spectatorMessages = mockWsOf(spectator).sent(ctx);
    const aView = aMessages.find((message) => message.type === "player_view");
    const bView = bMessages.find((message) => message.type === "player_view");

    expect(aView).toMatchObject({
      type: "player_view",
      tick: 1,
      units: [expect.objectContaining({ unitId: 101, tile: 11 })],
      visibleTiles: [],
      hiddenTiles: [],
      exploredTiles: [],
      tileStateUpdates: [],
      fogSnapshot: true,
    });
    expect(bView).toMatchObject({
      type: "player_view",
      tick: 1,
      units: [expect.objectContaining({ unitId: 202, tile: 22 })],
    });
    expect(
      bMessages.some(
        (message) =>
          message.type === "player_view" &&
          message.units.some((unit) => unit.unitId === 101),
      ),
    ).toBe(false);
    expect(
      aMessages.some(
        (message) =>
          message.type === "player_view" &&
          message.units.some((unit) => unit.unitId === 202),
      ),
    ).toBe(false);
    expect(
      spectatorMessages.some((message) => message.type === "player_view"),
    ).toBe(false);
    expect(simulation.buildPlayerViews).toHaveBeenCalled();
  });

  it("sends a fresh private server view when a player reconnects", async () => {
    const player = makeClient({ clientID: cid("reconvw") });
    const simulation = simulationDouble(() => [
      {
        clientID: player.clientID,
        view: { tick: 7, units: [] },
        unitUpdates: [],
        removedUnitIds: [],
      },
    ]);
    const game = makeGame({
      deps: {
        serverSimulationMode: () => "shadow",
        createAuthoritativeGame: async () => simulation,
      },
    });

    expect(game.joinClient(player)).toBe("joined");
    startGame(game);
    await vi.advanceTimersByTimeAsync(0);

    const reconnectedWs = makeMockWs();
    expect(
      game.rejoinClient(reconnectedWs as any, player.persistentID, 0),
    ).toBe(true);
    await vi.advanceTimersByTimeAsync(0);

    const ctx = createGameWireContext([{ clientID: player.clientID }]);
    const messages = reconnectedWs.sent(ctx);
    expect(messages).toContainEqual(
      expect.objectContaining({
        type: "player_view",
        tick: 7,
        units: [],
        visibleTiles: [],
        hiddenTiles: [],
        exploredTiles: [],
        tileStateUpdates: [],
        fogSnapshot: true,
      }),
    );
    expect(simulation.buildPlayerViews).toHaveBeenCalled();
  });

  it("compares client hashes with the authoritative shadow without marking clients desynced", async () => {
    const log = mockLogger();
    const player = makeClient({ clientID: cid("hashcl") });
    const authoritativeBatch = {
      tick: 0,
      updates: {
        [GameUpdateType.Hash]: [
          { type: GameUpdateType.Hash, tick: 0, hash: 12345 },
        ],
      },
      packedTileUpdates: new Uint32Array(),
    } as unknown as GameUpdateViewData;
    const simulation = simulationDouble(
      () => [],
      () => [authoritativeBatch],
    );
    const game = makeGame({
      log,
      deps: {
        serverSimulationMode: () => "shadow",
        createAuthoritativeGame: async () => simulation,
      },
    });

    expect(game.joinClient(player)).toBe("joined");
    startGame(game);

    // The client reports first; the server's shadow digest is produced on tick.
    await mockWsOf(player).emit({
      type: "hash",
      turnNumber: 0,
      hash: 54321,
    });
    await vi.advanceTimersByTimeAsync(100);
    await vi.advanceTimersByTimeAsync(0);

    expect(log.warn).toHaveBeenCalledWith(
      "client state differs from authoritative shadow",
      expect.objectContaining({
        gameID: expect.any(String),
        clientID: player.clientID,
        tick: 0,
        authoritativeHash: 12345,
        clientHash: 54321,
      }),
    );
    expect(game.numDesyncedClients()).toBe(0);

    const context = createGameWireContext([{ clientID: player.clientID }]);
    expect(
      mockWsOf(player)
        .sent(context)
        .some((message) => message.type === "desync"),
    ).toBe(false);
  });

  it("does not initialize a shadow engine unless the rollout mode is enabled", () => {
    const createAuthoritativeGame = vi.fn(async () => simulationDouble());
    const game = makeGame({
      deps: { createAuthoritativeGame },
    });
    const player = makeClient({ clientID: cid("shoff") });
    expect(game.joinClient(player)).toBe("joined");
    startGame(game);

    expect(createAuthoritativeGame).not.toHaveBeenCalled();
  });
});
