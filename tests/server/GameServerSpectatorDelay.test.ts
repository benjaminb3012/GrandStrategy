import { createGameWireContext } from "@openfront/shared/ZbinWire";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cid,
  makeClient,
  makeGame,
  mockWsOf,
  startGame,
} from "../util/GameServerHarness";

function turnNumbers(
  client: ReturnType<typeof makeClient>,
  ctx: ReturnType<typeof createGameWireContext>,
) {
  return mockWsOf(client)
    .sent(ctx)
    .flatMap((message) =>
      message.type === "turn" ? [message.turn.turnNumber] : [],
    );
}

describe("GameServer delayed spectator stream", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("keeps live players current and releases turns to spectators two ticks later", async () => {
    const game = makeGame();
    const player = makeClient({ clientID: cid("live1") });
    const spectator = makeClient({
      clientID: cid("watch1"),
      spectator: true,
    });
    expect(game.joinClient(player)).toBe("joined");
    expect(game.joinClient(spectator)).toBe("joined");
    startGame(game);

    const ctx = createGameWireContext([{ clientID: player.clientID }]);

    await vi.advanceTimersByTimeAsync(100);
    expect(turnNumbers(player, ctx)).toEqual([0]);
    expect(turnNumbers(spectator, ctx)).toEqual([]);

    await vi.advanceTimersByTimeAsync(100);
    expect(turnNumbers(player, ctx)).toEqual([0, 1]);
    expect(turnNumbers(spectator, ctx)).toEqual([]);

    await vi.advanceTimersByTimeAsync(100);
    expect(turnNumbers(player, ctx)).toEqual([0, 1, 2]);
    expect(turnNumbers(spectator, ctx)).toEqual([0]);
  });

  it("sends a late spectator only the already released turn history", async () => {
    const game = makeGame();
    const player = makeClient({ clientID: cid("live2") });
    expect(game.joinClient(player)).toBe("joined");
    startGame(game);

    const ctx = createGameWireContext([{ clientID: player.clientID }]);
    await vi.advanceTimersByTimeAsync(300);
    expect(turnNumbers(player, ctx)).toEqual([0, 1, 2]);

    const spectator = makeClient({
      clientID: cid("watch2"),
      spectator: true,
    });
    expect(game.joinClient(spectator)).toBe("joined");

    const start = mockWsOf(spectator)
      .sent(ctx)
      .find((message) => message.type === "start");

    expect(start?.type).toBe("start");
    expect(
      start?.type === "start" ? start.turns.map((turn) => turn.turnNumber) : [],
    ).toEqual([0]);

    await vi.advanceTimersByTimeAsync(100);
    expect(turnNumbers(spectator, ctx)).toEqual([1]);
  });
});
