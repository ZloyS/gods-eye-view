// SPIKE: headless check of the Europe seam blend and the station bubbles. Not for merge.
// Run: node scripts/proto-v4.mjs <out dir> [url]
import puppeteer from 'puppeteer';

const OUT = process.argv[2];
const URL = process.argv[3] || 'http://localhost:5191/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (name, value) =>
  console.log(`${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);

const browser = await puppeteer.launch({
  headless: 'new',
  args: [
    '--use-angle=d3d11',
    '--enable-gpu',
    '--ignore-gpu-blocklist',
    '--no-sandbox',
    '--window-size=1680,960',
  ],
  defaultViewport: { width: 1680, height: 960 },
});
const errors = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 200)}`);
  });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, {
    timeout: 120000,
  });
  await sleep(3000);
  await page.evaluate(() => {
    [...document.querySelectorAll('[role=dialog] button')]
      .find((b) => /skip/i.test(b.innerText))
      ?.click();
  });
  await sleep(1500);

  const view = (lon, lat, height) =>
    page.evaluate(
      (lon, lat, height) => {
        const g = window.__godsEyeView;
        const cam = g.viewer.camera;
        cam.setView({
          destination: cam.position.constructor.fromDegrees(lon, lat, height),
        });
        g.requestRender?.();
      },
      lon,
      lat,
      height,
    );
  const params = (p) =>
    page.evaluate(
      (p) =>
        window.__godsEyeView.dataManager.setLayerParams('air-quality', p, {
          origin: 'user',
        }),
      p,
    );
  const status = () =>
    page.evaluate(() => {
      const mod = window.__godsEyeView.dataManager.layers.get('air-quality').module;
      const rc = mod.getRowControls();
      return { params: mod.getParams(), status: rc.summary.status };
    });
  const settle = async (ms = 30000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const c = await status();
      if (c.status && !/loading/i.test(c.status)) return c;
      await sleep(500);
    }
    return status();
  };
  /** Points the layer has on the map, by kind and size. */
  const drawnPoints = () =>
    page.evaluate(() => {
      const prims = window.__godsEyeView.viewer.scene.primitives;
      const sizes = {};
      const walk = (c) => {
        for (let i = 0; i < c.length; i++) {
          const p = c.get(i);
          const name = p?.constructor?.name;
          if (name === 'PointPrimitiveCollection' && p.show !== false) {
            for (let j = 0; j < p.length; j++) {
              const s = Math.round(p.get(j).pixelSize);
              sizes[s] = (sizes[s] || 0) + 1;
            }
          } else if (name === 'PrimitiveCollection') walk(p);
        }
      };
      walk(prims);
      return sizes;
    });
  const shot = async (name) => {
    await sleep(3500);
    await page.screenshot({ path: `${OUT}/${name}.png` });
    log(`  ${name} point sizes`, await drawnPoints());
  };

  await page.evaluate(() =>
    window.__godsEyeView.dataManager.setEnabled('air-quality', true),
  );

  const card = () =>
    page.evaluate(() => {
      const mod = window.__godsEyeView.dataManager.layers.get('air-quality').module;
      const rc = mod.getRowControls();
      return {
        params: mod.getParams(),
        detail: rc.summary.detail,
        status: rc.summary.status,
        settings: (rc.summary.settings || []).map((x) => x.label),
        toggles: (rc.summary.toggles || []).map((x) => `${x.label}:${x.on}`),
        groups: (rc.sublists || []).map((g) => [`${g.title} | ${g.subtitle}`, ...g.tiles.map((i) => `${i.active ? '*' : ''}${i.value} ${i.label}`)]),
      };
    });
  const dom = () =>
    page.evaluate(() => ({
      tiles: [...document.querySelectorAll('.rail-card-tile')].map((el) => `${el.classList.contains('is-active') ? '*' : ''}${el.innerText.split(String.fromCharCode(10)).join(' ')} [${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}]`),
      heads: [...document.querySelectorAll('.rail-card-tiles h4')].map((el) => el.innerText.split(String.fromCharCode(10)).join(' | ')),
      switch: [...document.querySelectorAll('.rail-card-switch')].map((el) => el.getAttribute('aria-checked')),
      chips: document.querySelectorAll('[data-card-id="air-quality"] .rail-card-chips, .rail-card-setting').length,
    }));
  const clip = async (name) => {
    await sleep(1500);
    await page.screenshot({ path: `${OUT}/${name}.png`, clip: { x: 1230, y: 300, width: 370, height: 660 } });
  };

  await view(80, 24, 5200000);
  log('settled', await settle(60000));
  await sleep(14000);
  log('dom at view centre', await dom());
  await clip('1-card-view-centre');
  await page.evaluate(() => {
    const mod = window.__godsEyeView.dataManager.layers.get('air-quality').module;
    const second = mod.getRowControls().list?.items?.[1];
    if (second) window.__godsEyeView.dataManager.setLayerParams('air-quality', second.params, { origin: 'user' });
  });
  await sleep(3000);
  log('dom with a station', await dom());
  log('result block', await page.evaluate(() => [...document.querySelectorAll('.rail-card-result')].map((el) => el.innerText.split(String.fromCharCode(10)).join(' | '))));
  log('first block of the card', await page.evaluate(() => document.querySelector('.rail-card-result')?.previousElementSibling?.className ?? 'nothing before it'));
  await shot('2-station-selected-full');
  await clip('3-card-station');
  await page.click('.rail-card-result [data-action-id="clear"]');
  await sleep(2000);
  log('after close', (await card()).params);
} catch (error) {
  errors.push(`script: ${error.message}`);
} finally {
  log('errors', errors);
  await browser.close();
}
