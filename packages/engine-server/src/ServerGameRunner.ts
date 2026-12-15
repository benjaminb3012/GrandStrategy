import type {
  ErrorUpdate,
  GameUpdateViewData,
} from "@openfront/engine-api/game/GameUpdates";
import type { MapFiles } from "@openfront/engine-api/game/MapFiles";
import type { GameStartInfo, Turn } from "@openfront/engine-api/Schemas";
import type { Game } from "@openfront/engine/game/Game";
import {
  createGameRunner,
  createGameRunnerFromSnapshot,
  type GameRunner,
} from "@openfront/engine/GameRunner";
import {
  ServerVisibilityProjector,
  type PrivatePlayerView,
} from "./ServerVisibilityProjector";

/**
 * Server-side host for the existing deterministic simulation.
 *
 * Raw GameUpdates are intentionally discarded: they are designed for the
 * omniscient client simulation and must not be broadcast to players.
 * Player-specific projections must be produced separately by ViewBuilder.
 */
export class ServerGameRunner {
  private runner!: GameRunner;
  private failure: ErrorUpdate | null = null;
  private readonly pendingUpdates: GameUpdateViewData[] = [];
  private readonly visibilityProjector = new ServerVisibilityProjector();

  private constructor(
    private readonly gameStart: GameStartInfo,
    private readonly map: MapFiles,
  ) {}

  private readonly onUpdate = (
    update: GameUpdateViewData | ErrorUpdate,
  ): void => {
    if (!("updates" in update)) {
      this.failure = update;
      return;
    }
    this.pendingUpdates.push(update);
  };

  static async create(
    gameStart: GameStartInfo,
    map: MapFiles,
  ): Promise<ServerGameRunner> {
    const host = new ServerGameRunner(gameStart, map);
    host.runner = await createGameRunner(
      gameStart,
      undefined,
      map,
      host.onUpdate,
    );
    host.assertHealthy();
    return host;
  }

  /** Queue a fully validated turn. Identity binding belongs to the host. */
  addTurn(turn: Turn): void {
    this.assertHealthy();
    this.runner.addTurn(turn);
  }

  pendingTurns(): number {
    return this.runner.pendingTurns();
  }

  /** Execute exactly one deterministic simulation tick. */
  executeNextTick(): boolean {
    this.assertHealthy();
    if (this.pendingTurns() === 0) return false;
    const executed = this.runner.executeNextTick();
    this.assertHealthy();
    return executed;
  }

  /**
   * Drain deterministic engine updates produced since the previous read.
   * These updates are omniscient engine diffs: callers MUST project/filter
   * them per recipient before sending anything over a client connection.
   */
  takeUpdates(): GameUpdateViewData[] {
    this.assertHealthy();
    return this.pendingUpdates.splice(0, this.pendingUpdates.length);
  }

  /** Authoritative state; keep this reference inside trusted server code. */
  get state(): Game {
    this.assertHealthy();
    return this.runner.game;
  }

  /** Build one private fog/unit view per authenticated player. */
  buildPlayerViews(
    fullSnapshotClientID?: import("@openfront/engine-api/Schemas").ClientID,
  ): PrivatePlayerView[] {
    this.assertHealthy();
    return this.visibilityProjector.build(
      this.runner.game,
      fullSnapshotClientID === undefined
        ? {}
        : {
            onlyClientID: fullSnapshotClientID,
            fullSnapshotClientID,
          },
    );
  }

  forgetClient(
    clientID: import("@openfront/engine-api/Schemas").ClientID,
  ): void {
    this.visibilityProjector.forgetClient(clientID);
  }

  /** Snapshot is only valid between ticks; GameRunner enforces this invariant. */
  snapshot(): Uint8Array {
    this.assertHealthy();
    return this.runner.snapshot();
  }

  /**
   * Rebuild the engine from a previously captured valid snapshot. Call only
   * while the game host is suspended and no tick is executing.
   */
  async restoreFromSnapshot(snapshot: Uint8Array): Promise<void> {
    // Discard any partial diffs emitted by the failed tick before restoring;
    // they describe state that is no longer authoritative after rollback.
    this.pendingUpdates.length = 0;
    this.failure = null;
    this.runner = await createGameRunnerFromSnapshot(
      this.gameStart,
      snapshot.slice(),
      undefined,
      this.map,
      this.onUpdate,
    );
    this.assertHealthy();
  }

  private assertHealthy(): void {
    if (this.failure !== null) {
      throw new Error(
        `authoritative simulation failed: ${this.failure.errMsg}`,
      );
    }
  }
}
