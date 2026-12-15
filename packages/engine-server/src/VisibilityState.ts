export interface KnownContact {
  unitId: number;
  ownerSmallId: number;
  unitType: string;
  tile: number;
  lastSeenTick: number;
}

/**
 * Per-viewer reconnaissance memory. It stores only the last position that
 * was actually detected; callers must never update it from hidden movement.
 */
export class VisibilityState {
  private readonly detected = new Map<number, KnownContact>();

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

  clear(): void {
    this.detected.clear();
  }

  get size(): number {
    return this.detected.size;
  }
}
