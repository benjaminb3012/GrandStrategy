import type { ClientID } from "@openfront/engine-api/Schemas";

export interface KnownContact {
  unitId: number;
  ownerSmallId: number;
  unitType: string;
  tile: number;
  lastSeenTick: number;
}

export interface KnownTileState {
  tile: number;
  state: number;
  terrainByte: number;
}

/**
 * Per-viewer reconnaissance memory. It stores only the last position that
 * was actually detected and the last tile state that was actually observed.
 * Hidden movement and hidden territory changes must never update this memory.
 */
export class VisibilityState {
  private readonly detected = new Map<number, KnownContact>();
  private readonly explored = new Set<number>();
  private readonly tileStates = new Map<number, KnownTileState>();

  markDetected(contact: KnownContact): void {
    if (
      !Number.isSafeInteger(contact.unitId) ||
      !Number.isSafeInteger(contact.ownerSmallId) ||
      !Number.isSafeInteger(contact.tile) ||
      !Number.isSafeInteger(contact.lastSeenTick) ||
      contact.lastSeenTick < 0
    ) {
      throw new Error("invalid detected contact");
    }
    const previous = this.detected.get(contact.unitId);
    if (previous && contact.lastSeenTick < previous.lastSeenTick) {
      throw new Error("contact timestamps cannot move backwards");
    }
    this.detected.set(contact.unitId, { ...contact });
  }

  lastKnown(unitId: number): KnownContact | undefined {
    const contact = this.detected.get(unitId);
    return contact ? { ...contact } : undefined;
  }

  forgetDestroyed(unitId: number): void {
    this.detected.delete(unitId);
  }

  /** Remove memory for units that no longer exist in the authoritative game. */
  forgetDestroyedUnits(liveUnitIds: ReadonlySet<number>): void {
    for (const unitId of this.detected.keys()) {
      if (!liveUnitIds.has(unitId)) this.detected.delete(unitId);
    }
  }

  /** Record that a tile has entered this player's vision for the first time. */
  markExplored(tile: number): boolean {
    if (!Number.isSafeInteger(tile) || tile < 0) {
      throw new Error("invalid explored tile");
    }
    if (this.explored.has(tile)) return false;
    this.explored.add(tile);
    return true;
  }

  isExplored(tile: number): boolean {
    return this.explored.has(tile);
  }

  /**
   * Store a tile's current state only while it is visible. Returns true when
   * the client needs a new/changed copy of that observation.
   */
  rememberTileState(
    tile: number,
    state: number,
    terrainByte: number,
  ): boolean {
    if (
      !Number.isSafeInteger(tile) ||
      tile < 0 ||
      !Number.isSafeInteger(state) ||
      state < 0 ||
      state > 0xffff ||
      !Number.isSafeInteger(terrainByte) ||
      terrainByte < 0 ||
      terrainByte > 0xff
    ) {
      throw new Error("invalid visible tile state");
    }

    this.markExplored(tile);
    const previous = this.tileStates.get(tile);
    if (
      previous !== undefined &&
      previous.state === state &&
      previous.terrainByte === terrainByte
    ) {
      return false;
    }
    this.tileStates.set(tile, { tile, state, terrainByte });
    return true;
  }

  /** Deterministic full exploration snapshot for initial join/reconnect. */
  exploredTiles(): number[] {
    return [...this.explored].sort((a, b) => a - b);
  }

  /** Deterministic last-known map state for every explored tile. */
  tileStateSnapshots(): KnownTileState[] {
    return [...this.tileStates.values()]
      .map((state) => ({ ...state }))
      .sort((a, b) => a.tile - b.tile);
  }

  clear(): void {
    this.detected.clear();
    this.explored.clear();
    this.tileStates.clear();
  }

  get size(): number {
    return this.detected.size;
  }

  get exploredTileCount(): number {
    return this.explored.size;
  }
}
