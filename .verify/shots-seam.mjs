import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const PNG = readFileSync('E:/quoder/work/earth-timemachine/.verify/tile.png');
const HOSTS = ['wayback-usw2.maptiles.arcgis.com', 'wayback-a.maptiles.arcgis.com', 'wayback-b.maptiles.arcgis.com'];
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const p = await browser.newPage(); await p.setViewport({ width: 1000, height: 800 });
await p.setRequestInterception(true);
p.on('request', req => { const u = req.url(); if (HOSTS.some(h => u.includes(h))) req.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG }); else req.continue(); });
await p.goto('http://localhost:4175/', { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await p.click('#intro-deeptime'); await sleep(2500);
const views = [
  ['jurassic', 2.2, 0, 180, '131-seam-antimeridian'],
  ['jurassic', 2.2, 75, 0, '132-seam-pole'],
  ['jurassic', 4.0, 60, 180, '133-seam-zoom'],
  ['hadean', 2.2, 0, 0, '134-art-hadean-globe']
];
for (const [pid, zoom, lat, lng, file] of views) {
  await p.evaluate(id => document.querySelector(`.deep-period[data-id="${id}"]`).click(), pid);
  await sleep(2000);
  await p.evaluate(([z, la, ln]) => { const m = window.__app.map; m.stop(); m.jumpTo({ zoom: z, center: [ln, la], bearing: 0, pitch: 0 }); }, [zoom, lat, lng]);
  await sleep(1500);
  await p.screenshot({ path: `${OUT}/${file}.png` });
  console.log(file, 'ok');
}
await browser.close();