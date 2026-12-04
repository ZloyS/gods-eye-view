// SPIKE: is the pollutant kept across a reload and in the address bar?
import puppeteer from 'puppeteer';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ headless: 'new', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox', '--window-size=1680,960'], defaultViewport: { width: 1680, height: 960 } });
const errors = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  const boot = async (url) => {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 120000 });
    await sleep(5000);
    await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => /skip/i.test(b.innerText))?.click());
    await sleep(1500);
  };
  const state = () => page.evaluate(() => { const dm = window.__godsEyeView.dataManager; return { enabled: dm.isEnabled('air-quality'), params: dm.layers.get('air-quality').module.getParams().pollutant, url: (location.hash.match(/[&#]l=[^&]*/) || [''])[0] + ' ' + (location.hash.match(/[&#]lo=[^&]*/) || [''])[0] }; });
  await boot('http://localhost:5191/');
  await page.evaluate(async () => { const dm = window.__godsEyeView.dataManager; await dm.setEnabled('air-quality', true); });
  await sleep(4000);
  await page.evaluate(() => [...document.querySelectorAll('#weather-panel .rail-card-chips button')].find((b) => b.innerText.trim() === 'SO₂')?.click());
  await sleep(4000);
  const before = await state();
  console.log('after choosing SO2', JSON.stringify(before));
  const shared = await page.evaluate(() => location.href);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 120000 });
  await sleep(9000);
  console.log('after reload', JSON.stringify(await state()));
  const fresh = await browser.createBrowserContext();
  const page2 = await fresh.newPage();
  await page2.goto(shared, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page2.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 120000 });
  await sleep(10000);
  console.log('shared link in a fresh profile', JSON.stringify(await page2.evaluate(() => { const dm = window.__godsEyeView.dataManager; return { enabled: dm.isEnabled('air-quality'), pollutant: dm.layers.get('air-quality').module.getParams().pollutant }; })));
} finally { console.log('errors', JSON.stringify(errors.slice(0, 5))); await browser.close(); }
