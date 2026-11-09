/**
 * The ridden satellite's imaging swath, drawn on the ground in the orbital
 * view: a strip as wide as its sensor's narrowest swath along its ground
 * track, from SWATH_WINDOW_MS behind the satellite to as far ahead, with
 * dashed edges. Only for a satellite matched to a sensor that images under
 * nadir along a track: not a geostationary one (no ground track) or a SAR
 * (it images to one side). Bound to the Cockpit controller like the orbital
 * view itself.
 */
import * as Cesium from 'cesium';
import { swathEdges, swathQuads } from '../cockpitOrbital.js';

/**
 * How far behind and ahead of the satellite the swath is drawn, ms. A low
 * orbit covers about 3,300 km of ground in 8 minutes, as far as a view
 * tilted 45° along the track sees toward the Earth's limb.
 */
export const SWATH_WINDOW_MS = 480_000;

/** Ground-track points along it, ms apart: about 40 km in a low orbit. */
export const SWATH_STEP_MS = 6_000;

/**
 * Redrawn around the satellite every this much of its time, long before
 * either end of the strip comes into view.
 */
export const SWATH_REDRAW_MS = 30_000;

const SWATH_COLOR = Cesium.Color.fromCssColorString('#00dcff');
const FILL_ALPHA = 0.16;
const EDGE_ALPHA = 0.85;
const EDGE_WIDTH_PX = 2;
const EDGE_DASH_PX = 16;

/** The swath to draw for a subject, km, or null when none is drawn. */
export function drawnSwathKm(info) {
  const swathKm = info?.sensor?.narrowestSwathKm;
  if (!Number.isFinite(swathKm) || swathKm <= 0) return null;
  if (!Number.isFinite(info.groundTrackDeg)) return null;
  if (info.sensor.type === 'SAR') return null;
  return swathKm;
}

const toCartesians = (points) =>
  points.map((point) => Cesium.Cartesian3.fromDegrees(point.lon, point.lat));

/** The fill along the track and its two dashed edges, both on the ground. */
function swathPrimitives(track, swathKm) {
  const edges = swathEdges(track, swathKm);
  if (!edges) return null;
  // One quad per track step, not one polygon: a single long, thin polygon
  // triangulates into hundreds of thousands of triangles, and fails outright
  // near a pole.
  const quads = swathQuads(edges);
  if (quads.length === 0) return null;
  const color = Cesium.ColorGeometryInstanceAttribute.fromColor(
    SWATH_COLOR.withAlpha(FILL_ALPHA),
  );
  const fill = new Cesium.GroundPrimitive({
    geometryInstances: quads.map(
      (quad) =>
        new Cesium.GeometryInstance({
          geometry: new Cesium.PolygonGeometry({
            polygonHierarchy: new Cesium.PolygonHierarchy(toCartesians(quad)),
            vertexFormat: Cesium.PerInstanceColorAppearance.FLAT_VERTEX_FORMAT,
          }),
          attributes: { color },
        }),
    ),
    appearance: new Cesium.PerInstanceColorAppearance({
      flat: true,
      translucent: true,
    }),
    classificationType: Cesium.ClassificationType.BOTH,
    allowPicking: false,
  });
  const edge = (points) =>
    new Cesium.GeometryInstance({
      geometry: new Cesium.GroundPolylineGeometry({
        positions: toCartesians(points),
        width: EDGE_WIDTH_PX,
      }),
    });
  const outline = new Cesium.GroundPolylinePrimitive({
    geometryInstances: [edge(edges.left), edge(edges.right)],
    appearance: new Cesium.PolylineMaterialAppearance({
      material: Cesium.Material.fromType('PolylineDash', {
        color: SWATH_COLOR.withAlpha(EDGE_ALPHA),
        dashLength: EDGE_DASH_PX,
      }),
    }),
    classificationType: Cesium.ClassificationType.BOTH,
    allowPicking: false,
  });
  return [fill, outline];
}

function removeAll(primitives, list) {
  for (const primitive of list ?? [])
    if (primitives.contains(primitive)) primitives.remove(primitive);
}

/**
 * Keep the swath drawn for the ridden satellite, each frame. A strip is
 * built around the satellite's time every SWATH_REDRAW_MS of it, one build
 * at a time; once built it replaces the strip shown, unless the satellite
 * has meanwhile left the stretch it covers (a played-back clock running
 * fast), when it is dropped. A strip the satellite has left is taken away
 * whatever happens to the next build, so the ground drawn is always under
 * the satellite's track. Nothing is drawn without the satellite's own time,
 * and the satellite or its sensor changing takes the strip away at once.
 * @param {object} info The orbital subject this frame.
 */
export function syncOrbitalSwath(info) {
  const state = this.orbital;
  const primitives = this.viewer.scene?.groundPrimitives;
  if (!state || !primitives) return;
  const swathKm = drawnSwathKm(info);
  const atMs = info?.atMs;
  const key =
    swathKm === null || !Number.isFinite(atMs)
      ? null
      : `${info.noradId}:${swathKm}`;
  if (state.swath && state.swath.key !== key)
    clearOrbitalSwath.call(this, state);
  if (key === null) return;
  state.swath ??= {
    key,
    shown: [],
    shownAtMs: null,
    building: null,
    buildingAtMs: null,
    triedAtMs: null,
  };
  const swath = state.swath;
  const covers = (centreMs) =>
    centreMs !== null && Math.abs(atMs - centreMs) < SWATH_WINDOW_MS;
  if (swath.building?.every((primitive) => primitive.ready)) {
    if (covers(swath.buildingAtMs)) {
      removeAll(primitives, swath.shown);
      swath.shown = swath.building;
      swath.shownAtMs = swath.buildingAtMs;
    } else {
      removeAll(primitives, swath.building);
    }
    swath.building = null;
    swath.buildingAtMs = null;
  }
  if (swath.shown.length > 0 && !covers(swath.shownAtMs)) {
    removeAll(primitives, swath.shown);
    swath.shown = [];
    swath.shownAtMs = null;
  }
  if (swath.building) return;
  // Tried once per redraw interval, whatever the outcome.
  if (
    swath.triedAtMs !== null &&
    Math.abs(atMs - swath.triedAtMs) < SWATH_REDRAW_MS
  )
    return;
  swath.triedAtMs = atMs;
  const track = this.services.satellitesLayer?.getCockpitGroundTrack?.({
    fromMs: atMs - SWATH_WINDOW_MS,
    toMs: atMs + SWATH_WINDOW_MS,
    stepMs: SWATH_STEP_MS,
  });
  if (!Array.isArray(track) || track.length < 2) return;
  let built;
  try {
    built = swathPrimitives(
      track.map((point) => ({ lat: point.latitude, lon: point.longitude })),
      swathKm,
    );
  } catch {
    return;
  }
  if (!built) return;
  for (const primitive of built) primitives.add(primitive);
  swath.building = built;
  swath.buildingAtMs = atMs;
}

/**
 * Remove the swath from the ground, the strip shown and any being built.
 * @param {object} [state] The orbital session; the current one by default.
 */
export function clearOrbitalSwath(state = this.orbital) {
  const swath = state?.swath;
  if (!swath) return;
  const primitives = this.viewer.scene?.groundPrimitives;
  if (primitives) {
    removeAll(primitives, swath.shown);
    removeAll(primitives, swath.building);
  }
  state.swath = null;
}
