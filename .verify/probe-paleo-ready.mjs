import puppeteer from 'puppeteer-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const base = process.argv[2] === 'local' ? 'http://localhost:4175/' : 'https://earth-time-machine-jr8j745q9pi.qoder.zone/';
const tag = process.argv[2] === 'local' ? 'local' : 'live';
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const p = await browser.newPage();
await p.setViewport({ width: 1280, height: 800 });
const stat = { paleo: [], wayback: [], wbFail: 0 };
p.on('response', r => {
  const u = r.url();
  if (u.includes('/paleo/')) stat.paleo.push(r.status());
  else if (u.includes('maptiles.arcgis.com')) { if (r.status() < 400) stat.wayback.push(r.status()); else stat.wbFail++; }
});
p.on('requestfailed', r => { if (r.url().includes('maptiles.arcgis.com')) stat.wbFail++; });
await p.goto(base, { waitUntil: 'domcontentloaded', timeout: 120000 });
const t0 = Date.now();
let booted = false;
while (Date.now() - t0 < 150000) {
  booted = await p.evaluate(() => !!(window.__app && window.__app.map && window.__app.map.loaded())).catch(() => false);
  if (booted) break;
  await sleep(3000);
}
console.log(tag, 'map.loaded=', booted, 'after', ((Date.now() - t0) / 1000).toFixed(0) + 's', 'wayback2xx=', stat.wayback.length, 'waybackFail=', stat.wbFail);
if (!booted) { await browser.close(); process.exit(1); }
await p.click('#intro-deeptime');
await sleep(4000);
await p.evaluate(() => document.querySelector('.deep-period[data-id="jurassic"]').click());
const t1 = Date.now();
let ready = false;
while (Date.now() - t1 < 120000) {
  await sleep(3000);
  const st = await p.evaluate(() => ({ a: window.__app.map.getPaintProperty('paleo-a', 'raster-opacity'), b: window.__app.map.getPaintProperty('paleo-b', 'raster-opacity') }));
  if ((st.a ?? 0) > 0.5 || (st.b ?? 0) > 0.5) { ready = true; console.log(tag, 'paleo ready after', ((Date.now() - t1) / 1000).toFixed(0) + 's', JSON.stringify(st)); break; }
}
if (!ready) console.log(tag, 'paleo NEVER ready (120s)');
await sleep(2500);
await p.screenshot({ path: `${OUT}/173-probe-${tag}-jurassic.png` });
console.log(tag, 'paleo responses=', stat.paleo.join(','), '| wayback2xx=', stat.wayback.length, 'wbFail=', stat.wbFail);
await browser.close();
