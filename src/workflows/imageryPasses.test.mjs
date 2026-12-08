import assert from 'node:assert/strict';
import test from 'node:test';
import {
  IMAGERY_PASS_HOURS,
  IMAGERY_PASS_SEARCHES,
  imageryPassArgs,
  imageryPassesFits,
  summarizeImageryPasses,
} from './imageryPasses.js';

const NOW = Date.parse('2026-12-08T12:00:00Z');
const H = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
/** A satellite_passes row, closest approach `offsetH` hours from now. */
const row = (
  satellite,
  norad,
  offsetH,
  { coverage = 'swath', sun = 30 } = {},
) => ({
  satellite,
  norad,
  closest: iso(NOW + offsetH * H),
  rise: iso(NOW + offsetH * H - 300_000),
  set: iso(NOW + offsetH * H + 300_000),
  coverage,
  sun_elevation_deg: sun,
});
const data = (recent, upcoming) => ({
  recent: { total: recent.length, rows: recent },
  upcoming: { total: upcoming.length, rows: upcoming },
});

test('the last pass is the newest one Recent Imagery can show', () => {
  const { last } = summarizeImageryPasses(
    [
      data([row('SENTINEL-2B', 42063, -72)], []),
      data(
        [
          // Too dark for a picture, and only in reach: neither is shown.
          row('LANDSAT 9', 49260, -24, { sun: 2 }),
          row('LANDSAT 8', 39084, -48, { coverage: 'reach' }),
        ],
        [],
      ),
    ],
    NOW,
  );
  assert.equal(last.name, 'SENTINEL-2B');
  assert.equal(last.atMs, NOW - 72 * H);
  assert.deepEqual(last.imagery, { satellite: 'S2B', day: '2026-12-05' });
});

test('next is the soonest swath pass per family, soonest first', () => {
  const { next } = summarizeImageryPasses(
    [
      data([], [row('SENTINEL-2B', 42063, 72), row('SENTINEL-2C', 60989, 28)]),
      data([], [row('LANDSAT 9', 49260, 122)]),
    ],
    NOW,
  );
  assert.deepEqual(
    next.map((pass) => [pass.name, pass.family]),
    [
      ['SENTINEL-2C', 's2'],
      ['LANDSAT 9', 'landsat'],
    ],
  );
  assert.equal(next[0].atMs, NOW + 28 * H);
  assert.equal(next[0].untilMs, NOW + 28 * H + 300_000);
});

test('a satellite Recent Imagery cannot show is left out', () => {
  const summary = summarizeImageryPasses(
    [
      data(
        [row('LANDSAT 7', 25682, -10)],
        [row('LANDSAT 7', 25682, 10), row('LANDSAT 9', 49260, 50)],
      ),
    ],
    NOW,
  );
  assert.equal(summary.last, null);
  assert.deepEqual(
    summary.next.map((pass) => pass.name),
    ['LANDSAT 9'],
  );
  assert.deepEqual(summarizeImageryPasses([null, {}], NOW), {
    last: null,
    next: [],
  });
});

test('only areas, pins and outlined sites fit', () => {
  const positions = [
    { lat: 10, lon: 20 },
    { lat: 12, lon: 20 },
    { lat: 12, lon: 24 },
  ];
  assert.equal(
    imageryPassesFits({ kind: 'aoi', geometry: 'polygon', positions }),
    true,
  );
  assert.equal(
    imageryPassesFits({
      kind: 'aoi',
      geometry: 'point',
      positions: [positions[0]],
    }),
    true,
  );
  assert.equal(
    imageryPassesFits({ kind: 'aoi', geometry: 'line', positions }),
    false,
  );
  const site = {
    kind: 'entity',
    layer: 'military-installations',
    id: 'x',
    position: { lat: 11, lon: 22 },
  };
  assert.equal(
    imageryPassesFits({
      ...site,
      bounds: { west: 20, south: 10, east: 24, north: 12 },
    }),
    true,
  );
  assert.equal(imageryPassesFits(site), false);
  assert.equal(imageryPassesFits(null), false);
});

test('args search ten days each way over the outline, for both families', () => {
  assert.equal(IMAGERY_PASS_HOURS, 240);
  assert.deepEqual(IMAGERY_PASS_SEARCHES, ['SENTINEL-2', 'LANDSAT']);
  const args = imageryPassArgs(
    {
      kind: 'aoi',
      geometry: 'polygon',
      positions: [
        { lat: 10, lon: 20 },
        { lat: 12, lon: 20 },
        { lat: 12, lon: 24 },
      ],
      outline: {
        type: 'Polygon',
        coordinates: [
          [
            [20, 10],
            [20, 12],
            [24, 12],
            [20, 10],
          ],
        ],
      },
    },
    'LANDSAT',
  );
  assert.equal(args.satellite, 'LANDSAT');
  assert.equal(args.category, 'imaging');
  assert.equal(args.show, 'imaging');
  assert.equal(args.hours_ahead, 240);
  assert.equal(args.hours_back, 240);
  assert.ok(args.area.length >= 3, JSON.stringify(args.area));
});

test('a site over ±180° or larger than the search allows still gives valid args', () => {
  const across = imageryPassArgs(
    {
      kind: 'entity',
      layer: 'military-installations',
      id: 'x',
      position: { lat: -17, lon: 180 },
      bounds: { west: 179.5, south: -17.5, east: -179.5, north: -16.5 },
    },
    'SENTINEL-2',
  );
  assert.ok(
    across.area.every((point) => point.every(Number.isFinite)),
    JSON.stringify(across.area),
  );
  assert.ok(across.radius_km < 200, String(across.radius_km));
  const huge = imageryPassArgs(
    {
      kind: 'entity',
      layer: 'fire-perimeters',
      id: 'y',
      position: { lat: 50, lon: 0 },
      bounds: { west: -20, south: 35, east: 20, north: 65 },
    },
    'SENTINEL-2',
  );
  assert.ok(huge.radius_km <= 1000, String(huge.radius_km));
});
