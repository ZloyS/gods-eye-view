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
        badge: rc.summary.coverage,
        detail: rc.summary.detail,
        status: rc.summary.status,
        lines: (rc.summary.lines || []).map((l) => l.text),
        settings: (rc.summary.settings || []).map((x) => x.label),
        actions: (rc.summary.actions || []).map((x) => x.label),
        sublist: rc.sublist && [rc.sublist.title, ...rc.sublist.list.items.map((i) => `${i.lead}: ${i.text}`)],
        list: rc.list && [rc.list.title, ...rc.list.items.map((i) => `${i.lead} ${i.text}`)],
      };
    });
  const clock = (fn, arg) =>
    page.evaluate(
      async (fn, arg) => {
        const { worldClock } = await import('/src/time/worldClock.js');
        if (fn === 'seek') worldClock.seek(Date.now() + arg * 3600_000);
        if (fn === 'live') worldClock.goLive();
        const st = worldClock.getState();
        const cov = worldClock.coverage();
        return {
          live: st.live,
          supported: st.supported,
          following: st.following,
          time: new Date(st.timeMs).toISOString(),
          coverage: cov && [new Date(cov.start).toISOString(), new Date(cov.end).toISOString()],
        };
      },
      fn,
      arg,
    );

  await view(10, 49, 2600000);
  log('settled', await settle(60000));
  await sleep(12000);
  log('clock live', await clock('state'));
  log('card live', await card());
  await shot('1-live-card');
  log('clock +24h', await clock('seek', 24));
  await sleep(9000);
  log('card +24h', await card());
  await shot('2-future-24h');
  log('clock -18h', await clock('seek', -18));
  await sleep(9000);
  log('card -18h', await card());
  await shot('3-past-18h');
  log('clock back live', await clock('live'));
  await sleep(6000);
  // Select the worst station in view through the list.
  await page.evaluate(() => {
    const mod = window.__godsEyeView.dataManager.layers.get('air-quality').module;
    const first = mod.getRowControls().list?.items?.[0];
    if (first) window.__godsEyeView.dataManager.setLayerParams('air-quality', first.params, { origin: 'user' });
  });
  await sleep(2500);
  log('card station', await card());
  await shot('4-live-station-selected');
  await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('air-quality', false));
  await sleep(1500);
  log('clock layer off', await clock('state'));
} catch (error) {
  errors.push(`script: ${error.message}`);
} finally {
  log('errors', errors);
  await browser.close();
}
