import puppeteer from 'puppeteer-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = 'https://earth-time-machine-jr8j745q9pi.qoder.zone/';
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl', '--window-size=1440,900'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const p = await browser.newPage();
await p.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1.5 });
const errs = [];
p.on('pageerror', e => errs.push('PE: ' + e.message));
await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await p.click('#intro-deeptime');
await sleep(2500);
await p.click('.deep-item[data-id="jurassic"]');
const ok = await p.waitForFunction(() => {
  const m = window.__app.map;
  for (const s of ['a', 'b']) {
    const src = m.getSource('paleo-' + s);
    if (src && src.tiles && src.tiles[0].includes('paleo://t0170/') && m.getPaintProperty('paleo-' + s, 'raster-opacity') > 0.9) return true;
  }
  return false;
}, { timeout: 30000 }).then(() => true).catch(() => false);
console.log('jurassic texture visible:', ok);
await p.evaluate(() => new Promise(res => {
  const m = window.__app.map; let done = false; const fin = () => { if (!done) { done = true; res(); } };
  if (m.areTilesLoaded() && !m.isMoving()) return fin();
  m.once('idle', fin); setTimeout(fin, 10000);
})).catch(() => {});
await sleep(2000);
await p.screenshot({ path: OUT + '/140-deep-jurassic.png' });
console.log('saved 140-deep-jurassic.png');
console.log('pageerrors:', errs.length ? errs.join(' | ') : 'none');
await browser.close();