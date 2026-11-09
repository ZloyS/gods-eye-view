import test from 'node:test';
import assert from 'node:assert/strict';
import * as Cesium from 'cesium';
import {
  SWATH_REDRAW_MS,
  SWATH_STEP_MS,
  SWATH_WINDOW_MS,
  clearOrbitalSwath,
  drawnSwathKm,
  syncOrbitalSwath,
} from './cockpitOrbitalSwath.js';

const START_MS = Date.UTC(2026, 10, 9, 12);

/** A Landsat-like subject on a south-south-west pass. */
const LANDSAT = Object.freeze({
  noradId: 49260,
  groundTrackDeg: 190,
  atMs: START_MS,
  sensor: Object.freeze({ label: 'OLI', narrowestSwathKm: 185 }),
});

/** Three ground-track points heading south from 30°N 97°W. */
const TRACK = [0, 1, 2].map((i) => ({
  latitude: 30 - i * 0.4,
  longitude: -97 - i * 0.05,
}));

/** The browser classes Cesium's dash material checks for, restored after. */
function installBrowserClasses(t) {
  const originals = new Map(
    [
      'HTMLCanvasElement',
      'HTMLImageElement',
      'ImageBitmap',
      'OffscreenCanvas',
    ].map((name) => [name, globalThis[name]]),
  );
  for (const name of originals.keys()) globalThis[name] ??= class {};
  // A line appearance's render state wants a WebGL context's limits.
  const width = Cesium.ContextLimits._maximumAliasedLineWidth;
  Cesium.ContextLimits._maximumAliasedLineWidth = 1;
  t.after(() => {
    Cesium.ContextLimits._maximumAliasedLineWidth = width;
    for (const [name, original] of originals) {
      if (original === undefined) delete globalThis[name];
      else globalThis[name] = original;
    }
  });
}

/** The Cockpit controller as the swath reads it, in an orbital session. */
function controller(t, track = TRACK) {
  installBrowserClasses(t);
  const windows = [];
  const primitives = new Cesium.PrimitiveCollection();
  t.after(() => primitives.destroy());
  return {
    windows,
    primitives,
    orbital: { swath: null },
    viewer: { scene: { groundPrimitives: primitives } },
    services: {
      satellitesLayer: {
        getCockpitGroundTrack(window) {
          windows.push(window);
          return typeof track === 'function' ? track(window) : track;
        },
      },
    },
  };
}

const drawn = (c) =>
  [...Array(c.primitives.length).keys()].map((i) => c.primitives.get(i));
/** Cesium has built them (it does so over a few frames in a real scene). */
const markReady = (list) =>
  list.forEach((primitive) =>
    Object.defineProperty(primitive, 'ready', { value: true }),
  );

test('a matched sensor along a ground track draws a fill and dashed edges on the ground', (t) => {
  const c = controller(t);
  syncOrbitalSwath.call(c, LANDSAT);
  assert.deepEqual(c.windows, [
    {
      fromMs: START_MS - SWATH_WINDOW_MS,
      toMs: START_MS + SWATH_WINDOW_MS,
      stepMs: SWATH_STEP_MS,
    },
  ]);
  const [fill, edges] = drawn(c);
  assert.ok(fill instanceof Cesium.GroundPrimitive);
  assert.ok(edges instanceof Cesium.GroundPolylinePrimitive);
  for (const primitive of [fill, edges]) {
    assert.equal(primitive.classificationType, Cesium.ClassificationType.BOTH);
    assert.equal(primitive.allowPicking, false, 'clicks go to the sites');
  }
  assert.equal(edges.geometryInstances.length, 2, 'left and right');
  assert.equal(
    edges.appearance.material.type,
    'PolylineDash',
    'dashed, as the HUD draws lines',
  );
  // The fill is one quad per track step between the two edges, sharing
  // their points, so fill and edges always agree.
  const [left, right] = edges.geometryInstances.map(
    (instance) => instance.geometry._positions,
  );
  assert.equal(fill.geometryInstances.length, TRACK.length - 1);
  fill.geometryInstances.forEach((instance, i) => {
    const corners = instance.geometry._polygonHierarchy.positions;
    const expected = [left[i], left[i + 1], right[i + 1], right[i]];
    assert.equal(corners.length, 4);
    corners.forEach((corner, k) =>
      assert.ok(Cesium.Cartesian3.equalsEpsilon(corner, expected[k], 0, 1e-6)),
    );
  });
});

test('nothing is drawn without the satellite time', (t) => {
  const c = controller(t);
  syncOrbitalSwath.call(c, { ...LANDSAT, atMs: null });
  assert.equal(c.windows.length, 0, 'not the wall clock instead');
  assert.equal(c.primitives.length, 0);
});

test('nothing is drawn without a sensor, a ground track, or for a SAR', () => {
  assert.equal(drawnSwathKm(LANDSAT), 185);
  assert.equal(drawnSwathKm({ ...LANDSAT, sensor: null }), null);
  assert.equal(
    drawnSwathKm({ ...LANDSAT, groundTrackDeg: null }),
    null,
    'a geostationary view has no track to run along',
  );
  assert.equal(
    drawnSwathKm({ ...LANDSAT, sensor: { ...LANDSAT.sensor, type: 'SAR' } }),
    null,
    'a SAR images to one side of nadir, not under it',
  );
  assert.equal(
    drawnSwathKm({ ...LANDSAT, sensor: { narrowestSwathKm: 0 } }),
    null,
  );
});

test('a subject with nothing to draw takes the swath away', (t) => {
  const c = controller(t);
  syncOrbitalSwath.call(c, LANDSAT);
  assert.equal(c.primitives.length, 2);
  syncOrbitalSwath.call(c, { ...LANDSAT, groundTrackDeg: null });
  assert.equal(c.primitives.length, 0);
  assert.equal(c.orbital.swath, null);
});

test('the swath is redrawn around the satellite, the old one kept until the new is built', (t) => {
  const c = controller(t);
  syncOrbitalSwath.call(c, LANDSAT);
  const first = drawn(c);
  markReady(first);
  syncOrbitalSwath.call(c, { ...LANDSAT, atMs: START_MS + 1000 });
  assert.deepEqual(drawn(c), first, 'built: shown, and no redraw yet');
  assert.equal(c.windows.length, 1);

  const later = START_MS + SWATH_REDRAW_MS;
  syncOrbitalSwath.call(c, { ...LANDSAT, atMs: later });
  assert.equal(c.windows.length, 2);
  assert.equal(c.windows[1].fromMs, later - SWATH_WINDOW_MS);
  assert.equal(c.primitives.length, 4, 'the old stays while the new builds');
  const second = drawn(c).slice(2);

  syncOrbitalSwath.call(c, { ...LANDSAT, atMs: later + 16 });
  assert.equal(c.primitives.length, 4, 'not built yet');
  markReady(second);
  syncOrbitalSwath.call(c, { ...LANDSAT, atMs: later + 32 });
  assert.deepEqual(drawn(c), second, 'then it replaces the old');
  assert.ok(first.every((primitive) => primitive.isDestroyed()));
});

test('one build at a time: a clock jump waits for it, then drops it as out of date', (t) => {
  const c = controller(t);
  syncOrbitalSwath.call(c, LANDSAT);
  const building = drawn(c);
  const jumped = START_MS - 3_600_000;
  syncOrbitalSwath.call(c, { ...LANDSAT, atMs: jumped });
  assert.equal(c.windows.length, 1, 'no second build while one is running');
  markReady(building);
  syncOrbitalSwath.call(c, { ...LANDSAT, atMs: jumped + 16 });
  assert.ok(
    building.every((primitive) => primitive.isDestroyed()),
    'built for a time the satellite has left: never shown',
  );
  assert.equal(c.windows.length, 2, 'and the next is built at once');
  assert.equal(c.windows[1].fromMs, jumped + 16 - SWATH_WINDOW_MS);
  assert.equal(c.primitives.length, 2);
});

test('a strip the satellite has left goes at once, even if no new one can be built', (t) => {
  let tracks = 1;
  const c = controller(t, () => (tracks-- > 0 ? TRACK : null));
  syncOrbitalSwath.call(c, LANDSAT);
  markReady(drawn(c));
  syncOrbitalSwath.call(c, { ...LANDSAT, atMs: START_MS + 16 });
  assert.equal(c.primitives.length, 2, 'shown');
  // Within its stretch it still lies under the track, failed redraws or not.
  syncOrbitalSwath.call(c, { ...LANDSAT, atMs: START_MS + SWATH_REDRAW_MS });
  assert.equal(c.primitives.length, 2);
  syncOrbitalSwath.call(c, { ...LANDSAT, atMs: START_MS + SWATH_WINDOW_MS });
  assert.equal(c.primitives.length, 0, 'past its end it marks nothing');
});

test('fast playback builds one strip at a time, never a queue', (t) => {
  const c = controller(t);
  // An hour a second: about a minute of satellite time a frame.
  for (let frame = 0; frame < 30; frame += 1)
    syncOrbitalSwath.call(c, { ...LANDSAT, atMs: START_MS + frame * 60_000 });
  assert.equal(c.windows.length, 1);
  assert.equal(c.primitives.length, 2);
});

test('another satellite takes the old swath away at once', (t) => {
  const c = controller(t);
  syncOrbitalSwath.call(c, LANDSAT);
  const first = drawn(c);
  markReady(first);
  syncOrbitalSwath.call(c, LANDSAT);
  syncOrbitalSwath.call(c, { ...LANDSAT, noradId: 40697 });
  assert.equal(c.windows.length, 2);
  assert.ok(first.every((primitive) => primitive.isDestroyed()));
  assert.equal(c.primitives.length, 2, 'only the new satellite');
});

test('no track asks again only at the next redraw, not every frame', (t) => {
  const c = controller(t, null);
  syncOrbitalSwath.call(c, LANDSAT);
  syncOrbitalSwath.call(c, { ...LANDSAT, atMs: START_MS + 16 });
  assert.equal(c.primitives.length, 0);
  assert.equal(c.windows.length, 1);
  syncOrbitalSwath.call(c, { ...LANDSAT, atMs: START_MS + SWATH_REDRAW_MS });
  assert.equal(c.windows.length, 2);
});

test('clearing removes the swath shown and the one building', (t) => {
  const c = controller(t);
  syncOrbitalSwath.call(c, LANDSAT);
  markReady(drawn(c));
  syncOrbitalSwath.call(c, LANDSAT);
  syncOrbitalSwath.call(c, { ...LANDSAT, atMs: START_MS + SWATH_REDRAW_MS });
  assert.equal(c.primitives.length, 4);
  const state = c.orbital;
  clearOrbitalSwath.call(c, state);
  assert.equal(c.primitives.length, 0);
  assert.equal(state.swath, null);
  clearOrbitalSwath.call(c, state);
});
