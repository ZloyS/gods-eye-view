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
        legend: (rc.legend || []).map((x) => `${x.label}:${x.color}`).join(' '),
        sublists: (rc.sublists || []).map((g) => [g.title, ...g.list.items.map((i) => `${i.active ? '*' : ''}${i.lead}: ${i.text}`)]),
        list: rc.list && [rc.list.title, ...rc.list.items.slice(0, 5).map((i) => `${i.lead} ${i.text}`)],
      };
    });

  await view(10, 49, 2600000);
  log('settled', await settle(60000));
  await sleep(12000);
  log('card pm25', await card());
  await shot('1-europe-pm25-card');
  await params({ pollutant: 'aqi' });
  await settle();
  await sleep(6000);
  log('card aqi', await card());
  await shot('2-europe-aqi');
  await view(80, 24, 5200000);
  await sleep(15000);
  log('card aqi india', await card());
  await shot('3-india-aqi');
  await view(-95, 40, 7500000);
  await sleep(15000);
  log('card aqi north america', await card());
  await shot('4-north-america-aqi');
  await view(20, 15, 19000000);
  await sleep(15000);
  await shot('5-world-aqi');
  await params({ pollutant: 'aqhi' });
  await sleep(3000);
  await view(-95, 55, 6500000);
  await sleep(12000);
  log('card aqhi', await card());
  await shot('6-canada-aqhi');
  await params({ pollutant: 'no2' });
  await settle();
  await sleep(5000);
  log('card no2 after aqhi', await card());
} catch (error) {
  errors.push(`script: ${error.message}`);
} finally {
  log('errors', errors);
  await browser.close();
}
