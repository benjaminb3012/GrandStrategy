import type { ErrorUpdate, GameUpdateViewData } from "@openfront/engine-api/game/GameUpdates";
import type { MapFiles } from "@openfront/engine-api/game/MapFiles";
import type { ClientID, GameStartInfo, Turn } from "@openfront/engine-api/Schemas";
import { createGameRunner, type GameRunner } from "@openfront/engine/GameRunner";
import type { Game } from "@openfront/engine/game/Game";

/**
 * Server-side host for the existing deterministic simulation.
 *
 * The engine callback is intentionally not forwarded: raw GameUpdates are
 * currently designed for the omniscient client simulation and must never be
 * broadcast to players. Player-specific views will be produced by ViewBuilder.
 */
export class ServerGameRunner {
  private constructor(private readonly runner: GameRunner) {}

  static async create(
    gameStart: GameStartInfo,
    map: MapFiles,
    gitCommit?: string,
  ): Promise<ServerGameRunner> {
    // A server runner has no client identity. Turns are stamped with the
    // authenticated connection identity before they reach the engine.
    const runner = await createGameRunner(
      gameStart,
      undefined,
      map,
      (_update: GameUpdateViewData | ErrorUpdate) => {
        // Deliberately discard omniscient engine updates at this boundary.
      },
    );
    return new ServerGameRunner(runner);
  }

  /** Queue a fully validated turn. Validation and identity binding belong to the host. */
  addTurn(turn: Turn): void {
    this.runner.addTurn(turn);
  }

  pendingTurns(): number {
    return this.runner.pendingTurns();
  }

  /** Execute exactly one deterministic simulation tick. */
  executeNextTick(): boolean {
    if (this.pendingTurns() === 0) return false;
    return this.runner.executeNextTick();
  }

  /** The authoritative state is only exposed inside the trusted server package. */
  get state(): Game {
    return this.runner.game;
  }

  /** Snapshot is only valid between ticks; GameRunner enforces this invariant. */
  snapshot(): Uint8Array {
    return this.runner.snapshot();
  }
}
