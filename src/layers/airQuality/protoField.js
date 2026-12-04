// SPIKE: throwaway prototype, not for merge. One CAMS run (global 0.4° and
// Europe 0.1°, 3-hourly) and one OpenAQ station snapshot, read from
// /proto-aq (made by research/air-quality/*.py). It draws the selected
// pollutant as a colour field, the stations that measure it as points, and
// answers the Weather card: picker, forecast time, all-pollutants sub-panel.
import { toLonLatH } from '../../geo/ellipsoid.js';
import {
  canvasOf,
  drawOf,
  findCamera,
  findFrame,
  findQuery,
} from '../../render/rendererOf.js';
import { t } from '../../i18n/index.js';
import { worldClock } from '../../time/worldClock.js';
import { WEATHER_IMAGERY_Z } from '../weather/imageryOrder.js';
import {
  followShellLift,
  globeImageryHost,
  WEATHER_SHELL_HEIGHTS,
} from '../weather/shellRendering.js';
import { AIR_QUALITY_UNKNOWN_COLOR } from './model.js';

const BASE = '/proto-aq';

/**
 * The six bands of the European Air Quality Index (EEA), blue to purple. Its
 * first two bands end at the WHO 2021 annual and 24-hour guideline levels.
 */
const BANDS = Object.freeze([
  { id: 'good', label: 'Good', color: '#50f0e6' },
  { id: 'fair', label: 'Fair', color: '#50ccaa' },
  { id: 'moderate', label: 'Moderate', color: '#f0e641' },
  { id: 'poor', label: 'Poor', color: '#ff5050' },
  { id: 'very-poor', label: 'Very poor', color: '#960032' },
  {
    id: 'extremely-poor',
    label: 'Extremely poor',
    short: 'Extreme',
    color: '#7d2181',
  },
]);

/**
 * Prototype pollutants. `limits` are the five steps between the six bands, as
 * the European Air Quality Index sets them for hourly values. CO is not in
 * that index: its steps are the WHO levels (24 h guideline and interim target,
 * then the 8 h, 1 h and 15 min guidelines).
 */
export const POLLUTANTS = Object.freeze({
  pm25: {
    label: 'PM2.5',
    units: 'µg/m³',
    limits: [5, 15, 50, 90, 140],
    digits: 0,
  },
  pm10: {
    label: 'PM10',
    units: 'µg/m³',
    limits: [15, 45, 120, 195, 270],
    digits: 0,
  },
  o3: {
    label: 'O₃',
    units: 'µg/m³',
    limits: [60, 100, 120, 160, 180],
    digits: 0,
  },
  no2: {
    label: 'NO₂',
    units: 'µg/m³',
    limits: [10, 25, 60, 100, 150],
    digits: 0,
  },
  so2: {
    label: 'SO₂',
    units: 'µg/m³',
    limits: [20, 40, 125, 190, 275],
    digits: 0,
  },
  co: { label: 'CO', units: 'mg/m³', limits: [4, 7, 10, 35, 100], digits: 2 },
});
export const POLLUTANT_IDS = Object.freeze(Object.keys(POLLUTANTS));

/** The six categories of the US EPA Air Quality Index, in the EPA's colours. */
const AQI_BANDS = Object.freeze([
  { id: 'good', label: 'Good', color: '#00e400' },
  { id: 'moderate', label: 'Moderate', color: '#ffff00' },
  {
    id: 'usg',
    label: 'Unhealthy for sensitive groups',
    short: 'Sensitive groups',
    color: '#ff7e00',
  },
  { id: 'unhealthy', label: 'Unhealthy', color: '#ff0000' },
  { id: 'very-unhealthy', label: 'Very unhealthy', color: '#8f3f97' },
  { id: 'hazardous', label: 'Hazardous', color: '#7e0023' },
]);
/** Indices we compute ourselves: drawn like a pollutant, on their own bands. */
const INDEXES = Object.freeze({
  aqi: {
    label: 'US AQI',
    units: '',
    limits: [50, 100, 150, 200, 300],
    digits: 0,
    whole: true,
    bands: AQI_BANDS,
  },
});
/** Everything a forecast step carries a grid for. */
const FIELD_IDS = Object.freeze([...POLLUTANT_IDS, ...Object.keys(INDEXES)]);
const specOf = (id) => POLLUTANTS[id] ?? INDEXES[id];
const bandsOf = (id) => specOf(id).bands ?? BANDS;
const rgbCache = new Map();
const rgbOf = (id) => {
  const bands = bandsOf(id);
  if (!rgbCache.has(bands))
    rgbCache.set(
      bands,
      bands.map(({ color }) =>
        color.match(/\w\w/g).map((value) => parseInt(value, 16)),
      ),
    );
  return rgbCache.get(bands);
};

/**
 * US EPA AQI from concentrations: each pollutant's sub-index by straight-line
 * interpolation between the EPA breakpoints, and the highest of them. The same
 * table bakes the model's grids (research/air-quality/cams_proto_aqi.py); keep
 * the two alike. Station values here are the latest hour, not the 24 h and 8 h
 * means the index is defined on.
 */
const AQI_INDEX = [0, 50, 100, 150, 200, 300, 500];
const AQI_TABLE = Object.freeze({
  pm25: [[0, 9.0, 35.4, 55.4, 125.4, 225.4, 325.4], 1], // µg/m³
  pm10: [[0, 54, 154, 254, 354, 424, 604], 1], // µg/m³
  o3: [[0, 54, 70, 85, 105, 200, 604], 1 / 1.963], // ppb
  co: [[0, 4.4, 9.4, 12.4, 15.4, 30.4, 50.4], 1 / 1.1456], // ppm from mg/m³
  so2: [[0, 35, 75, 185, 304, 604, 1004], 1 / 2.62], // ppb
  no2: [[0, 53, 100, 360, 649, 1249, 2049], 1 / 1.882], // ppb
});
function usAqi(values) {
  let best = null;
  for (const [id, [edges, toUnit]] of Object.entries(AQI_TABLE)) {
    if (!Number.isFinite(values[id])) continue;
    const c = values[id] * toUnit;
    let sub = 500;
    for (let i = 1; i < edges.length; i++)
      if (c <= edges[i]) {
        sub =
          AQI_INDEX[i - 1] +
          ((c - edges[i - 1]) / (edges[i] - edges[i - 1])) *
            (AQI_INDEX[i] - AQI_INDEX[i - 1]);
        break;
      }
    best = Math.max(best ?? 0, sub);
  }
  return best === null ? null : Math.round(best);
}
const STEP_MS = 3 * 3600_000;

/** Band index plus the share of the way through that band: 0 … BANDS.length. */
function scalePosition(id, value) {
  const { limits } = specOf(id);
  if (!(value > 0)) return 0;
  let low = 0;
  for (let i = 0; i < limits.length; i++) {
    if (value <= limits[i]) return i + (value - low) / (limits[i] - low);
    low = limits[i];
  }
  // The open top band is taken to be as wide as the one below it.
  const span = low - limits[limits.length - 2];
  return Math.min(limits.length + 1, limits.length + (value - low) / span);
}

function bandOf(id, value) {
  if (!Number.isFinite(value)) return null;
  const index = specOf(id).limits.filter((limit) => value > limit).length;
  return bandsOf(id)[index];
}

function pollutantLegend(id) {
  const { limits } = specOf(id);
  const bands = bandsOf(id);
  return bands.map(({ color }, index) => ({
    color,
    label:
      index === 0
        ? '0'
        : `${limits[index - 1]}${index === bands.length - 1 ? '+' : ''}`,
  }));
}

function formatNumber(id, value) {
  if (!Number.isFinite(value)) return '—';
  const { digits, whole } = specOf(id);
  if (whole) return String(Math.round(value));
  return value < 10 && digits === 0 ? value.toFixed(1) : value.toFixed(digits);
}
const formatValue = (id, value) =>
  Number.isFinite(value)
    ? `${formatNumber(id, value)} ${specOf(id).units}`.trim()
    : '—';

const utcText = (ms) =>
  `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

// ---------------------------------------------------------------- data

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

async function fetchGrid(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return new Uint16Array(await response.arrayBuffer());
}

/** All six pollutants of one step, global and (when the step has it) Europe. */
async function loadStep(manifest, step) {
  const folder = String(step).padStart(3, '0');
  const region = async (name) => {
    const fields = {};
    await Promise.all(
      FIELD_IDS.map(async (id) => {
        fields[id] = await fetchGrid(`${BASE}/${name}/${folder}/${id}.u16`);
      }),
    );
    return fields;
  };
  const hasEurope = manifest.europe?.steps?.includes(step);
  const [global, europe] = await Promise.all([
    region('global'),
    hasEurope ? region('europe') : null,
  ]);
  return { step, global, europe };
}

/** Bilinear sample of one region's grid; null outside it or where missing. */
function sampleRegion(region, values, scale, lon, lat) {
  if (!region || !values) return null;
  const { width, height, lon0, lat0, step, wrap } = region;
  let gx = (lon - lon0) / step;
  if (wrap) gx = ((gx % width) + width) % width;
  else if (gx < 0 || gx > width - 1) return null;
  const gy = (lat0 - lat) / step;
  if (gy < 0 || gy > height - 1) return null;
  const x0 = Math.floor(gx);
  const x1 = wrap ? (x0 + 1) % width : Math.min(width - 1, x0 + 1);
  const y0 = Math.floor(gy);
  const y1 = Math.min(height - 1, y0 + 1);
  const a = values[y0 * width + x0];
  const b = values[y0 * width + x1];
  const c = values[y1 * width + x0];
  const d = values[y1 * width + x1];
  if (a === 65535 || b === 65535 || c === 65535 || d === 65535) return null;
  const tx = gx - x0;
  const ty = gy - y0;
  return (
    ((a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty) / scale
  );
}

/** Band inside the Europe domain's edge over which it blends into the global field, degrees. */
const EUROPE_BLEND_DEG = 3;

/** Europe's share at a place: 0 at its domain's edge and outside, 1 from the band inwards. */
function europeWeight(region, lon, lat) {
  if (!region) return 0;
  const { west, east, south, north } = region.rectangle;
  const inside = Math.min(lon - west, east - lon, lat - south, north - lat);
  if (!(inside > 0)) return 0;
  const w = Math.min(1, inside / EUROPE_BLEND_DEG);
  return w * w * (3 - 2 * w);
}

function paint(rgba, offset, id, value, alphaOf) {
  const p = scalePosition(id, value);
  // Each band's own colour sits at the middle of the band, so the field and a
  // station dot agree there; between two middles the colours run into each other.
  const rgb = rgbOf(id);
  const q = Math.min(rgb.length - 1, Math.max(0, p - 0.5));
  const i = Math.min(rgb.length - 2, Math.floor(q));
  const f = q - i;
  for (let channel = 0; channel < 3; channel++)
    rgba[offset + channel] = Math.round(
      rgb[i][channel] + (rgb[i + 1][channel] - rgb[i][channel]) * f,
    );
  // Clean air stays mostly clear so the basemap reads through.
  const alpha = Math.min(0.82, 0.05 + 0.26 * p);
  rgba[offset + 3] = Math.round(255 * (alphaOf ? alphaOf(alpha) : alpha));
}

/** `alphaAt(x, y, alpha)` adjusts a pixel's opacity (the Europe cross-fade). */
function canvasFor(width, height, valueAt, id, alphaAt = null) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(width, height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const value = valueAt(x, y);
      if (value !== null)
        paint(
          pixels.data,
          (y * width + x) * 4,
          id,
          value,
          alphaAt && ((alpha) => alphaAt(x, y, alpha)),
        );
    }
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}

// ---------------------------------------------------------------- field

let shells = 0;

/** The colour field on whichever surface is shown: globe imagery or a raised
 * shell over photorealistic 3D tiles (as wind's colour field). */
function createFieldLayer({ getViewer, getHost }) {
  let handles = [];
  let key = null;
  const remove = () => {
    for (const dispose of handles) dispose();
    handles = [];
    key = null;
  };
  return {
    remove,
    /** @param {Array<{name: string, canvas: HTMLCanvasElement, rectangle: object}>} images */
    show(images, nextKey) {
      const viewer = getViewer();
      const host = getHost();
      const hostKey = `${nextKey}|${host?.kind}`;
      if (hostKey === key) return true;
      remove();
      if (!viewer || !host || host.kind === 'none') return false;
      images.forEach(({ name, canvas, rectangle }, index) => {
        if (host.kind === 'tileset') {
          const seq = (shells += 1);
          const field = drawOf(viewer).field({
            kind: 'rasterShell',
            id: `aq-shell:${name}:${seq}`,
            image: { canvas, key: `aq-shell:${name}:${seq}` },
            rectangle,
            heightM: WEATHER_SHELL_HEIGHTS.wind + index * 150,
            alpha: 1,
          });
          const offLift = followShellLift(viewer, (liftM) =>
            field.update({ liftM }),
          );
          handles.push(() => {
            offLift();
            field.dispose();
          });
        } else {
          const imagery = host.collection.add({
            kind: 'single-image',
            url: canvas.toDataURL('image/png'),
            rectangle,
            zOrder: WEATHER_IMAGERY_Z.wind,
          });
          imagery.drapeOn = 'surface';
          imagery.alpha = 1;
          handles.push(() => imagery.remove());
        }
      });
      key = hostKey;
      return true;
    },
  };
}

// ---------------------------------------------------------------- controller

let pointSets = 0;

/** Stations closer on screen than about this many pixels draw as one bubble. */
const CLUSTER_PX = 46;

export function createProtoAirQuality({ notify }) {
  let viewer = null;
  let enabled = false;
  let imageryHost = null;
  let pollutant = 'aqi';
  let manifest = null;
  let stations = [];
  let stationsMeta = null;
  let loadError = null;
  let booting = false;
  let releaseClock = null; // held while the field follows the timeline
  let coverageKey = null;
  let stepData = null;
  let stepLoading = null;
  let europeDetail = true;
  let stationsOn = true;
  let selectedId = null;
  let points = null;
  let shown = []; // stations drawn for the selected pollutant
  let drawn = []; // what is on the map: single stations and groups
  let field = null;
  const offs = [];

  const getHost = () => imageryHost?.() ?? globeImageryHost(viewer);
  const runMs = () => Date.parse(manifest.run);
  const steps = () => manifest?.global?.steps ?? [0];
  const stepAt = (ms) => {
    const list = steps();
    // Before the run is known there is only step 0.
    if (!manifest) return list[0];
    const wanted = Math.round((ms - runMs()) / STEP_MS) * 3;
    return Math.min(list.at(-1), Math.max(list[0], wanted));
  };
  const nowStep = () => stepAt(Date.now());
  // The timeline's time while the layer follows it, else the present.
  const clockMs = worldClock.timeFor('air-quality');
  const step = () => stepAt(clockMs());
  const isNow = () => manifest && step() === nowStep();
  /** The span the timeline can show: the run's first step to its last. */
  const coverage = () =>
    enabled && fieldMode() && manifest
      ? {
          start: runMs() + steps()[0] * 3600_000,
          end: runMs() + steps().at(-1) * 3600_000,
        }
      : null;
  /** Follow the timeline while a field is on the map; tell it of a new span. */
  const syncClock = () => {
    const on = enabled && fieldMode();
    if (on && !releaseClock) releaseClock = worldClock.hold('air-quality');
    else if (!on && releaseClock) {
      releaseClock();
      releaseClock = null;
    }
    const key = JSON.stringify(coverage());
    if (key === coverageKey) return;
    coverageKey = key;
    worldClock.coverageChanged();
  };
  const ago = (ms) => {
    const minutes = Math.max(0, Math.floor((Date.now() - ms) / 60_000));
    if (minutes < 1) return t('just now');
    if (minutes < 60) return t('{minutes}m ago', { minutes });
    if (minutes < 48 * 60)
      return t('{hours}h ago', { hours: Math.floor(minutes / 60) });
    return t('{days}d ago', { days: Math.floor(minutes / 1440) });
  };
  const fieldMode = () => pollutant !== 'aqhi';

  const sample = (id, lon, lat) => {
    if (!stepData || !manifest) return null;
    const scale = manifest.scale[id];
    const wide = sampleRegion(
      manifest.global,
      stepData.global[id],
      scale,
      lon,
      lat,
    );
    if (europeDetail && stepData.europe) {
      const fine = sampleRegion(
        manifest.europe,
        stepData.europe[id],
        scale,
        lon,
        lat,
      );
      if (fine !== null) {
        if (wide === null) return fine;
        return wide + (fine - wide) * europeWeight(manifest.europe, lon, lat);
      }
    }
    return wide;
  };

  const viewCentre = () => {
    if (!viewer) return null;
    const canvas = canvasOf(viewer);
    const point =
      canvas &&
      findQuery(viewer)?.pickEllipsoid(
        canvas.clientWidth / 2,
        canvas.clientHeight / 2,
      );
    return point ? toLonLatH(point) : null;
  };

  function fieldImages() {
    const id = pollutant;
    const scale = manifest.scale[id];
    const width = 900;
    const height = 450;
    // Where Europe is drawn the two images cross-fade over the blend band, so
    // they never stack: Europe's opacity is scaled by its share w, and the
    // global image under it by (1 - w) / (1 - w * alpha), which makes the two
    // together as opaque as one image.
    const blend = europeDetail && stepData.europe ? manifest.europe : null;
    const images = [
      {
        name: 'global',
        rectangle: { west: -180, south: -90, east: 180, north: 90 },
        canvas: canvasFor(
          width,
          height,
          (x, y) =>
            sampleRegion(
              manifest.global,
              stepData.global[id],
              scale,
              -180 + ((x + 0.5) / width) * 360,
              90 - ((y + 0.5) / height) * 180,
            ),
          id,
          blend &&
            ((x, y, alpha) => {
              const w = europeWeight(
                blend,
                -180 + ((x + 0.5) / width) * 360,
                90 - ((y + 0.5) / height) * 180,
              );
              return w > 0 ? ((1 - w) * alpha) / (1 - w * alpha) : alpha;
            }),
        ),
      },
    ];
    if (europeDetail && stepData.europe) {
      const region = manifest.europe;
      const values = stepData.europe[id];
      images.push({
        name: 'europe',
        rectangle: region.rectangle,
        canvas: canvasFor(
          region.width,
          region.height,
          (x, y) => {
            const raw = values[y * region.width + x];
            if (raw === 65535) return null;
            const fine = raw / scale;
            const lon = region.lon0 + x * region.step;
            const lat = region.lat0 - y * region.step;
            const w = europeWeight(region, lon, lat);
            if (w >= 1) return fine;
            const wide = sampleRegion(
              manifest.global,
              stepData.global[id],
              scale,
              lon,
              lat,
            );
            return wide === null ? fine : wide + (fine - wide) * w;
          },
          id,
          (x, y, alpha) =>
            alpha *
            europeWeight(
              region,
              region.lon0 + x * region.step,
              region.lat0 - y * region.step,
            ),
        ),
      });
    }
    return images;
  }

  /** Degrees of latitude that CLUSTER_PX spans at the view centre. */
  function clusterCellDeg() {
    const canvas = canvasOf(viewer);
    const query = findQuery(viewer);
    if (!canvas || !query) return null;
    const x = canvas.clientWidth / 2;
    const y = canvas.clientHeight / 2;
    const here = query.pickEllipsoid(x, y);
    const side = query.pickEllipsoid(x + CLUSTER_PX, y);
    if (!here || !side) return 6;
    const a = toLonLatH(here);
    const b = toLonLatH(side);
    const cos = Math.max(0.05, Math.cos((a.lat * Math.PI) / 180));
    return Math.max(
      1e-4,
      Math.hypot((((b.lon - a.lon + 540) % 360) - 180) * cos, b.lat - a.lat),
    );
  }

  /**
   * Stations that would overlap on screen, as groups: ground cells about
   * CLUSTER_PX wide, then neighbouring cells whose centres are still closer
   * than that are joined. A group's value is the mean of its members'.
   */
  function groupStations(list, cell) {
    const cells = new Map();
    const keyAt = (lat, lon) => {
      const row = Math.floor(lat / cell);
      const cos = Math.max(
        0.05,
        Math.cos(((row + 0.5) * cell * Math.PI) / 180),
      );
      return `${row}:${Math.floor((lon * cos) / cell)}`;
    };
    for (const station of list) {
      if (station.id === selectedId) continue;
      const key = keyAt(station.la, station.lo);
      let group = cells.get(key);
      if (!group) {
        group = { key, members: [], la: 0, lo: 0, sum: 0 };
        cells.set(key, group);
      }
      group.members.push(station);
      group.la += station.la;
      group.lo += station.lo;
      group.sum += station.v[pollutant];
    }
    const groups = [...cells.values()].sort(
      (a, b) => b.members.length - a.members.length,
    );
    const out = [];
    for (const group of groups) {
      if (group.gone) continue;
      let n = group.members.length;
      const lat = group.la / n;
      const lon = group.lo / n;
      const cos = Math.max(0.05, Math.cos((lat * Math.PI) / 180));
      for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          const other = cells.get(
            keyAt(lat + dr * cell, lon + (dc * cell) / cos),
          );
          if (!other || other === group || other.gone) continue;
          const m = other.members.length;
          const apart = Math.hypot(
            (other.lo / m - lon) * cos,
            other.la / m - lat,
          );
          if (apart > cell * 0.75) continue;
          other.gone = true;
          group.members.push(...other.members);
          group.la += other.la;
          group.lo += other.lo;
          group.sum += other.sum;
        }
      n = group.members.length;
      out.push({
        members: group.members,
        lat: group.la / n,
        lon: group.lo / n,
        mean: group.sum / n,
      });
    }
    return out;
  }

  function drawStations() {
    if (!points) return;
    shown =
      enabled && fieldMode() && stationsOn && isNow()
        ? stations.filter((station) => Number.isFinite(station.v[pollutant]))
        : [];
    drawn = [];
    const dot = (station) => {
      const selected = station.id === selectedId;
      const px = selected ? 13 : 7;
      drawn.push({ lon: station.lo, lat: station.la, px, station });
      return {
        id: `aq-station:${station.id}`,
        pos: { lon: station.lo, lat: station.la },
        height: 'clampGround',
        pixelSize: px,
        color:
          bandOf(pollutant, station.v[pollutant])?.color ??
          AIR_QUALITY_UNKNOWN_COLOR,
        outlineColor: selected ? [1, 1, 1, 1] : [0.03, 0.06, 0.09, 0.9],
        outlineWidth: selected ? 3 : 1,
        disableDepthTest: 2500,
      };
    };
    const items = [];
    const cell = shown.length ? clusterCellDeg() : null;
    for (const group of cell ? groupStations(shown, cell) : []) {
      if (group.members.length === 1) {
        items.push(dot(group.members[0]));
        continue;
      }
      // One bubble for the group: its colour is the band of the members'
      // mean, its size grows with their number.
      const px = Math.round(12 + 6 * Math.log10(group.members.length));
      drawn.push({ lon: group.lon, lat: group.lat, px, group });
      items.push({
        id: `aq-group:${group.members[0].id}:${group.members.length}`,
        pos: { lon: group.lon, lat: group.lat },
        height: 'clampGround',
        pixelSize: px,
        color:
          bandOf(pollutant, group.mean)?.color ?? AIR_QUALITY_UNKNOWN_COLOR,
        outlineColor: [1, 1, 1, 0.85],
        outlineWidth: 1.5,
        disableDepthTest: 2500,
      });
    }
    const selected = shown.find((station) => station.id === selectedId);
    if (selected) items.push(dot(selected));
    points.set(items);
    points.show = items.length > 0;
  }

  function apply() {
    syncClock();
    const drawField = enabled && fieldMode();
    if (!drawField) {
      field?.remove();
      drawStations();
      findFrame(viewer)?.requestRender?.('air-quality');
      // With AQHI on the map the model still loads: the card's rows read it.
      if (!enabled) return;
    }
    if (!manifest) {
      if (booting) return;
      booting = true;
      Promise.all([
        fetchJson(`${BASE}/manifest.json`),
        fetchJson(`${BASE}/stations.json`).catch(() => null),
      ])
        .then(([nextManifest, snapshot]) => {
          manifest = nextManifest;
          stations = snapshot?.stations ?? [];
          // The index of each station, from whatever it measures.
          for (const station of stations) {
            const index = usAqi(station.v);
            if (index !== null) station.v.aqi = index;
          }
          stationsMeta = snapshot
            ? { generated: snapshot.generated, counts: snapshot.counts }
            : null;
          loadError = null;
        })
        .catch((error) => {
          loadError = error?.message || 'Model field unavailable';
        })
        .finally(() => {
          booting = false;
          if (manifest) apply();
          notify();
        });
      return;
    }
    const wanted = step();
    if (stepData?.step !== wanted) {
      if (stepLoading === wanted) return;
      stepLoading = wanted;
      loadStep(manifest, wanted)
        .then((data) => {
          if (stepLoading !== wanted) return;
          stepData = data;
          loadError = null;
        })
        .catch((error) => {
          if (stepLoading === wanted)
            loadError = error?.message || 'Model field unavailable';
        })
        .finally(() => {
          if (stepLoading !== wanted) return;
          stepLoading = null;
          if (stepData?.step === wanted) apply();
          notify();
        });
      return;
    }
    if (!drawField) return;
    field.show(
      fieldImages(),
      `${wanted}|${pollutant}|${europeDetail && Boolean(stepData.europe)}`,
    );
    drawStations();
    findFrame(viewer)?.requestRender?.('air-quality');
  }

  /** The drawn station or group under a canvas position (a few px of slack). */
  function itemAt(x, y) {
    const query = findQuery(viewer);
    const hit = query?.pickEllipsoid(x, y);
    const side = query?.pickEllipsoid(x + 10, y);
    if (!hit) return null;
    const a = toLonLatH(hit);
    const b = side ? toLonLatH(side) : null;
    const cos = Math.max(0.05, Math.cos((a.lat * Math.PI) / 180));
    const reach = b
      ? Math.max(0.01, Math.hypot((b.lon - a.lon) * cos, b.lat - a.lat))
      : 0.3;
    // `reach` is 10 px in degrees; an item is hit within its radius + 6 px.
    let best = null;
    let bestScore = 1;
    for (const item of drawn) {
      const dLon = (((item.lon - a.lon + 540) % 360) - 180) * cos;
      const score =
        Math.hypot(dLon, item.lat - a.lat) / ((reach * (item.px / 2 + 6)) / 10);
      if (score < bestScore) {
        best = item;
        bestScore = score;
      }
    }
    return best;
  }

  /** Fly to where a group's stations come apart. */
  function openGroup(group) {
    let west = Infinity;
    let east = -Infinity;
    let south = Infinity;
    let north = -Infinity;
    for (const station of group.members) {
      west = Math.min(west, station.lo);
      east = Math.max(east, station.lo);
      south = Math.min(south, station.la);
      north = Math.max(north, station.la);
    }
    const padLon = Math.max(0.15, (east - west) * 0.2);
    const padLat = Math.max(0.15, (north - south) * 0.2);
    findCamera(viewer)?.flyTo(
      {
        rect: {
          west: Math.max(-180, west - padLon),
          east: Math.min(180, east + padLon),
          south: Math.max(-89, south - padLat),
          north: Math.min(89, north + padLat),
        },
      },
      { durationS: 1.4 },
    );
  }

  const controller = {
    fieldMode,
    attachShellServices(services) {
      imageryHost =
        typeof services?.imageryHost === 'function'
          ? services.imageryHost
          : null;
      if (enabled) apply();
    },
    init(nextViewer) {
      viewer = nextViewer;
      field = createFieldLayer({ getViewer: () => viewer, getHost });
      points = drawOf(viewer).points({
        id: `air-quality-stations:${++pointSets}`,
        show: false,
      });
      const offMove = findCamera(viewer)?.on('moveEnd', () => {
        if (!enabled) return;
        // The map surface may have changed (globe imagery or 3D tiles).
        if (fieldMode() && stepData) apply();
        notify();
      });
      if (typeof offMove === 'function') offs.push(offMove);
      // The forecast is on the timeline: its span, and the step under the time.
      coverageKey = null;
      offs.push(worldClock.register({ id: 'air-quality', coverage }));
      offs.push(
        worldClock.subscribe(() => {
          if (!enabled || !fieldMode() || !manifest) return;
          if (step() === (stepLoading ?? stepData?.step)) return;
          apply();
          notify();
        }),
      );
      // A click (not a drag) on a station selects it; elsewhere clears it.
      const canvas = canvasOf(viewer);
      let down = null;
      const onDown = (event) => {
        down = { x: event.clientX, y: event.clientY };
      };
      const onUp = (event) => {
        const start = down;
        down = null;
        if (!start || !enabled || !fieldMode() || !shown.length) return;
        if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4)
          return;
        const rect = canvas.getBoundingClientRect();
        const item = itemAt(
          event.clientX - rect.left,
          event.clientY - rect.top,
        );
        if (item?.group) {
          openGroup(item.group);
          return;
        }
        const nextId = item?.station?.id ?? null;
        if (nextId === selectedId) return;
        selectedId = nextId;
        drawStations();
        findFrame(viewer)?.requestRender?.('air-quality');
        notify();
      };
      canvas?.addEventListener('pointerdown', onDown);
      canvas?.addEventListener('pointerup', onUp);
      offs.push(() => {
        canvas?.removeEventListener('pointerdown', onDown);
        canvas?.removeEventListener('pointerup', onUp);
      });
    },
    enable() {
      enabled = true;
      apply();
    },
    disable() {
      enabled = false;
      apply();
    },
    destroy() {
      for (const off of offs.splice(0)) off();
      releaseClock?.();
      releaseClock = null;
      field?.remove();
      field = null;
      points?.dispose();
      points = null;
      viewer = null;
    },
    getParams() {
      return {
        pollutant,
        europe: europeDetail,
        stations: stationsOn,
        station: selectedId,
      };
    },
    /** @returns {boolean} false when nothing in `params` was understood. */
    setParams(params = {}) {
      let known = false;
      if (params.pollutant !== undefined) {
        if (
          params.pollutant !== 'aqhi' &&
          !FIELD_IDS.includes(params.pollutant)
        )
          return false;
        pollutant = params.pollutant;
        known = true;
      }
      if (params.leadHour !== undefined) {
        // Test hook only: the timeline is what moves the forecast.
        const hour = Number(params.leadHour);
        if (!manifest || !steps().includes(hour)) return false;
        if (hour === nowStep()) worldClock.goLive();
        else worldClock.seek(runMs() + hour * 3600_000);
        known = true;
      }
      if (typeof params.europe === 'boolean') {
        europeDetail = params.europe;
        known = true;
      }
      if (typeof params.stations === 'boolean') {
        stationsOn = params.stations;
        known = true;
      }
      if (params.station !== undefined) {
        selectedId = params.station === null ? null : Number(params.station);
        known = true;
      }
      if (!known) return false;
      apply();
      return true;
    },

    /**
     * The card's two groups of tiles: indices, then pollutants. Each tile
     * carries its value at a selected station or the view centre and puts
     * itself on the map when clicked.
     */
    sublists() {
      const station =
        fieldMode() && selectedId
          ? (stations.find((item) => item.id === selectedId) ?? null)
          : null;
      const spot = station
        ? { lon: station.lo, lat: station.la }
        : viewCentre();
      const ready = Boolean(stepData && manifest && spot);
      const tile = (id) => {
        const value = station
          ? station.v[id]
          : ready
            ? sample(id, spot.lon, spot.lat)
            : null;
        const band = bandOf(id, value);
        const name = specOf(id).label;
        return {
          id: `tile-${id}`,
          value: Number.isFinite(value) ? formatNumber(id, value) : '—',
          // The band in words rides beside the value, in brackets.
          note: band ? t(band.short ?? band.label) : '',
          label: name,
          title: band ? `${name} · ${t(band.label)}` : name,
          accent: band?.color ?? AIR_QUALITY_UNKNOWN_COLOR,
          active: pollutant === id,
          params: { pollutant: id },
        };
      };
      return [
        {
          id: 'index',
          title: t('Index'),
          // Where the numbers below come from: a station's instruments, or
          // the model at the middle of the view.
          subtitle: station
            ? t('measured at the station')
            : t('model at view centre'),
          tiles: [
            tile('aqi'),
            {
              id: 'tile-aqhi',
              value: t('Canada'),
              label: 'AQHI',
              title: t('Air Quality Health Index, Canada only'),
              accent: AIR_QUALITY_UNKNOWN_COLOR,
              active: pollutant === 'aqhi',
              params: { pollutant: 'aqhi' },
            },
          ],
          station,
        },
        {
          id: 'pollutants',
          title: t('Pollutants'),
          // The units live here once, not on every tile.
          subtitle: 'µg/m³ · CO mg/m³',
          tiles: POLLUTANT_IDS.map((id) => tile(id)),
        },
      ];
    },

    /** Everything the card shows while a pollutant field is on the map. */
    controls(label) {
      const id = pollutant;
      const spec = specOf(id);
      const settings = [];
      const toggles = [];
      const sublists = controller.sublists();
      const station = sublists[0].station ?? null;
      let detail = t('CAMS');
      let status = t('Loading');
      const lines = [];
      if (loadError) status = loadError;
      else if (manifest) {
        const shownMs = runMs() + step() * 3600_000;
        // One line of time: how fresh at now, else the time the field is for.
        detail = isNow()
          ? t('CAMS · updated {age}', { age: ago(runMs()) })
          : shownMs > Date.now()
            ? t('CAMS · forecast for {time}', { time: utcText(shownMs) })
            : t('CAMS · {time}', { time: utcText(shownMs) });
        status = stepLoading !== null ? t('Loading') : '';
        if (stepData && stepLoading === null && isNow() && stationsOn)
          status = t('{count} stations', {
            count: stations.filter((item) => Number.isFinite(item.v[id]))
              .length,
          });
        toggles.push({
          id: 'stations',
          label: t('STATIONS'),
          on: stationsOn,
          params: { stations: !stationsOn },
        });
      }
      // Worst measured values in view, for the pollutant on the map.
      const rect = viewer
        ? (findCamera(viewer)?.viewRectangle() ?? null)
        : null;
      const inView = shown
        .filter((item) => {
          if (!rect) return true;
          if (item.la < rect.south || item.la > rect.north) return false;
          return rect.west <= rect.east
            ? item.lo >= rect.west && item.lo <= rect.east
            : item.lo >= rect.west || item.lo <= rect.east;
        })
        .sort((a, b) => b.v[id] - a.v[id])
        .slice(0, 5);
      return {
        readout: true,
        summary: {
          label,
          coverage: t('Global'),
          detail,
          status,
          lines,
          units: spec.units,
          unitsVerbatim: true,
          settings,
          toggles,
          actions: [],
          // The selected station leads the card: its name, who measures it
          // and how old the reading is, with a close button to let it go.
          result: station
            ? {
                id: 'station',
                lead: true,
                label: station.n,
                clear: { params: { station: null } },
                lines: [
                  {
                    id: 'station-source',
                    muted: true,
                    text: t('Measured · {provider} · {age}', {
                      provider: station.p.replace(/ \(.*direct\)$/, ''),
                      age: ago(Date.parse(station.t)),
                    }),
                  },
                ],
              }
            : null,
        },
        legend: stepData ? pollutantLegend(id) : [],
        sublists,
        list: inView.length
          ? {
              title: t('HIGHEST IN VIEW'),
              ariaLabel: t('Highest measured values in view'),
              items: inView.map((item) => ({
                id: `station-${item.id}`,
                lead: formatNumber(id, item.v[id]),
                text: item.n,
                accent: bandOf(id, item.v[id])?.color,
                active: item.id === selectedId,
                params: { station: item.id },
              })),
            }
          : null,
      };
    },
    get stationsMeta() {
      return stationsMeta;
    },
  };
  return controller;
}
