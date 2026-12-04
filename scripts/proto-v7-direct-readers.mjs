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

  await view(10, 49, 2600000);
  log('europe', await settle(60000));
  await sleep(14000);
  await shot('1-europe-2600km-pm25');
  await params({ pollutant: 'no2' });
  await settle();
  await view(9.6, 45.6, 420000);
  await sleep(14000);
  await shot('2-lombardia-420km-no2');
  await params({ pollutant: 'pm25' });
  await settle();
  await view(14.6, 40.9, 330000);
  await sleep(14000);
  await shot('3-campania-330km-pm25');
  await view(15.5, 49.8, 700000);
  await sleep(14000);
  await shot('4-czechia-700km-pm25');
  await view(25, 63, 2000000);
  await sleep(14000);
  await shot('5-finland-2000km-pm25');
  await view(147, -30, 4200000);
  await sleep(14000);
  await shot('6-east-australia-4200km-pm25');
  await view(151.0, -33.8, 260000);
  await sleep(14000);
  await shot('7-sydney-260km-pm25');
  await view(103.82, 1.35, 160000);
  await sleep(14000);
  await shot('8-singapore-160km-pm25');
  await view(175.0, -41.2, 260000);
  await sleep(14000);
  await shot('9-wellington-260km-pm25');
} catch (error) {
  errors.push(`script: ${error.message}`);
} finally {
  log('errors', errors);
  await browser.close();
}
