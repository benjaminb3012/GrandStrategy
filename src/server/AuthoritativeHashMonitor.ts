import type { ClientID } from "@openfront/engine-api/Schemas";

export interface ClientHashReport {
  clientID: ClientID;
  hashes: ReadonlyMap<number, number>;
}

export interface AuthoritativeHashMismatch {
  clientID: ClientID;
  tick: number;
  authoritativeHash: number;
  clientHash: number;
}

/**
 * Compares the deterministic server shadow against hashes reported by clients.
 *
 * This is diagnostic only: a mismatch is returned to the caller but never
 * changes a client's admission, votes, or desync status. The server shadow is
 * not yet the gameplay source of truth, so it must not punish clients for a
 * possible server/client parity bug during the rollout.
 */
export class AuthoritativeHashMonitor {
  private static readonly RETAINED_HASHES = 64;

  private readonly serverHashes = new Map<number, number>();
  private readonly reportedMismatches = new Map<number, Set<ClientID>>();

  recordClientHash(
    clientID: ClientID,
    tick: number,
    clientHash: number,
  ): AuthoritativeHashMismatch | null {
    if (!this.isValidHash(tick, clientHash)) return null;

    const authoritativeHash = this.serverHashes.get(tick);
    if (authoritativeHash === undefined || authoritativeHash === clientHash) {
      return null;
    }

    return this.mismatchOnce(clientID, tick, authoritativeHash, clientHash);
  }

  recordServerHash(
    tick: number,
    authoritativeHash: number,
    clients: readonly ClientHashReport[],
  ): AuthoritativeHashMismatch[] {
    if (!this.isValidHash(tick, authoritativeHash)) return [];

    this.serverHashes.set(tick, authoritativeHash);
    this.pruneOldHashes();

    const mismatches: AuthoritativeHashMismatch[] = [];
    for (const client of clients) {
      const clientHash = client.hashes.get(tick);
      if (clientHash === undefined || clientHash === authoritativeHash) {
        continue;
      }

      const mismatch = this.mismatchOnce(
        client.clientID,
        tick,
        authoritativeHash,
        clientHash,
      );
      if (mismatch !== null) mismatches.push(mismatch);
    }

    return mismatches;
  }

  clear(): void {
    this.serverHashes.clear();
    this.reportedMismatches.clear();
  }

  private isValidHash(tick: number, hash: number): boolean {
    return Number.isSafeInteger(tick) && tick >= 0 && Number.isFinite(hash);
  }

  private mismatchOnce(
    clientID: ClientID,
    tick: number,
    authoritativeHash: number,
    clientHash: number,
  ): AuthoritativeHashMismatch | null {
    let clients = this.reportedMismatches.get(tick);
    if (clients === undefined) {
      clients = new Set<ClientID>();
      this.reportedMismatches.set(tick, clients);
    }
    if (clients.has(clientID)) return null;

    clients.add(clientID);
    return { clientID, tick, authoritativeHash, clientHash };
  }

  private pruneOldHashes(): void {
    while (this.serverHashes.size > AuthoritativeHashMonitor.RETAINED_HASHES) {
      const oldestTick = this.serverHashes.keys().next().value as
        | number
        | undefined;
      if (oldestTick === undefined) return;
      this.serverHashes.delete(oldestTick);
      this.reportedMismatches.delete(oldestTick);
    }
  }
}
