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
  log('card', await card());
  log('dom', await dom());
  await shot('1-india-aqi-full');
  await clip('2-card-aqi');
  await page.click('[data-tile-id="tile-pm25"]');
  await settle();
  await sleep(3000);
  log('after PM2.5 tile click', (await card()).params);
  log('dom', (await dom()).tiles);
  await clip('3-card-pm25');
  await page.click('.rail-card-switch');
  await sleep(2500);
  log('after switch click', { params: (await card()).params, dom: (await dom()).switch, status: (await card()).status });
  await clip('4-card-stations-off');
  await page.click('.rail-card-switch');
  await sleep(1500);
  await page.click('[data-tile-id="tile-aqhi"]');
  await sleep(4000);
  log('after AQHI tile click', await card());
  await clip('5-card-aqhi');
  await page.click('[data-tile-id="tile-aqi"]');
  await settle();
  await sleep(2500);
  log('back to AQI', (await card()).params);
} catch (error) {
  errors.push(`script: ${error.message}`);
} finally {
  log('errors', errors);
  await browser.close();
}
