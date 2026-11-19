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
for (const [id, file] of [['triassic', '126-life-triassic'], ['permian', '127-life-permian'], ['jurassic', '128-life-jurassic']]) {
  await p.evaluate(pid => document.querySelector(`.deep-period[data-id="${pid}"]`).click(), id);
  await sleep(1800);
  await p.evaluate(() => [...document.querySelectorAll('.card-tab')].find(t => t.textContent === '生物变迁').click());
  await sleep(1800);
  const info = await p.evaluate(() => {
    const imgs = [...document.querySelectorAll('.anchor.life img')];
    return {
      count: imgs.length,
      loaded: imgs.filter(i => i.complete && i.naturalWidth > 0).length,
      broken: imgs.filter(i => i.complete && i.naturalWidth === 0).length,
      srcs: imgs.map(i => i.getAttribute('src'))
    };
  });
  await p.screenshot({ path: `${OUT}/${file}.png` });
  console.log(id, JSON.stringify(info));
}
await browser.close();