// src/data/placeBelow.test.mjs — what the ground track is over, offline:
// country on land, the smallest named sea, else the ocean; and the tracker
// that keeps it current without a lookup per frame.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLACE_LOOKUP_MIN_MOVE_KM,
  PLACE_LOOKUP_MIN_MS,
  createPlaceTracker,
  placeBelow,
} from './placeBelow.js';

test('over land the place is the country, with its ISO code', async () => {
  assert.deepEqual(await placeBelow(48.85, 2.35), {
    kind: 'country',
    name: 'France',
    countryCode: 'FR',
  });
  // Across the antimeridian, and with a wrapped longitude.
  assert.equal((await placeBelow(66, -175)).countryCode, 'RU');
  assert.equal((await placeBelow(-17.8, 178)).countryCode, 'FJ');
  assert.equal((await placeBelow(48.85, 362.35)).countryCode, 'FR');
});

test('at sea the smallest named sea wins over its ocean', async () => {
  assert.deepEqual(await placeBelow(42, 51), {
    kind: 'sea',
    name: 'Caspian Sea',
    countryCode: null,
  });
  assert.equal((await placeBelow(15, 88)).name, 'Bay of Bengal');
  assert.equal((await placeBelow(35, 18)).name, 'Mediterranean Sea');
});

test('open water far from any sea is the ocean', async () => {
  assert.deepEqual(await placeBelow(0, -150), {
    kind: 'ocean',
    name: 'South Pacific Ocean',
    countryCode: null,
  });
  assert.equal((await placeBelow(40, 179.9)).name, 'North Pacific Ocean');
  assert.equal((await placeBelow(40, -179.9)).name, 'North Pacific Ocean');
  assert.equal((await placeBelow(40, -40)).name, 'North Atlantic Ocean');
});

test('an invalid point has no place', async () => {
  assert.equal(await placeBelow(Number.NaN, 0), null);
  assert.equal(await placeBelow(91, 0), null);
});

/** A lookup whose answers the test releases by hand. */
function manualLookup() {
  const calls = [];
  const lookup = (lat, lon) =>
    new Promise((resolve) => calls.push({ lat, lon, resolve }));
  return { calls, lookup };
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test('the tracker looks up again only after both time and distance', async () => {
  const { calls, lookup } = manualLookup();
  const places = [];
  const tracker = createPlaceTracker({
    lookup,
    onPlace: (place) => places.push(place),
  });
  assert.equal(tracker.update(0, 0, 1000), true, 'the first point');
  await flush();
  assert.equal(tracker.update(5, 5, 1100), false, 'one lookup at a time');
  calls[0].resolve({ kind: 'ocean', name: 'A' });
  await flush();
  assert.deepEqual(places, [{ kind: 'ocean', name: 'A' }]);
  // Far enough, but too soon.
  assert.equal(tracker.update(5, 5, 1000 + PLACE_LOOKUP_MIN_MS - 1), false);
  // Long enough, but barely moved (a geostationary satellite).
  assert.equal(tracker.update(0.01, 0, 1000 + PLACE_LOOKUP_MIN_MS * 5), false);
  // Both: a low orbit ~2.6 s on.
  const movedDeg = (PLACE_LOOKUP_MIN_MOVE_KM + 1) / 111.2;
  assert.equal(
    tracker.update(movedDeg, 0, 1000 + PLACE_LOOKUP_MIN_MS * 5),
    true,
  );
  await flush();
  calls[1].resolve(null);
  await flush();
  assert.deepEqual(places.at(-1), null, 'nothing named there is reported');
});

test('a lookup that lands after reset is dropped', async () => {
  const { calls, lookup } = manualLookup();
  const places = [];
  const tracker = createPlaceTracker({
    lookup,
    onPlace: (place) => places.push(place),
  });
  tracker.update(0, 0, 0);
  await flush();
  tracker.reset();
  // A new session looks up at once.
  assert.equal(tracker.update(10, 10, 1), true);
  await flush();
  calls[0].resolve({ name: 'stale' });
  calls[1].resolve({ name: 'fresh' });
  await flush();
  assert.deepEqual(places, [{ name: 'fresh' }]);
});

test('a failed lookup frees the tracker for the next point', async () => {
  let fail = true;
  const places = [];
  const tracker = createPlaceTracker({
    lookup: async () => {
      if (fail) throw new Error('pack failed');
      return { name: 'ok' };
    },
    onPlace: (place) => places.push(place),
    minIntervalMs: 0,
    minMoveKm: 0,
  });
  tracker.update(0, 0, 0);
  await flush();
  assert.deepEqual(places, []);
  fail = false;
  assert.equal(tracker.update(0, 0, 1), true);
  await flush();
  assert.deepEqual(places, [{ name: 'ok' }]);
});
