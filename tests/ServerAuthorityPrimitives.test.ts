import { describe, expect, it, vi } from "vitest";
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
    expect(() => queue.enqueue({ turnNumber: 2, intents: [] })).toThrow(/strictly increasing/);
  });

  it("rejects turns when the bounded queue is full", () => {
    const queue = new IntentQueue(1);
    queue.enqueue({ turnNumber: 1, intents: [] });
    expect(() => queue.enqueue({ turnNumber: 2, intents: [] })).toThrow(/capacity/);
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
    expect(await recovery.restore(() => { throw new Error("corrupt"); })).toBe(false);
    expect(recovery.state()).toBe("failed");
    expect(recovery.canAcceptIntents()).toBe(false);
  });
});
