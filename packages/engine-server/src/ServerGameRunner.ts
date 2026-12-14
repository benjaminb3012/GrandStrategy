import type { ErrorUpdate, GameUpdateViewData } from "@openfront/engine-api/game/GameUpdates";
import type { MapFiles } from "@openfront/engine-api/game/MapFiles";
import type { ClientID, GameStartInfo, Turn } from "@openfront/engine-api/Schemas";
import { createGameRunner, type GameRunner } from "@openfront/engine/GameRunner";
import type { Game } from "@openfront/engine/game/Game";

/**
 * Server-side host for the existing deterministic simulation.
 *
 * Raw GameUpdates are intentionally discarded: they are designed for the
 * omniscient client simulation and must not be broadcast to players.
 * Player-specific projections will be produced by ViewBuilder.
 */
export class ServerGameRunner {
  private constructor(
    private readonly runner: GameRunner,
    private readonly readFailure: () => ErrorUpdate | null,
  ) {}

  static async create(
    gameStart: GameStartInfo,
    map: MapFiles,
  ): Promise<ServerGameRunner> {
    let failure: ErrorUpdate | null = null;
    const runner = await createGameRunner(
      gameStart,
      undefined,
      map,
      (update: GameUpdateViewData | ErrorUpdate) => {
        if (!("updates" in update)) failure = update;
      },
    );
    return new ServerGameRunner(runner, () => failure);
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

  /** Authoritative state; keep this reference inside trusted server code. */
  get state(): Game {
    this.assertHealthy();
    return this.runner.game;
  }

  /** Snapshot is only valid between ticks; GameRunner enforces this invariant. */
  snapshot(): Uint8Array {
    this.assertHealthy();
    return this.runner.snapshot();
  }

  private assertHealthy(): void {
    const failure = this.readFailure();
    if (failure !== null) {
      throw new Error(`authoritative simulation failed: ${failure.errMsg}`);
    }
  }
}
