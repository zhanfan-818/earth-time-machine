// 线上验证：深时横条无「回到数字地球」，现代模式保留。
import { launch, sleep, reporter } from './harness.mjs';
import { fileURLToPath } from 'node:url';

const { browser, page: p, errs } = await launch();
const { check, finish } = reporter();
const SHOTS = fileURLToPath(new URL('./shots/', import.meta.url));

await p.goto('https://earth-time-machine-jr8j745q9pi.qoder.zone/', { waitUntil: 'domcontentloaded', timeout: 45000 });
await p.waitForSelector('#loading.hidden', { timeout: 30000 });
await p.click('#intro-start'); await sleep(900);

const g = () => p.evaluate(() => {
  const el = document.getElementById('tool-globe');
  return { display: getComputedStyle(el).display, mode: window.__app.state.mode };
});
let s = await g();
check('live modern keeps globe', s.display !== 'none', JSON.stringify(s));
await p.click('#btn-deeptime'); await sleep(3000);
s = await g();
check('live deeptime hides globe', s.display === 'none' && s.mode === 'deeptime', JSON.stringify(s));
await p.screenshot({ path: SHOTS + 'live-globe-deeptime-tools.png', clip: { x: 0, y: 0, width: 1400, height: 120 } });
await finish(browser, errs);
