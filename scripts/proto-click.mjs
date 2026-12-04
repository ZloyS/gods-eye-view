// SPIKE diagnostic: why does a canvas click not select a station?
import puppeteer from 'puppeteer';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ headless: 'new', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox', '--window-size=1680,960'], defaultViewport: { width: 1680, height: 960 } });
try {
  const page = await browser.newPage();
  await page.goto('http://localhost:5191/', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 120000 });
  await sleep(4000);
  await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => /skip/i.test(b.innerText))?.click());
  await page.evaluate(async () => {
    const g = window.__godsEyeView;
    await g.dataManager.setEnabled('air-quality', true);
    await g.dataManager.setLayerParams('air-quality', { pollutant: 'no2' }, { origin: 'user' });
    const cam = g.viewer.camera;
    cam.setView({ destination: cam.position.constructor.fromDegrees(9, 49, 3800000) });
  });
  await sleep(9000);
  const info = await page.evaluate(async () => {
    const g = window.__godsEyeView;
    const mod = g.dataManager.layers.get('air-quality').module;
    const first = mod.getRowControls().list?.items?.[0];
    const id = Number(first.id.replace('station-', ''));
    const data = await (await fetch('/proto-aq/stations.json')).json();
    const s = data.stations.find((x) => x.id === id);
    const scene = g.viewer.scene;
    const C3 = g.viewer.camera.position.constructor;
    const p = scene.cartesianToCanvasCoordinates(C3.fromDegrees(s.lo, s.la, 0));
    const rect = scene.canvas.getBoundingClientRect();
    const x = rect.left + p.x, y = rect.top + p.y;
    const el = document.elementFromPoint(x, y);
    window.__seen = [];
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click'])
      document.addEventListener(type, (e) => window.__seen.push(`${type}@${e.target.tagName}.${String(e.target.className).slice(0, 30)}`), true);
    const back = scene.camera.pickEllipsoid({ x: p.x, y: p.y });
    return { station: { id, n: s.n, lo: s.lo, la: s.la }, x, y, rect: [rect.left, rect.top, rect.width, rect.height], canvasSize: [scene.canvas.width, scene.canvas.height, scene.canvas.clientWidth], el: `${el?.tagName}.${String(el?.className).slice(0, 40)}#${el?.id}`, sameCanvas: el === scene.canvas, pickBack: !!back };
  });
  console.log('info', JSON.stringify(info));
  await page.mouse.click(info.x, info.y);
  await sleep(1500);
  console.log('events', JSON.stringify(await page.evaluate(() => window.__seen)));
  console.log('params', JSON.stringify(await page.evaluate(() => window.__godsEyeView.dataManager.layers.get('air-quality').module.getParams())));
} finally { await browser.close(); }
