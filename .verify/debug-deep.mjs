import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PNG = readFileSync('E:/quoder/work/earth-timemachine/.verify/tile.png');
const HOSTS = ['wayback-usw2.maptiles.arcgis.com', 'wayback-a.maptiles.arcgis.com', 'wayback-b.maptiles.arcgis.com'];
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const p = await browser.newPage(); await p.setViewport({ width: 1440, height: 900 });
p.on('console', m => { if (m.type() === 'error') console.log('CE:', m.text().slice(0, 120)); });
await p.setRequestInterception(true);
p.on('request', req => { const u = req.url(); if (HOSTS.some(h => u.includes(h))) req.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG }); else req.continue(); });
await p.goto('http://localhost:4175/', { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await p.click('#intro-deeptime'); await sleep(3000);
console.log(await p.evaluate(() => {
  const m = window.__app.map;
  const sa = m.getSource('paleo-a'), sb = m.getSource('paleo-b');
  const rects = {};
  for (const id of ['deep-play', 'deep-prev', 'deep-next', 'deep-exit']) {
    const r = document.getElementById(id).getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const hit = document.elementFromPoint(cx, cy);
    rects[id] = { x: Math.round(cx), y: Math.round(cy), hit: hit ? (hit.id || hit.className) : null };
  }
  return {
    opA: m.getPaintProperty('paleo-a', 'raster-opacity'), opB: m.getPaintProperty('paleo-b', 'raster-opacity'),
    loadedA: m.isSourceLoaded('paleo-a'), loadedB: m.isSourceLoaded('paleo-b'),
    urlA: sa && sa.url, urlB: sb && sb.url,
    rects,
    sidebarRect: document.getElementById('sidebar').getBoundingClientRect().toJSON(),
    barRect: document.getElementById('deeptime-bar').getBoundingClientRect().toJSON()
  };
}));
await browser.close();
