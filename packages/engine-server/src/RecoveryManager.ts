export type RecoveryState = "ready" | "suspended" | "restoring" | "failed";

/**
 * Checkpoint/recovery coordinator. A failed restore remains suspended;
 * callers must never switch to client-authoritative simulation as fallback.
 */
export class RecoveryManager {
  private currentState: RecoveryState = "ready";
  private checkpoint: Uint8Array | null = null;

  state(): RecoveryState {
    return this.currentState;
  }

  canAcceptIntents(): boolean {
    return this.currentState === "ready";
  }

  saveCheckpoint(snapshot: Uint8Array): void {
    if (this.currentState !== "ready") {
      throw new Error("cannot checkpoint a game that is not ready");
    }
    this.checkpoint = snapshot.slice();
  }

  suspend(): void {
    if (this.currentState === "failed") return;
    this.currentState = "suspended";
  }

  async restore(
    restoreSnapshot: (snapshot: Uint8Array) => Promise<void> | void,
  ): Promise<boolean> {
    if (this.currentState !== "suspended" || this.checkpoint === null) {
      this.currentState = "failed";
      return false;
    }
    this.currentState = "restoring";
    try {
      await restoreSnapshot(this.checkpoint.slice());
      this.currentState = "ready";
      return true;
    } catch {
      this.currentState = "failed";
      return false;
    }
  }
}
