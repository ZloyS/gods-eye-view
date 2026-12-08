/**
 * When the free imaging satellites Recent Imagery shows (Sentinel-2,
 * Landsat) last flew over a place and when they next will, for its card:
 * two Imaging passes searches over ten days each way, judged by the same
 * rules (the place's outline in the swath, in daylight).
 */
import {
  ARCHIVE_SATELLITES,
  archiveSatelliteByNorad,
} from '../data/archiveSatellites.js';
import { archivePick, satellitePassesWorkflow } from './coreWorkflows.js';

/** How far back and ahead a card looks: Sentinel-2 revisits in about 5 days, Landsat 8 and 9 in 8. */
export const IMAGERY_PASS_HOURS = 240;

/** One Imaging passes search per family, by the names the catalog gives. */
export const IMAGERY_PASS_SEARCHES = Object.freeze(['SENTINEL-2', 'LANDSAT']);

/**
 * Whether a place can have its passes on its card: a drawn area or pin, or
 * an item with an outline.
 * @param {?object} scope A run scope (src/app/workflows.js runScopes).
 */
export function imageryPassesFits(scope) {
  if (scope?.kind === 'aoi')
    return scope.geometry === 'polygon' || scope.geometry === 'point';
  return scope?.kind === 'entity' && Boolean(scope.bounds) && !scope.moving;
}

/**
 * The satellite_passes arguments for one family over a place.
 * @param {object} scope
 * @param {string} satellite One of IMAGERY_PASS_SEARCHES.
 */
export function imageryPassArgs(scope, satellite) {
  return satellitePassesWorkflow.toArgs(
    {
      category: 'imaging',
      satellite,
      hoursAhead: IMAGERY_PASS_HOURS,
      hoursBack: IMAGERY_PASS_HOURS,
      show: 'imaging',
    },
    scope,
  );
}

/**
 * The last pass Recent Imagery can show and the soonest swath pass of each
 * family still to come, soonest first, from the searches' `data`.
 * @param {Array<?object>} results
 * @param {number} now
 * @returns {{last: ?{name: string, atMs: number,
 *   imagery: {satellite: string, day: string}},
 *   next: Array<{name: string, family: string, atMs: number,
 *   untilMs: number}>}}
 */
export function summarizeImageryPasses(results, now) {
  let last = null;
  const soonest = new Map();
  for (const data of results ?? []) {
    for (const row of data?.recent?.rows ?? []) {
      const imagery = archivePick(row, 'recent');
      const atMs = Date.parse(row.closest);
      if (imagery && atMs <= now && !(atMs <= last?.atMs))
        last = { name: row.satellite, atMs, imagery };
    }
    for (const row of data?.upcoming?.rows ?? []) {
      const id = archiveSatelliteByNorad(row.norad);
      const atMs = Date.parse(row.closest);
      const untilMs = Date.parse(row.set);
      if (!id || row.coverage !== 'swath' || !Number.isFinite(atMs)) continue;
      const { family } = ARCHIVE_SATELLITES[id];
      if (!(soonest.get(family)?.atMs <= atMs))
        soonest.set(family, {
          name: row.satellite,
          family,
          atMs,
          untilMs: Number.isFinite(untilMs) ? untilMs : atMs,
        });
    }
  }
  return {
    last,
    next: [...soonest.values()].sort((a, b) => a.atMs - b.atMs),
  };
}
