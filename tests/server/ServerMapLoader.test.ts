import { readFile } from "node:fs/promises";
import {
  CustomGameMap,
  GameMapSize,
  GameMapType,
} from "@openfront/engine-api/game/GameTypes";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadServerMapFiles } from "@openfront/engine-server";

async function franceManifest(): Promise<unknown> {
  const raw = await readFile(
    new URL("../../resources/maps/france/manifest.json", import.meta.url),
    "utf8",
  );
  return JSON.parse(raw);
}

function installMapFetch(manifest: unknown) {
  const requested: string[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    requested.push(url);
    if (url.endsWith("/manifest.json")) {
      return new Response(JSON.stringify(manifest), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(Uint8Array.from([1, 2, 3]), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { requested, fetchMock };
}

describe("server map loader", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads the Normal map binaries from the worker's local HTTP map route", async () => {
    const manifest = await franceManifest();
    const { requested } = installMapFetch(manifest);

    const files = await loadServerMapFiles(
      "http://127.0.0.1:3001",
      GameMapType.France,
      GameMapSize.Normal,
    );

    expect(files.map).toBe(GameMapType.France);
    expect(files.mapSize).toBe(GameMapSize.Normal);
    expect(files.manifest).toEqual(manifest);
    expect(files.mapBin).toEqual(new Uint8Array([1, 2, 3]));
    expect(files.map4xBin).toEqual(new Uint8Array([1, 2, 3]));
    expect(files.map16xBin).toBeUndefined();
    expect(requested.sort()).toEqual([
      "http://127.0.0.1:3001/maps/france/manifest.json",
      "http://127.0.0.1:3001/maps/france/map.bin",
      "http://127.0.0.1:3001/maps/france/map4x.bin",
    ]);
  });

  it("loads only the Compact map binaries for a compact match", async () => {
    const manifest = await franceManifest();
    const { requested } = installMapFetch(manifest);

    const files = await loadServerMapFiles(
      "http://127.0.0.1:3001/",
      GameMapType.France,
      GameMapSize.Compact,
    );

    expect(files.map4xBin).toEqual(new Uint8Array([1, 2, 3]));
    expect(files.map16xBin).toEqual(new Uint8Array([1, 2, 3]));
    expect(files.mapBin).toBeUndefined();
    expect(requested.sort()).toEqual([
      "http://127.0.0.1:3001/maps/france/manifest.json",
      "http://127.0.0.1:3001/maps/france/map16x.bin",
      "http://127.0.0.1:3001/maps/france/map4x.bin",
    ]);
  });

  it("rejects custom maps until a server-verified scenario bundle is available", async () => {
    await expect(
      loadServerMapFiles(
        "http://127.0.0.1:3001",
        CustomGameMap,
        GameMapSize.Normal,
      ),
    ).rejects.toThrow(/verified scenario bundle/);
  });

  it("rejects non-HTTP asset roots before requesting files", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      loadServerMapFiles(
        "file:///usr/src/app",
        GameMapType.France,
        GameMapSize.Normal,
      ),
    ).rejects.toThrow(/absolute HTTP or HTTPS URL/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a missing map binary instead of starting from partial map data", async () => {
    const manifest = await franceManifest();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/manifest.json")) {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      if (url.endsWith("/map.bin")) {
        return new Response("missing", { status: 404 });
      }
      return new Response(Uint8Array.from([1, 2, 3]), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      loadServerMapFiles(
        "http://127.0.0.1:3001",
        GameMapType.France,
        GameMapSize.Normal,
      ),
    ).rejects.toThrow(/failed to load map file map.bin: HTTP 404/);
  });
});
