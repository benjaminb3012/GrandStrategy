import type { Turn } from "@openfront/engine-api/Schemas";
import type { AuthoritativeGame } from "@openfront/engine-server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cid,
  makeClient,
  makeGame,
  startGame,
} from "../util/GameServerHarness";

function simulationDouble() {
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
