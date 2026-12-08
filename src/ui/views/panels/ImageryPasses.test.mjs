// src/ui/views/panels/ImageryPasses.test.mjs — a site's or drawn shape's
// card: when Sentinel-2 or Landsat last flew over it and when they next will.
import '../../../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp, h, nextTick } from 'vue';
import { createPinia } from 'pinia';
import { useImageryPassesStore } from '../../stores/imageryPasses.js';
import ImageryPasses from './ImageryPasses.vue';

const H = 3_600_000;
const SITE = {
  title: 'Site a',
  outline: { west: 20, south: 10, east: 24, north: 12 },
  identity: { layerId: 'military-installations', id: 'a', lat: 11, lon: 22 },
};
const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
};
const $ = (selector) => document.querySelector(selector);

function mounted(t, owner) {
  document.body.replaceChildren();
  const pinia = createPinia();
  const store = useImageryPassesStore(pinia);
  const token = store.connect(owner);
  const app = createApp({ render: () => h(ImageryPasses, { card: SITE }) }).use(pinia);
  app.mount(document.body.appendChild(document.createElement('div')));
  t.after(() => {
    app.unmount();
    store.detach(token);
  });
}

test('the card says when Sentinel-2 or Landsat last flew over and when they next will', async (t) => {
  const now = Date.now();
  const shown = [];
  let answer;
  mounted(t, {
    load: () => new Promise((resolve) => (answer = resolve)).then(() => ({
      last: {
        name: 'SENTINEL-2B',
        atMs: now - 72 * H,
        imagery: { satellite: 'S2B', day: '2026-12-05' },
      },
      next: [
        { name: 'SENTINEL-2C', family: 's2', atMs: now + 28 * H + 60_000, untilMs: now + 28 * H + 360_000 },
        { name: 'LANDSAT 9', family: 'landsat', atMs: now + 122 * H + 60_000, untilMs: now + 122 * H + 360_000 },
      ],
    })),
    show: (card, pick) => {
      shown.push([card.identity.id, pick]);
      return true;
    },
  });
  await nextTick();
  assert.equal($('.imagery-passes').textContent.trim(), 'Working out passes…');
  answer();
  await settle();
  assert.equal($('.imagery-passes__last-text').textContent, 'SENTINEL-2B flew over 3 d ago');
  // A narrow card wraps between passes, never inside one ("5 d 2 / h").
  const nb = (text) => text.replace(/ /g, ' ');
  assert.equal(
    $('.imagery-passes__next').textContent,
    `Next: ${nb('SENTINEL-2C in 1 d 4 h')} · ${nb('LANDSAT 9 in 5 d 2 h')}`,
  );
  $('[data-imagery-pass-image]').click();
  assert.deepEqual(shown, [['a', { satellite: 'S2B', day: '2026-12-05' }]]);
});

test('no pass within ten days says so; with no last pass there is no Image', async (t) => {
  mounted(t, { load: async () => ({ last: null, next: [] }) });
  await settle();
  assert.equal($('.imagery-passes').textContent.trim(), 'No Sentinel-2 or Landsat pass within 10 days');
  assert.equal($('[data-imagery-pass-image]'), null);
});

test('a failed search says passes are unavailable; a place that does not fit shows nothing', async (t) => {
  mounted(t, {
    load: async () => {
      throw new Error('catalog down');
    },
  });
  await settle();
  assert.equal($('.imagery-passes').textContent.trim(), 'Passes unavailable');
  document.body.replaceChildren();
  mounted(t, { load: async () => null });
  await settle();
  assert.equal($('.imagery-passes'), null);
});
