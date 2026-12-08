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
/** A pass's words kept together, as the card writes them. */
const nb = (text) => text.replace(/ /g, '\u00a0');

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

test('within the hour the countdown moves each second, and a pass that is over leaves Next at once', async (t) => {
  const start = Date.parse('2026-12-08T12:00:00Z');
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: start });
  let loads = 0;
  mounted(t, {
    load: () => {
      loads += 1;
      // The search once the pass is over stays under way; the first answer shows meanwhile.
      return loads === 1
        ? Promise.resolve({
            last: null,
            next: [
              { name: 'SENTINEL-2B', family: 's2', atMs: start + 1_000, untilMs: start + 3_000 },
              { name: 'LANDSAT 9', family: 'landsat', atMs: start + 30 * 60_000, untilMs: start + 35 * 60_000 },
            ],
          })
        : new Promise(() => {});
    },
  });
  const flush = async () => {
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    await nextTick();
  };
  const second = async () => {
    t.mock.timers.tick(1_000);
    await flush();
  };
  const next = () => $('.imagery-passes__next').textContent;
  await flush();
  assert.equal(next(), `Next: ${nb('SENTINEL-2B in 0:01')} · ${nb('LANDSAT 9 in 30:00')}`);
  await second();
  assert.equal(next(), `Next: ${nb('SENTINEL-2B Up now · 0:02 left')} · ${nb('LANDSAT 9 in 29:59')}`);
  await second();
  await second();
  await second();
  assert.equal(next(), `Next: ${nb('LANDSAT 9 in 29:56')}`, 'never "1 s ago" under Next');
  assert.equal(loads, 2, 'asked again once the pass was over');
});
