import {
  CustomGameMap,
  GameMapType,
  type GameMapId,
  GameMapSize,
} from "@openfront/engine-api/game/GameTypes";
import type { MapFiles } from "@openfront/engine-api/game/MapFiles";
import { MapManifestSchema } from "@openfront/engine-api/game/MapManifest";

/**
 * Loads stock map binaries and manifests in Node without importing the
 * browser-only shared loader (which depends on ImageBitmap/createImageBitmap).
 *
 * baseUrl is the absolute public asset root that contains the maps/ directory.
 * Custom scenario maps are rejected until their server-side bundle is verified.
 */
export async function loadServerMapFiles(
  baseUrl: string,
  map: GameMapId,
  mapSize: GameMapSize,
): Promise<MapFiles> {
  if (map === CustomGameMap) {
    throw new Error("custom scenario maps require a verified scenario bundle");
  }

  let mapsRoot: URL;
  try {
    const root = new URL(baseUrl);
    if (root.protocol !== "https:" && root.protocol !== "http:") {
      throw new Error("unsupported protocol");
    }
    mapsRoot = new URL(
      "maps/",
      root.href.endsWith("/") ? root : new URL(`${root.href}/`),
    );
  } catch {
    throw new Error(
      "server map asset root must be an absolute HTTP or HTTPS URL",
    );
  }

  const mapKey = Object.entries(GameMapType).find(
    ([, value]) => value === map,
  )?.[0];
  if (!mapKey) {
    throw new Error(`unknown stock map: ${map}`);
  }
  const mapDirectory = mapKey.toLowerCase();
  const url = (file: string) =>
    new URL(`${mapDirectory}/${file}`, mapsRoot).href;

  const fetchBytes = async (file: string): Promise<Uint8Array> => {
    const response = await fetch(url(file));
    if (!response.ok) {
      throw new Error(
        `failed to load map file ${file}: HTTP ${response.status}`,
      );
    }
    return new Uint8Array(await response.arrayBuffer());
  };

  const fetchManifest = async () => {
    const response = await fetch(url("manifest.json"));
    if (!response.ok) {
      throw new Error(`failed to load map manifest: HTTP ${response.status}`);
    }
    return MapManifestSchema.parse(await response.json());
  };

  if (mapSize === GameMapSize.Normal) {
    const [manifest, mapBin, map4xBin] = await Promise.all([
      fetchManifest(),
      fetchBytes("map.bin"),
      fetchBytes("map4x.bin"),
    ]);
    return { map, mapSize, manifest, mapBin, map4xBin };
  }

  const [manifest, map4xBin, map16xBin] = await Promise.all([
    fetchManifest(),
    fetchBytes("map4x.bin"),
    fetchBytes("map16x.bin"),
  ]);
  return { map, mapSize, manifest, map4xBin, map16xBin };
}
