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
          if ((name === 'PointPrimitiveCollection' || name === 'BillboardCollection') && p.show !== false) {
            for (let j = 0; j < p.length; j++) {
              const q = p.get(j); const s = Math.round(q.pixelSize ?? q.width * (q.scale ?? 1));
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

  await params({ pollutant: 'no2' });
  await view(9, 49, 2200000);
  await settle();
  await shot('3b-before-click');

  // Click the largest bubble not covered by a panel: it should fly in.
  const target = await page.evaluate(() => {
    const g = window.__godsEyeView;
    const scene = g.viewer.scene;
    const rect = scene.canvas.getBoundingClientRect();
    let best = null;
    const walk = (c) => {
      for (let i = 0; i < c.length; i++) {
        const p = c.get(i);
        const name = p?.constructor?.name;
        if ((name === 'PointPrimitiveCollection' || name === 'BillboardCollection') && p.show !== false) {
          for (let j = 0; j < p.length; j++) {
            const pt = p.get(j);
            const size = pt.pixelSize ?? pt.width * (pt.scale ?? 1); if (!(size >= 12)) continue;
            const w = scene.cartesianToCanvasCoordinates(pt.position);
            if (!w) continue;
            const x = rect.left + w.x;
            const y = rect.top + w.y;
            if (document.elementFromPoint(x, y) !== scene.canvas) continue;
            if (!best || size > best.size) best = { x, y, size };
          }
        } else if (name === 'PrimitiveCollection') walk(p);
      }
    };
    walk(scene.primitives);
    return best;
  });
  log('4 bubble to click', target);
  if (target) {
    await page.mouse.click(target.x, target.y);
    await sleep(4000);
    const height = await page.evaluate(
      () => window.__godsEyeView.viewer.camera.positionCartographic.height,
    );
    log('4 camera height after click, km', Math.round(height / 1000));
    await shot('4-after-bubble-click');
  }

} catch (error) {
  errors.push(`script: ${error.message}`);
} finally {
  log('errors', errors);
  await browser.close();
}
