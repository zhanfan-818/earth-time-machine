import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = process.argv[2] || 'http://localhost:4175/';
const ORTHO = readFileSync('E:/quoder/work/earth-timemachine/.verify/paleo-eq/ortho-master.jpg');
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const p = await browser.newPage(); await p.setViewport({ width: 1440, height: 900 });
await p.setRequestInterception(true);
p.on('request', req => {
  if (req.url().includes('paleo/t0000.jpg')) req.respond({ status: 200, contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' }, body: ORTHO });
  else req.continue();
});
await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await p.click('#intro-deeptime'); await sleep(2200);
await p.click('.deep-period[data-id="quaternary"]');
await p.waitForFunction(() => {
  const m = window.__app.map;
  for (const s of ['a', 'b']) {
    const src = m.getSource('paleo-' + s);
    if (src && src.tiles && src.tiles[0].includes('paleo://t0000/') && m.getPaintProperty('paleo-' + s, 'raster-opacity') > 0.9) return true;
  }
  return false;
}, { timeout: 25000 });
await sleep(1200);
await p.screenshot({ path: `${OUT}/130-ortho-quaternary-front.png` });
await p.evaluate(() => window.__app.map.easeTo({ center: [180, 20], duration: 1200 }));
await sleep(2000);
await p.screenshot({ path: `${OUT}/131-ortho-quaternary-back.png` });
console.log('done');
await browser.close();