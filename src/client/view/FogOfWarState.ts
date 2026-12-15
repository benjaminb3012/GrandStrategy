import type { ServerPlayerViewMessage } from "@openfront/shared/WireSchemas";

export const FogVisibility = {
  Unexplored: 0,
  Explored: 1,
  Visible: 2,
} as const;

export interface FogTileChanges {
  changedTiles: number[];
  terrainChangedTiles: number[];
}

/**
 * Client-side presentation state for the server-owned fog-of-war projection.
 *
 * The local worker may continue simulating the full deterministic game for
 * compatibility, but its hidden tile updates are never copied into these
 * render buffers. Only a private server view can reveal or refresh a tile.
 */
export class FogOfWarState {
  readonly visibility: Uint8Array;
  readonly tileState: Uint16Array;
  readonly terrainBytes: Uint8Array;

  private readonly baseTerrainBytes: Uint8Array;

  constructor(
    readonly width: number,
    readonly height: number,
    initialTerrainBytes: Uint8Array,
  ) {
    const size = width * height;
    if (
      !Number.isSafeInteger(width) ||
      !Number.isSafeInteger(height) ||
      width <= 0 ||
      height <= 0 ||
      initialTerrainBytes.length !== size
    ) {
      throw new Error("invalid fog-of-war map dimensions or terrain buffer");
    }

    this.baseTerrainBytes = initialTerrainBytes.slice();
    this.terrainBytes = initialTerrainBytes.slice();
    this.visibility = new Uint8Array(size);
    // Unknown territory starts neutral and without hidden fallout/defense data.
    this.tileState = new Uint16Array(size);
  }

  apply(message: ServerPlayerViewMessage): FogTileChanges {
    const changedTiles: number[] = [];
    const terrainChangedTiles: number[] = [];

    if (message.fogSnapshot) {
      this.visibility.fill(FogVisibility.Unexplored);
      this.tileState.fill(0);
      this.terrainBytes.set(this.baseTerrainBytes);
      // A reconnect snapshot replaces the whole presentation memory. Upload
      // the known set again so stale client/GPU state cannot survive a rejoin.
      for (let tile = 0; tile < this.visibility.length; tile++) {
        changedTiles.push(tile);
      }
      for (const tile of message.exploredTiles) {
        this.assertTile(tile);
        this.visibility[tile] = FogVisibility.Explored;
        terrainChangedTiles.push(tile);
      }
    } else {
      // Only cells that crossed a vision boundary are sent each tick.
      for (const tile of message.hiddenTiles) {
        this.assertTile(tile);
        if (this.visibility[tile] !== FogVisibility.Unexplored) {
          this.visibility[tile] = FogVisibility.Explored;
        }
      }

      for (const tile of message.exploredTiles) {
        this.assertTile(tile);
        if (this.visibility[tile] === FogVisibility.Unexplored) {
          this.visibility[tile] = FogVisibility.Explored;
        }
      }
    }

    for (const tile of message.visibleTiles) {
      this.assertTile(tile);
      this.visibility[tile] = FogVisibility.Visible;
    }

    for (const update of message.tileStateUpdates) {
      const tile = update.tile;
      this.assertTile(tile);
      if (this.tileState[tile] !== update.state) {
        this.tileState[tile] = update.state;
        changedTiles.push(tile);
      }
      if (this.terrainBytes[tile] !== update.terrainByte) {
        this.terrainBytes[tile] = update.terrainByte;
        terrainChangedTiles.push(tile);
      }
    }

    return {
      changedTiles: this.uniqueSorted(changedTiles),
      terrainChangedTiles: this.uniqueSorted(terrainChangedTiles),
    };
  }

  isVisible(tile: number): boolean {
    this.assertTile(tile);
    return this.visibility[tile] === FogVisibility.Visible;
  }

  isExplored(tile: number): boolean {
    this.assertTile(tile);
    return this.visibility[tile] !== FogVisibility.Unexplored;
  }

  terrainByte(tile: number): number {
    this.assertTile(tile);
    return this.terrainBytes[tile];
  }

  private assertTile(tile: number): void {
    if (
      !Number.isSafeInteger(tile) ||
      tile < 0 ||
      tile >= this.visibility.length
    ) {
      throw new Error(`fog-of-war tile out of bounds: ${tile}`);
    }
  }

  private uniqueSorted(values: number[]): number[] {
    if (values.length < 2) return values;
    return [...new Set(values)].sort((a, b) => a - b);
  }
}
