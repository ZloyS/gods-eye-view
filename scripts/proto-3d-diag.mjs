// SPIKE: what stays in the scene after the air-quality layer is switched off on 3D tiles. Not for merge.
import puppeteer from 'puppeteer';
const OUT = process.argv[2];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({
  headless: 'new',
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--no-sandbox', '--window-size=1680,960'],
  defaultViewport: { width: 1680, height: 960 },
});
try {
  const page = await browser.newPage();
  await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 120000 });
  await sleep(3000);
  await page.evaluate(() => {
    [...document.querySelectorAll('[role=dialog] button')].find((b) => /skip|not now/i.test(b.innerText))?.click();
  });
  await sleep(3000);
  const prims = () =>
    page.evaluate(() => {
      const p = window.__godsEyeView.viewer.scene.primitives;
      const out = [];
      for (let i = 0; i < p.length; i++) {
        const x = p.get(i);
        out.push(`${x.constructor.name}${x.show === false ? '(hidden)' : ''}${x.length != null ? `[${x.length}]` : ''}`);
      }
      return out;
    });
  console.log('keys:', JSON.stringify(await page.evaluate(() => Object.keys(window.__godsEyeView))));
  console.log('before:', JSON.stringify(await prims()));
  await page.evaluate(() => {
    const g = window.__godsEyeView;
    const cam = g.viewer.camera;
    cam.setView({ destination: cam.position.constructor.fromDegrees(9, 49, 3800000) });
    return g.dataManager.setEnabled('air-quality', true);
  });
  await sleep(9000);
  console.log('on pm25:', JSON.stringify(await prims()));
  await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('air-quality', false));
  await sleep(3000);
  console.log('off:', JSON.stringify(await prims()));
  await sleep(5000);
  await page.screenshot({ path: `${OUT}/6-3dtiles-layer-off.png` });
  await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('air-quality', true));
  await sleep(6000);
  console.log('on again:', JSON.stringify(await prims()));
} finally {
  await browser.close();
}
