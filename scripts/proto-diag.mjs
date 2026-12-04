// SPIKE diagnostic: does the globe draw headless, before and after the layer is on?
import puppeteer from 'puppeteer';
const gpu = process.argv[2] === 'gpu';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({
  headless: 'new',
  args: gpu
    ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox', '--window-size=1680,960']
    : ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--window-size=1680,960'],
  defaultViewport: { width: 1680, height: 960 },
});
const errors = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 300)}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 700)); });
  await page.goto('http://localhost:5191/', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 120000 });
  await sleep(4000);
  await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => /skip/i.test(b.innerText))?.click());
  const state = async (label) => {
    const s = await page.evaluate(() => {
      const gl = document.querySelector('canvas')?.getContext('webgl2');
      const dbg = gl?.getExtension('WEBGL_debug_renderer_info');
      return { stopped: /stopped drawing/i.test(document.body.innerText), renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null };
    });
    console.log(label, JSON.stringify(s), 'errors so far', errors.length);
  };
  await sleep(6000);
  await state('baseline');
  const steps = [
    ['enable (pm25 field + stations)', () => window.__godsEyeView.dataManager.setEnabled('air-quality', true)],
  ];
  for (const [label, fn] of steps) { await page.evaluate(fn); await sleep(9000); await state(label); }
  for (const p of [{ stations: false }, { europe: false }, { stations: true }]) {
    await page.evaluate((p) => window.__godsEyeView.dataManager.setLayerParams('air-quality', p, { origin: 'user' }), p);
    await sleep(5000); await state(JSON.stringify(p));
  }
} finally {
  console.log('ERRORS'); for (const e of errors.slice(0, 6)) console.log(' -', e.replace(/\s+/g, ' ').slice(0, 600));
  await browser.close();
}
