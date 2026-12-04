// SPIKE: headless check of the air-quality prototype. Not for merge.
// Run: node scripts/proto-check.mjs <out dir> [url]
import puppeteer from 'puppeteer';

const OUT = process.argv[2];
const URL = process.argv[3] || 'http://localhost:5191/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (name, value) =>
  console.log(`${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);

const browser = await puppeteer.launch({
  headless: 'new',
  args: [
    // Hardware rendering: the software renderer cannot compile the globe's shaders.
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
  const card = () =>
    page.evaluate(() => {
      const mod = window.__godsEyeView.dataManager.layers.get('air-quality').module;
      const rc = mod.getRowControls();
      return {
        params: mod.getParams(),
        coverage: rc.summary.coverage,
        detail: rc.summary.detail,
        status: rc.summary.status,
        lines: (rc.summary.lines || []).map((l) => l.text),
        settings: (rc.summary.settings || []).map(
          (s) =>
            `${s.label}: ${s.chips.map((c) => `${c.label}${c.active ? '*' : ''}`).join(' ')}${s.range ? ` [${s.range.min}..${s.range.max} = ${s.range.value}]` : ''}`,
        ),
        sublist: rc.sublist && [
          rc.sublist.title,
          ...rc.sublist.list.items.map((i) => `${i.lead}: ${i.text}`),
        ],
        list: rc.list && [
          rc.list.title,
          ...rc.list.items.map((i) => `${i.lead} ${i.text}`),
        ],
        actions: (rc.summary.actions || []).map((a) => a.label),
      };
    });
  const settle = async (ms = 20000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const c = await card();
      if (c.status && !/loading/i.test(c.status)) return c;
      await sleep(500);
    }
    return card();
  };
  const shot = async (name) => {
    await sleep(2500);
    await page.screenshot({ path: `${OUT}/${name}.png` });
  };

  await page.evaluate(() =>
    window.__godsEyeView.dataManager.setEnabled('air-quality', true),
  );
  await view(80, 23, 7500000);
  log('1 south asia pm25', await settle(40000));
  await shot('1-pm25-south-asia-stations');

  await params({ pollutant: 'no2' });
  await view(9, 49, 3800000);
  log('2 europe no2 detail', await settle());
  await shot('2-no2-europe-detail');
  await params({ europe: false });
  await settle();
  await shot('3-no2-europe-global-only');
  await params({ europe: true });

  // Click, on the canvas itself, the highest-reading station not covered by a panel.
  const where = await page.evaluate(async () => {
    const g = window.__godsEyeView;
    const data = await (await fetch('/proto-aq/stations.json')).json();
    const scene = g.viewer.scene;
    const C3 = g.viewer.camera.position.constructor;
    const rect = scene.canvas.getBoundingClientRect();
    let best = null;
    for (const s of data.stations) {
      if (!Number.isFinite(s.v.no2) || s.la < 36 || s.la > 60 || s.lo < -10 || s.lo > 25) continue;
      const p = scene.cartesianToCanvasCoordinates(C3.fromDegrees(s.lo, s.la, 0));
      if (!p) continue;
      const x = rect.left + p.x;
      const y = rect.top + p.y;
      if (document.elementFromPoint(x, y) !== scene.canvas) continue;
      if (!best || s.v.no2 > best.value) best = { x, y, id: s.id, name: s.n, value: s.v.no2 };
    }
    return best;
  });
  log('3 station to click', where);
  if (where) {
    await page.mouse.click(where.x, where.y);
    await sleep(1500);
    log('4 after canvas click', await card());
    await shot('4-station-selected');
    await page.evaluate(() => [...document.querySelectorAll('#weather-panel button')].find((b) => /back to view centre/i.test(b.innerText))?.click());
    await sleep(1200);
    log('5 after "Back to view centre"', (await card()).params);
  }

  await params({ leadHour: 48 });
  log('6 forecast +48 h', await settle());
  await shot('5-no2-europe-plus48h');
  await page.evaluate(() => [...document.querySelectorAll('#weather-panel .rail-card-chips button')].find((b) => b.innerText.trim() === 'Now')?.click());
  await sleep(2500);
  log('6b back to now via chip', (await card()).params);

  await params({ pollutant: 'aqhi' });
  await view(-95, 55, 6000000);
  await sleep(6000);
  log('7 aqhi', await card());
  await shot('6-aqhi-canada');

  const perf = await page.evaluate(async () => {
    const g = window.__godsEyeView;
    await g.dataManager.setLayerParams('air-quality', { pollutant: 'pm25' }, { origin: 'user' });
    return { imageryLayers: g.viewer.imageryLayers.length };
  });
  log('8 imagery layers', perf);
} finally {
  log('errors', errors.slice(0, 12));
  await browser.close();
}
