import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const PNG = readFileSync('E:/quoder/work/earth-timemachine/.verify/tile.png');
const HOSTS = ['wayback-usw2.maptiles.arcgis.com', 'wayback-a.maptiles.arcgis.com', 'wayback-b.maptiles.arcgis.com'];
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const p = await browser.newPage(); await p.setViewport({ width: 1440, height: 900 });
await p.setRequestInterception(true);
p.on('request', req => { const u = req.url(); if (HOSTS.some(h => u.includes(h))) req.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG }); else req.continue(); });
await p.goto('http://localhost:4175/', { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await p.click('#intro-deeptime'); await sleep(2500);
for (const [id, file] of [['cambrian', '120-deep-cambrian'], ['permian', '121-deep-permian'], ['jurassic', '122-deep-jurassic'], ['cretaceous', '123-deep-cretaceous'], ['quaternary', '124-deep-quaternary']]) {
  await p.evaluate(pid => document.querySelector(`.deep-period[data-id="${pid}"]`).click(), id);
  await sleep(2200);
  const op = await p.evaluate(() => { const m = window.__app.map; return { a: m.getPaintProperty('paleo-a', 'raster-opacity'), b: m.getPaintProperty('paleo-b', 'raster-opacity') }; });
  await p.screenshot({ path: `${OUT}/${file}.png` });
  console.log(id, JSON.stringify(op));
}
// 关于面板署名
await p.evaluate(() => document.querySelector('.sidebar-tab[data-panel="panel-about"]').click());
await sleep(400);
console.log('about-paleo:', await p.$eval('#about-paleo', el => el.textContent.slice(0, 80)));
await browser.close();