/**
 * What a ground point is over, offline: the country on land (Natural Earth
 * admin-0), else the smallest named sea, gulf, strait, channel, sound or bay,
 * else the ocean (`marine.json` carries the seven oceans). Bays narrower than
 * a satellite frame cares about — fjords, lagoons, inlets, reefs and rivers —
 * are skipped, so a pass reads "Bay of Bengal", not a harbour.
 *
 * PURE data module: no Cesium, node-testable. The two packs load lazily on
 * the first lookup and are indexed once (rings decoded, boxes computed); a
 * failed load is retried later (see `createRetryableLoader`). No network.
 */

import { loadBundledJson } from './bundledJson.js';
import { createRetryableLoader } from './retryableLoad.js';
import { containsAnchor, decodeRing } from './adminBoundaries.js';
import { greatCircleKm } from '../geoDistance.js';

/** Marine feature classes named as the place below; oceans come last. */
const MARINE_KINDS = new Set([
  'sea',
  'gulf',
  'strait',
  'channel',
  'sound',
  'bay',
]);

const PACKS = {
  countries: new URL(
    './local_data/natural_earth/countries.json',
    import.meta.url,
  ),
  marine: new URL('./local_data/natural_earth/marine.json', import.meta.url),
};

/** Shortest wait between two lookups, ms. */
export const PLACE_LOOKUP_MIN_MS = 2000;
/** Ground travel that makes a fresh lookup worth it, km. */
export const PLACE_LOOKUP_MIN_MOVE_KM = 20;

function boxOf(parts) {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const part of parts)
    for (const ring of part)
      for (const [lon, lat] of ring) {
        if (lon < west) west = lon;
        if (lon > east) east = lon;
        if (lat < south) south = lat;
        if (lat > north) north = lat;
      }
  return [west, south, east, north];
}

function inBox([west, south, east, north], lat, lon) {
  return lat >= south && lat <= north && lon >= west && lon <= east;
}

/** Planar ring area in degrees², shrunk by cos(latitude): enough to rank. */
function ringRank(ring) {
  let sum = 0;
  let latSum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    sum += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
    latSum += ring[i][1];
  }
  const meanLat = ring.length ? latSum / ring.length : 0;
  return (Math.abs(sum) / 2) * Math.cos((meanLat * Math.PI) / 180);
}

const loadPlaces = createRetryableLoader(async () => {
  const [countries, marine] = await Promise.all([
    loadBundledJson(PACKS.countries),
    loadBundledJson(PACKS.marine),
  ]);
  const decimals = countries.meta?.decimals ?? 3;
  const land = [];
  for (const feature of countries.features || []) {
    const parts = (feature.polygons || []).map((part) =>
      part.map((ring) => decodeRing(ring, decimals)),
    );
    if (!parts.length) continue;
    land.push({
      name: feature.name,
      // Natural Earth writes -99 for units without an ISO code.
      countryCode: /^[A-Z]{2}$/.test(feature.iso2 || '') ? feature.iso2 : null,
      parts,
      box: boxOf(parts),
    });
  }
  const water = [];
  for (const feature of marine.features || []) {
    const kind = feature.featurecla;
    if (kind !== 'ocean' && !MARINE_KINDS.has(kind)) continue;
    // Marine rings are stored outer-only and plain [lon, lat].
    const parts = (feature.polygons || []).map((ring) => [ring]);
    if (!parts.length) continue;
    water.push({
      name: feature.name,
      kind: kind === 'ocean' ? 'ocean' : 'sea',
      parts,
      box: boxOf(parts),
      rank: parts.reduce((sum, [ring]) => sum + ringRank(ring), 0),
    });
  }
  return { land, water };
});

/**
 * The place under a ground point.
 * @param {number} latitude Degrees.
 * @param {number} longitude Degrees, any wrap.
 * @returns {Promise<{kind: 'country'|'sea'|'ocean', name: string,
 *   countryCode: string|null}|null>} Null when no feature holds the point
 *   (a coastline gap left by the packs' simplification) or it is invalid.
 */
export async function placeBelow(latitude, longitude) {
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90
  )
    return null;
  const lon = ((((longitude + 180) % 360) + 360) % 360) - 180;
  const { land, water } = await loadPlaces();
  for (const entry of land) {
    if (
      inBox(entry.box, latitude, lon) &&
      containsAnchor(entry.parts, latitude, lon)
    )
      return {
        kind: 'country',
        name: entry.name,
        countryCode: entry.countryCode,
      };
  }
  let best = null;
  for (const entry of water) {
    if (best && entry.rank >= best.rank) continue;
    if (
      inBox(entry.box, latitude, lon) &&
      containsAnchor(entry.parts, latitude, lon)
    )
      best = entry;
  }
  return best ? { kind: best.kind, name: best.name, countryCode: null } : null;
}

/**
 * Keep the place below a moving ground point current without a lookup per
 * frame: a new lookup once at least `minIntervalMs` has passed AND the point
 * has moved `minMoveKm` (a low orbit refreshes about every 2.6 s, a
 * geostationary one never after the first). One lookup runs at a time; a
 * result that arrives after `reset()` is dropped.
 * @param {{onPlace: (place: object|null) => void,
 *   lookup?: (lat: number, lon: number) => Promise<object|null>,
 *   minIntervalMs?: number, minMoveKm?: number}} options
 */
export function createPlaceTracker({
  onPlace,
  lookup = placeBelow,
  minIntervalMs = PLACE_LOOKUP_MIN_MS,
  minMoveKm = PLACE_LOOKUP_MIN_MOVE_KM,
}) {
  let generation = 0;
  let inFlight = false;
  let last = null;
  return {
    /**
     * Offer the current ground point.
     * @returns {boolean} True when a lookup started.
     */
    update(lat, lon, nowMs) {
      if (inFlight || !Number.isFinite(lat) || !Number.isFinite(lon))
        return false;
      if (
        last &&
        (nowMs - last.ms < minIntervalMs ||
          greatCircleKm(last, { lat, lon }) < minMoveKm)
      )
        return false;
      last = { lat, lon, ms: nowMs };
      inFlight = true;
      const token = generation;
      Promise.resolve()
        .then(() => lookup(lat, lon))
        .then(
          (place) => {
            if (token !== generation) return;
            inFlight = false;
            onPlace(place ?? null);
          },
          () => {
            if (token === generation) inFlight = false;
          },
        );
      return true;
    },
    /** Forget the point and drop any lookup still in flight. */
    reset() {
      generation += 1;
      inFlight = false;
      last = null;
    },
  };
}
