// SPIKE: headless check of the air-quality colour field over Google 3D tiles. Not for merge.
// Run: node scripts/proto-3d.mjs <out dir> [url]   (the Google key only allows localhost:4173 / 5173)
import puppeteer from 'puppeteer';

const OUT = process.argv[2];
const URL = process.argv[3] || 'http://localhost:4173/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (name, value) =>
  console.log(`${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);

const browser = await puppeteer.launch({
  headless: 'new',
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox', '--window-size=1680,960'],
  defaultViewport: { width: 1680, height: 960 },
});
const errors = [];
const google = { ok: 0, bad: {} };
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 200)}`);
  });
  page.on('response', (r) => {
    if (!/tile\.googleapis\.com/.test(r.url())) return;
    if (r.status() < 400) google.ok += 1;
    else google.bad[r.status()] = (google.bad[r.status()] || 0) + 1;
  });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 120000 });
  await sleep(3000);
  await page.evaluate(() => {
    [...document.querySelectorAll('[role=dialog] button')].find((b) => /skip/i.test(b.innerText))?.click();
  });
  await sleep(4000);

  const state = () =>
    page.evaluate(() => {
      const g = window.__godsEyeView;
      const mod = g.dataManager.layers.get('air-quality').module;
      const rc = mod.getRowControls();
      const prims = g.viewer.scene.primitives;
      return {
        tileset: !!g.tileset,
        tilesetShown: g.tileset?.show ?? null,
        globeShown: g.viewer.scene.globe.show,
        imageryLayers: g.viewer.imageryLayers.length,
        primitives: prims.length,
        params: mod.getParams(),
        status: rc.summary.status,
        coverage: rc.summary.coverage,
        detail: rc.summary.detail,
      };
    });
  const view = (lon, lat, height, pitch = -90) =>
    page.evaluate(
      (lon, lat, height, pitch) => {
        const g = window.__godsEyeView;
        const cam = g.viewer.camera;
        cam.setView({
          destination: cam.position.constructor.fromDegrees(lon, lat, height),
          orientation: { heading: 0, pitch: (pitch * Math.PI) / 180, roll: 0 },
        });
        g.requestRender?.();
      },
      lon, lat, height, pitch,
    );
  const params = (p) =>
    page.evaluate((p) => window.__godsEyeView.dataManager.setLayerParams('air-quality', p, { origin: 'user' }), p);
  const shot = async (name, wait = 9000) => {
    await sleep(wait);
    await page.screenshot({ path: `${OUT}/${name}.png` });
  };

  log('0 before enabling', await state());
  await view(80, 23, 7500000);
  await shot('0-3dtiles-no-layer', 12000);
  await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('air-quality', true));
  await sleep(8000);
  log('1 pm25 south asia', await state());
  await shot('1-3dtiles-pm25-south-asia');

  await params({ pollutant: 'no2' });
  await view(9, 49, 3800000);
  await sleep(4000);
  log('2 no2 europe', await state());
  await shot('2-3dtiles-no2-europe');

  await view(-0.12, 51.3, 60000, -45);
  await sleep(4000);
  log('3 no2 london oblique 60 km', await state());
  await shot('3-3dtiles-no2-london-oblique', 14000);

  await view(-0.12, 51.48, 6000, -35);
  log('4 no2 london low 6 km', await state());
  await shot('4-3dtiles-no2-london-low', 16000);

  await params({ pollutant: 'pm25', leadHour: 48 });
  await view(116, 35, 5000000);
  await sleep(4000);
  log('5 pm25 china +48 h', await state());
  await shot('5-3dtiles-pm25-china-plus48h');

  await params({ pollutant: 'aqhi' });
  await sleep(3000);
  log('6 aqhi (field off)', await state());
  await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('air-quality', false));
  await sleep(2000);
  log('7 layer off', await state());
} finally {
  log('google tile responses', google);
  log('errors', errors.slice(0, 15));
  await browser.close();
}
