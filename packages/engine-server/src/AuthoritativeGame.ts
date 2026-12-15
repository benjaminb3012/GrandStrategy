import type { MapFiles } from "@openfront/engine-api/game/MapFiles";
import type {
  ClientID,
  GameStartInfo,
  Turn,
} from "@openfront/engine-api/Schemas";
import type { GameUpdateViewData } from "@openfront/engine-api/game/GameUpdates";
import { IntentQueue } from "./IntentQueue";
import { RecoveryManager } from "./RecoveryManager";
import { ServerGameRunner } from "./ServerGameRunner";
import type { PrivatePlayerView } from "./ServerVisibilityProjector";

/** The minimal trusted runner surface needed by the game coordinator. */
export interface ServerRunnerPort {
  addTurn(turn: Turn): void;
  pendingTurns(): number;
  executeNextTick(): boolean;
  snapshot(): Uint8Array;
  restoreFromSnapshot(snapshot: Uint8Array): Promise<void>;
  buildPlayerViews(fullSnapshotClientID?: ClientID): PrivatePlayerView[];
  forgetClient(
    clientID: import("@openfront/engine-api/Schemas").ClientID,
  ): void;
  takeUpdates(): import("@openfront/engine-api/game/GameUpdates").GameUpdateViewData[];
}

/**
 * Coordinates committed server turns, deterministic execution and recovery.
 * This is a server-only API: callers must pass turns after the websocket layer
 * has stamped each intent with its authenticated client identity.
 */
export class AuthoritativeGame {
  private readonly turns = new IntentQueue();
  private readonly recovery = new RecoveryManager();
  private retryTurn: Turn | null = null;

  constructor(private readonly runner: ServerRunnerPort) {
    // The initial state is the first recovery point.
    this.recovery.saveCheckpoint(this.runner.snapshot());
  }

  static async create(
    gameStart: GameStartInfo,
    map: MapFiles,
  ): Promise<AuthoritativeGame> {
    return new AuthoritativeGame(await ServerGameRunner.create(gameStart, map));
  }

  submitCommittedTurn(input: unknown): Turn {
    if (!this.recovery.canAcceptIntents()) {
      throw new Error("game is suspended and cannot accept turns");
    }
    return this.turns.enqueue(input);
  }

  pendingTurns(): number {
    return (
      this.turns.size +
      (this.retryTurn === null ? 0 : 1) +
      this.runner.pendingTurns()
    );
  }

  /**
   * Executes one committed turn. If simulation fails, the last valid
   * checkpoint is restored. The failed turn is retained for an explicit retry;
   * a failed restoration leaves the game permanently suspended.
   */
  async executeNextTick(): Promise<boolean> {
    if (!this.recovery.canAcceptIntents()) {
      throw new Error(`game is not ready: ${this.recovery.state()}`);
    }

    const turn = this.retryTurn ?? this.turns.dequeue();
    if (turn === undefined || turn === null) return false;
    this.retryTurn = null;

    try {
      this.runner.addTurn(turn);
      if (!this.runner.executeNextTick()) {
        throw new Error(
          "authoritative engine did not execute the committed turn",
        );
      }
      this.recovery.saveCheckpoint(this.runner.snapshot());
      return true;
    } catch (error) {
      this.recovery.suspend();
      const restored = await this.recovery.restore((snapshot) =>
        this.runner.restoreFromSnapshot(snapshot),
      );
      if (restored) this.retryTurn = turn;
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(
        restored
          ? `simulation tick failed and was restored; turn retained for retry: ${reason}`
          : `simulation tick failed and restoration failed; game remains suspended: ${reason}`,
      );
    }
  }

  /** Read the latest private fog/unit projection for each authenticated player. */
  buildPlayerViews(
    fullSnapshotClientID?: import("@openfront/engine-api/Schemas").ClientID,
  ): PrivatePlayerView[] {
    if (this.recovery.state() !== "ready") {
      throw new Error(
        "cannot build player views while simulation is not ready",
      );
    }
    return this.runner.buildPlayerViews(fullSnapshotClientID);
  }

  forgetClient(
    clientID: import("@openfront/engine-api/Schemas").ClientID,
  ): void {
    this.runner.forgetClient(clientID);
  }

  /**
   * Drain server engine diffs for a trusted projection layer. Never forward
   * these raw updates to clients: they can contain information about every
   * player and every tile.
   */
  takeUpdates(): GameUpdateViewData[] {
    if (this.recovery.state() !== "ready") {
      throw new Error("cannot read updates while simulation is not ready");
    }
    return this.runner.takeUpdates();
  }

  recoveryState(): ReturnType<RecoveryManager["state"]> {
    return this.recovery.state();
  }
}
