import { describe, expect, it, vi } from "vitest";
import {
  AuthoritativeGame,
  type ServerRunnerPort,
} from "../packages/engine-server/src/AuthoritativeGame";
import { IntentQueue } from "../packages/engine-server/src/IntentQueue";
import { RecoveryManager } from "../packages/engine-server/src/RecoveryManager";
import { SpectatorView } from "../packages/engine-server/src/SpectatorView";

describe("server authority primitives", () => {
  it("validates and orders turns, rejecting duplicates and regressions", () => {
    const queue = new IntentQueue();
    expect(() => queue.enqueue({ turnNumber: 1, intents: [{}] })).toThrow();
    queue.enqueue({ turnNumber: 1, intents: [] });
    queue.enqueue({ turnNumber: 2, intents: [] });
    expect(queue.size).toBe(2);
    expect(queue.dequeue()?.turnNumber).toBe(1);
    expect(() => queue.enqueue({ turnNumber: 2, intents: [] })).toThrow(
      /strictly increasing/,
    );
  });

  it("rejects turns when the bounded queue is full", () => {
    const queue = new IntentQueue(1);
    queue.enqueue({ turnNumber: 1, intents: [] });
    expect(() => queue.enqueue({ turnNumber: 2, intents: [] })).toThrow(
      /capacity/,
    );
  });

  it("publishes spectator views only after the configured delay", () => {
    const queue = new SpectatorView<string>(2);
    queue.enqueue(1, "tick-1");
    queue.enqueue(2, "tick-2");
    queue.enqueue(3, "tick-3");
    expect(queue.release(2)).toEqual([]);
    expect(queue.release(3)).toEqual([{ tick: 1, view: "tick-1" }]);
    expect(queue.release(4)).toEqual([{ tick: 2, view: "tick-2" }]);
  });

  it("suspends and restores from a private checkpoint", async () => {
    const recovery = new RecoveryManager();
    recovery.saveCheckpoint(new Uint8Array([1, 2, 3]));
    recovery.suspend();
    expect(recovery.canAcceptIntents()).toBe(false);
    const restore = vi.fn();
    expect(await recovery.restore(restore)).toBe(true);
    expect(restore).toHaveBeenCalledWith(new Uint8Array([1, 2, 3]));
    expect(recovery.canAcceptIntents()).toBe(true);
  });

  it("stays failed when restoration fails and never re-enables intents", async () => {
    const recovery = new RecoveryManager();
    recovery.saveCheckpoint(new Uint8Array([7]));
    recovery.suspend();
    expect(
      await recovery.restore(() => {
        throw new Error("corrupt");
      }),
    ).toBe(false);
    expect(recovery.state()).toBe("failed");
    expect(recovery.canAcceptIntents()).toBe(false);
  });
});

describe("authoritative game coordinator", () => {
  function fakeRunner(failFirstTick = false, failRestore = false) {
    let ticks = 0;
    let pending = 0;
    let shouldFail = failFirstTick;
    const runner: ServerRunnerPort = {
      addTurn: () => {
        pending++;
      },
      pendingTurns: () => pending,
      executeNextTick: () => {
        if (pending === 0) return false;
        pending--;
        if (shouldFail) {
          shouldFail = false;
          ticks++;
          return false;
        }
        ticks++;
        return true;
      },
      snapshot: () => new Uint8Array([ticks]),
      restoreFromSnapshot: async (snapshot) => {
        if (failRestore) throw new Error("snapshot restore failed");
        ticks = snapshot[0] ?? 0;
        pending = 0;
      },
      buildPlayerViews: () => [],
      forgetClient: () => undefined,
      takeUpdates: () => [],
    };
    return { runner, tick: () => ticks };
  }

  it("executes committed turns and checkpoints successful ticks", async () => {
    const fake = fakeRunner();
    const game = new AuthoritativeGame(fake.runner);
    game.submitCommittedTurn({ turnNumber: 1, intents: [] });
    expect(await game.executeNextTick()).toBe(true);
    expect(fake.tick()).toBe(1);
    expect(game.recoveryState()).toBe("ready");
  });

  it("restores the last checkpoint and retains a failed turn for retry", async () => {
    const fake = fakeRunner(true);
    const game = new AuthoritativeGame(fake.runner);
    game.submitCommittedTurn({ turnNumber: 1, intents: [] });
    await expect(game.executeNextTick()).rejects.toThrow(/restored/);
    expect(fake.tick()).toBe(0);
    expect(game.pendingTurns()).toBe(1);
    expect(game.recoveryState()).toBe("ready");
    expect(await game.executeNextTick()).toBe(true);
    expect(fake.tick()).toBe(1);
    expect(game.pendingTurns()).toBe(0);
  });
  it("keeps the game suspended when authoritative restoration fails", async () => {
    const fake = fakeRunner(true, true);
    const game = new AuthoritativeGame(fake.runner);
    game.submitCommittedTurn({ turnNumber: 1, intents: [] });
    await expect(game.executeNextTick()).rejects.toThrow(/restoration failed/);
    expect(game.recoveryState()).toBe("failed");
    expect(() =>
      game.submitCommittedTurn({ turnNumber: 2, intents: [] }),
    ).toThrow(/suspended/);
  });
});
