import puppeteer from 'puppeteer-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = 'https://earth-time-machine-jr8j745q9pi.qoder.zone/';
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const p = await browser.newPage();
await p.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1.5 });
await p.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
let booted = false, t = Date.now();
while (Date.now() - t < 120000) { booted = await p.evaluate(() => !!(window.__app && window.__app.map && window.__app.map.loaded())).catch(() => false); if (booted) break; await sleep(2000); }
if (!booted) { console.log('boot failed'); await browser.close(); process.exit(1); }
await p.click('#intro-deeptime');
await sleep(3500);
const waitPaleo = async () => { const t0 = Date.now(); while (Date.now() - t0 < 90000) { await sleep(2500); const s = await p.evaluate(() => ({ a: window.__app.map.getPaintProperty('paleo-a', 'raster-opacity'), b: window.__app.map.getPaintProperty('paleo-b', 'raster-opacity') })); if ((s.a ?? 0) > 0.5 || (s.b ?? 0) > 0.5) return s; } return null; };
const views = [
  ['permian', '183-seamA', [2.0, 20, 180]],
  ['cretaceous', '184-seamB', [2.0, 20, 180]],
  ['devonian', '185-seamC', [2.0, 20, 180]],
];
for (const [id, file, [z, la, ln]] of views) {
  await p.evaluate(pid => document.querySelector(`.deep-period[data-id="${pid}"]`).click(), id);
  console.log(file, id, JSON.stringify(await waitPaleo()));
  await p.evaluate(([zz, aa, nn]) => { const m = window.__app.map; m.stop(); m.jumpTo({ zoom: zz, center: [nn, aa], bearing: 0, pitch: 0 }); }, [z, la, ln]);
  await sleep(5000);
  await p.screenshot({ path: `${OUT}/${file}.png` });
}
await browser.close();
console.log('done');
