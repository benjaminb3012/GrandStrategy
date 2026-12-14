import {
  CustomGameMap,
  type GameMapId,
  type GameMapSize,
} from "@openfront/engine-api/game/GameTypes";
import type { MapFiles } from "@openfront/engine-api/game/MapFiles";
import { FetchGameMapLoader } from "@openfront/shared/FetchGameMapLoader";
import { loadMapFiles } from "@openfront/shared/GameMapLoader";

/**
 * Loads stock map binaries and manifests in Node without ImageBitmap,
 * createImageBitmap, DOM, or worker dependencies.
 *
 * baseUrl must be the absolute public asset root (the same root that serves
 * the `maps/` directory). Custom scenario maps are intentionally rejected:
 * they must be loaded from the server-verified scenario bundle, not guessed
 * from a public map URL.
 */
export async function loadServerMapFiles(
  baseUrl: string,
  map: GameMapId,
  mapSize: GameMapSize,
): Promise<MapFiles> {
  if (map === CustomGameMap) {
    throw new Error("custom scenario maps require a verified scenario bundle");
  }
  let root: URL;
  try {
    root = new URL(baseUrl);
  } catch {
    throw new Error("server map asset root must be an absolute URL");
  }
  if (root.protocol !== "https:" && root.protocol !== "http:") {
    throw new Error("server map asset root must use HTTP or HTTPS");
  }
  const mapsRoot = new URL(
    `maps/`,
    root.href.endsWith("/") ? root : new URL(`${root.href}/`),
  );
  const loader = new FetchGameMapLoader((path) => new URL(path, mapsRoot).href);
  return loadMapFiles(loader, map, mapSize);
}
