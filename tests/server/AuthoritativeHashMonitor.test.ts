import {
  AuthoritativeHashMonitor,
} from "../../src/server/AuthoritativeHashMonitor";
import { cid } from "../util/GameServerHarness";

describe("AuthoritativeHashMonitor", () => {
  it("waits until a server hash is available before comparing a client", () => {
    const monitor = new AuthoritativeHashMonitor();
    const clientID = cid("hmwait");

    expect(monitor.recordClientHash(clientID, 10, 123)).toBeNull();
    expect(monitor.recordServerHash(10, 123, [])).toEqual([]);
    expect(monitor.recordClientHash(clientID, 10, 123)).toBeNull();
  });

  it("detects clients that disagree when the server hash arrives later", () => {
    const monitor = new AuthoritativeHashMonitor();
    const matchingClient = cid("hmatch");
    const mismatchingClient = cid("hmismt");

    const mismatches = monitor.recordServerHash(20, 900, [
      {
        clientID: matchingClient,
        hashes: new Map([[20, 900]]),
      },
      {
        clientID: mismatchingClient,
        hashes: new Map([[20, 901]]),
      },
    ]);

    expect(mismatches).toEqual([
      {
        clientID: mismatchingClient,
        tick: 20,
        authoritativeHash: 900,
        clientHash: 901,
      },
    ]);
  });

  it("detects clients that report after the server hash arrives", () => {
    const monitor = new AuthoritativeHashMonitor();
    const clientID = cid("hafter");

    expect(monitor.recordServerHash(30, 1234, [])).toEqual([]);
    expect(monitor.recordClientHash(clientID, 30, 4321)).toEqual({
      clientID,
      tick: 30,
      authoritativeHash: 1234,
      clientHash: 4321,
    });
  });

  it("reports each mismatching client and tick only once", () => {
    const monitor = new AuthoritativeHashMonitor();
    const clientID = cid("honce");

    monitor.recordServerHash(40, 100, []);
    expect(monitor.recordClientHash(clientID, 40, 200)).not.toBeNull();
    expect(monitor.recordClientHash(clientID, 40, 200)).toBeNull();
    expect(monitor.recordClientHash(clientID, 40, 100)).toBeNull();
  });

  it("keeps different clients and ticks independent", () => {
    const monitor = new AuthoritativeHashMonitor();
    const clientA = cid("hclnta");
    const clientB = cid("hclntb");

    monitor.recordServerHash(50, 1, []);
    monitor.recordServerHash(60, 2, []);

    expect(monitor.recordClientHash(clientA, 50, 3)?.clientID).toBe(clientA);
    expect(monitor.recordClientHash(clientB, 50, 4)?.clientID).toBe(clientB);
    expect(monitor.recordClientHash(clientA, 60, 5)?.tick).toBe(60);
  });

  it("bounds retained server hashes", () => {
    const monitor = new AuthoritativeHashMonitor();
    const clientID = cid("hbound");

    for (let tick = 0; tick < 64; tick++) {
      monitor.recordServerHash(tick, tick, []);
    }
    expect(monitor.recordClientHash(clientID, 0, 1000)).not.toBeNull();

    monitor.recordServerHash(64, 64, []);
    expect(monitor.recordClientHash(clientID, 0, 1000)).toBeNull();
    expect(monitor.recordClientHash(clientID, 64, 1000)).not.toBeNull();
  });

  it("ignores invalid ticks and non-finite hashes", () => {
    const monitor = new AuthoritativeHashMonitor();
    const clientID = cid("hinvalid");

    expect(monitor.recordServerHash(-1, 1, [])).toEqual([]);
    expect(monitor.recordServerHash(1.5, 1, [])).toEqual([]);
    expect(monitor.recordServerHash(10, Number.NaN, [])).toEqual([]);
    expect(
      monitor.recordClientHash(clientID, 10, Number.POSITIVE_INFINITY),
    ).toBeNull();
  });

  it("can clear the diagnostic history", () => {
    const monitor = new AuthoritativeHashMonitor();
    const clientID = cid("hclear");

    monitor.recordServerHash(70, 1, []);
    monitor.clear();

    expect(monitor.recordClientHash(clientID, 70, 2)).toBeNull();
  });
});
