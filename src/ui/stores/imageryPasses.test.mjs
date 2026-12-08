import assert from 'node:assert/strict';
import test from 'node:test';
import { createPinia, setActivePinia } from 'pinia';
import { useImageryPassesStore } from './imageryPasses.js';

const NOW = Date.parse('2026-12-08T12:00:00Z');
const H = 3_600_000;
const site = (id, outline = { west: 20, south: 10, east: 24, north: 12 }) => ({
  title: `Site ${id}`,
  outline,
  identity: { layerId: 'military-installations', id, lat: 11, lon: 22 },
});
const summary = (name, untilMs = NOW + 30 * H) => ({
  last: null,
  next: [{ name, family: 's2', atMs: untilMs - 300_000, untilMs }],
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
/** A load whose answers the test hands out, one per call, in any order. */
function deferredLoads() {
  const calls = [];
  const load = (card, signal) =>
    new Promise((resolve, reject) =>
      calls.push({ card, signal, resolve, reject }),
    );
  return { calls, load };
}
function store() {
  setActivePinia(createPinia());
  return useImageryPassesStore();
}

test('a card asks once; the same card again uses the answer', async () => {
  const passes = store();
  const { calls, load } = deferredLoads();
  passes.connect({ load });
  passes.request(site('a'), NOW);
  assert.equal(passes.entry(site('a')).status, 'loading');
  passes.request(site('a'), NOW);
  assert.equal(calls.length, 1, 'one load while it is asked');
  calls[0].resolve(summary('SENTINEL-2C'));
  await settle();
  passes.request(site('a'), NOW + 60_000);
  assert.equal(calls.length, 1, 'and none once answered');
  assert.equal(passes.entry(site('a')).status, 'ready');
  assert.equal(passes.entry(site('a')).summary.next[0].name, 'SENTINEL-2C');
});

test('a later card’s answer is not shown on it when the first answer comes late', async () => {
  const passes = store();
  const { calls, load } = deferredLoads();
  passes.connect({ load });
  passes.request(site('a'), NOW);
  passes.request(site('b'), NOW);
  assert.equal(calls[0].signal.aborted, true, 'the first card’s search stops');
  calls[1].resolve(summary('LANDSAT 9'));
  calls[0].resolve(summary('SENTINEL-2C'));
  await settle();
  assert.equal(passes.entry(site('b')).summary.next[0].name, 'LANDSAT 9');
  assert.equal(passes.entry(site('a')), null, 'asked again when it shows');
});

test('once the next pass is over, the card asks again and keeps its answer meanwhile', async () => {
  const passes = store();
  const { calls, load } = deferredLoads();
  passes.connect({ load });
  passes.request(site('a'), NOW);
  calls[0].resolve(summary('SENTINEL-2C', NOW + H));
  await settle();
  passes.request(site('a'), NOW + 30 * 60_000);
  assert.equal(calls.length, 1, 'still to come');
  passes.request(site('a'), NOW + 2 * H);
  assert.equal(calls.length, 2, 'over: asked again');
  const entry = passes.entry(site('a'));
  assert.equal(entry.status, 'loading');
  assert.equal(
    entry.summary.next[0].name,
    'SENTINEL-2C',
    'shown until the new answer',
  );
});

test('a failed search says unavailable; a place that does not fit says nothing', async () => {
  const passes = store();
  const { calls, load } = deferredLoads();
  passes.connect({ load });
  passes.request(site('a'), NOW);
  calls[0].reject(new Error('catalog down'));
  await settle();
  assert.equal(passes.entry(site('a')).status, 'error');
  passes.request(site('b'), NOW);
  calls[1].resolve(null);
  await settle();
  assert.equal(passes.entry(site('b')).status, 'none');
});

test('a drawn shape that changes shape asks again', async () => {
  const passes = store();
  const { calls, load } = deferredLoads();
  passes.connect({ load });
  const drawn = (areaM2) => ({
    identity: { id: 'drawn:m1', lat: 11, lon: 22 },
    place: {
      drawn: {
        markId: 'm1',
        kind: 'area',
        areaM2,
        centre: { lat: 11, lon: 22 },
      },
    },
  });
  passes.request(drawn(5e6), NOW);
  calls[0].resolve(summary('SENTINEL-2C'));
  await settle();
  passes.request(drawn(5e6), NOW);
  assert.equal(calls.length, 1);
  passes.request(drawn(8e6), NOW);
  assert.equal(calls.length, 2, 'a new outline is a new place');
});

test('with no owner connected, nothing is asked and nothing shows', () => {
  const passes = store();
  passes.request(site('a'), NOW);
  assert.equal(passes.entry(site('a')), null);
  assert.equal(
    passes.show(site('a'), { satellite: 'S2B', day: '2026-12-05' }),
    false,
  );
});
