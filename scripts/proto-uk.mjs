// SPIKE: screenshot of the UK with DEFRA's direct stations.
import puppeteer from 'puppeteer';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ headless: 'new', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox', '--window-size=1680,960'], defaultViewport: { width: 1680, height: 960 } });
const errors = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  await page.goto('http://localhost:5191/', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 120000 });
  await sleep(4000);
  await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => /skip/i.test(b.innerText))?.click());
  await page.evaluate(async () => {
    const g = window.__godsEyeView;
    await g.dataManager.setEnabled('air-quality', true);
    await g.dataManager.setLayerParams('air-quality', { pollutant: 'no2' }, { origin: 'user' });
    const cam = g.viewer.camera;
    cam.setView({ destination: cam.position.constructor.fromDegrees(-3.2, 54.6, 1900000) });
  });
  await sleep(12000);
  const card = await page.evaluate(() => { const rc = window.__godsEyeView.dataManager.layers.get('air-quality').module.getRowControls(); return { status: rc.summary.status, list: rc.list?.items.map((i) => `${i.lead} ${i.text}`) }; });
  console.log(JSON.stringify(card));
  await page.screenshot({ path: process.argv[2] });
} finally { console.log('errors', JSON.stringify(errors.slice(0, 5))); await browser.close(); }
