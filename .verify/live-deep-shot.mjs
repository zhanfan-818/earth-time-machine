import puppeteer from 'puppeteer-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = 'https://earth-time-machine-jr8j745q9pi.qoder.zone/';
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const p = await browser.newPage();
await p.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1.5 });
const missing = [];
p.on('response', r => { if (r.url().includes('/paleo/') && r.status() >= 400) missing.push(`${r.status()} ${r.url()}`); });
await p.goto(URL, { waitUntil: 'networkidle2', timeout: 90000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 60000 });
await p.click('#intro-deeptime');
await sleep(3000);
for (const [id, file] of [['permian', '170-live-deep-permian'], ['jurassic', '171-live-deep-jurassic'], ['neogene', '172-live-deep-neogene']]) {
  await p.evaluate(pid => document.querySelector(`.deep-period[data-id="${pid}"]`).click(), id);
  await sleep(3500);
  await p.waitForFunction('window.__app.map.areTilesLoaded()', { timeout: 12000 }).catch(e => console.log(file, 'tiles-not-settled'));
  await p.screenshot({ path: `${OUT}/${file}.png` });
  const op = await p.evaluate(() => ({ a: window.__app.map.getPaintProperty('paleo-a', 'raster-opacity'), b: window.__app.map.getPaintProperty('paleo-b', 'raster-opacity') }));
  console.log(file, JSON.stringify(op));
}
console.log('paleo http failures:', missing.length ? missing.join(', ') : 'none');
await browser.close();
