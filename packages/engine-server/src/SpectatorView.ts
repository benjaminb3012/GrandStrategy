export interface TickView<T> {
  tick: number;
  view: T;
}

/** Holds public spectator projections until the configured tick delay elapses. */
export class SpectatorView<T> {
  private readonly pending: TickView<T>[] = [];
  private lastPublishedTick = -1;

  constructor(readonly delayTicks = 2) {
    if (!Number.isInteger(delayTicks) || delayTicks < 1) {
      throw new Error("spectator delay must be a positive integer");
    }
  }

  enqueue(tick: number, view: T): void {
    if (!Number.isInteger(tick) || tick <= this.lastPublishedTick) {
      throw new Error("spectator ticks must be increasing");
    }
    const lastQueued =
      this.pending[this.pending.length - 1]?.tick ?? this.lastPublishedTick;
    if (tick <= lastQueued)
      throw new Error("spectator ticks must be increasing");
    this.pending.push({ tick, view });
  }

  /** Publish all views at least delayTicks behind the authoritative tick. */
  release(authoritativeTick: number): TickView<T>[] {
    const safeThrough = authoritativeTick - this.delayTicks;
    const ready: TickView<T>[] = [];
    while (this.pending.length > 0 && this.pending[0].tick <= safeThrough) {
      const item = this.pending.shift()!;
      this.lastPublishedTick = item.tick;
      ready.push(item);
    }
    return ready;
  }

  get queued(): number {
    return this.pending.length;
  }
}
