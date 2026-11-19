import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = process.argv[2] || 'http://localhost:4175/';
const PNG = readFileSync('E:/quoder/work/earth-timemachine/.verify/tile.png');
const HOSTS = ['wayback-usw2.maptiles.arcgis.com', 'wayback-a.maptiles.arcgis.com', 'wayback-b.maptiles.arcgis.com'];
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errs = [];
function hook(p, tag) { p.on('pageerror', e => errs.push(tag + ' PE: ' + e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(tag + ' CE: ' + m.text().slice(0, 140)); }); }
async function mock(p) {
  await p.setRequestInterception(true);
  p.on('request', req => { const u = req.url(); if (HOSTS.some(h => u.includes(h))) req.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG }); else req.continue(); });
}
async function checkIntro(p, tag) {
  const label = await p.evaluate(() => {
    const start = document.getElementById('intro-start');
    return {
      hasMarch: !!document.getElementById('intro-march'),
      hasOldAral: !!document.getElementById('intro-aral'),
      hasDeep: !!document.getElementById('intro-deeptime'),
      startText: start ? start.textContent : null
    };
  });
  const ok = !label.hasMarch && !label.hasOldAral && label.hasDeep && (label.startText || '').includes('自由探索数字地球（地图数据2014-2026）');
  console.log(`[${tag} intro]`, JSON.stringify(label), '=>', ok ? 'PASS' : 'FAIL');
  return ok;
}
async function checkRoute(p, tag) {
  await p.click('#intro-start');
  await sleep(1400);
  await p.evaluate(() => document.querySelector('.sidebar-tab[data-panel="panel-routes"]').click());
  await sleep(300);
  await p.evaluate(() => document.querySelector('.route-item[data-id="long-march"]').click());
  await sleep(2500);
  const r = await p.evaluate(() => {
    const app = window.__app;
    const card = document.getElementById('context-card');
    return {
      activeRoute: app.state.activeRoute,
      routeLine: !!app.map.getLayer('route-line'),
      routeStops: !!app.map.getLayer('route-stops'),
      cardVisible: !card.classList.contains('hidden'),
      cardHasMarch: /长征/.test(card.textContent),
      introHidden: document.getElementById('intro').classList.contains('hidden')
    };
  });
  const ok = r.activeRoute === 'long-march' && r.routeLine && r.routeStops && r.cardVisible && r.cardHasMarch && r.introHidden;
  console.log(`[${tag} route]`, JSON.stringify(r), '=>', ok ? 'PASS' : 'FAIL');
  return ok;
}

const d = await browser.newPage(); await d.setViewport({ width: 1440, height: 900 }); hook(d, 'D'); await mock(d);
await d.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await d.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await sleep(1200); await d.screenshot({ path: OUT + '/81-intro.png' });
const dIntro = await checkIntro(d, 'D');
const dRoute = await checkRoute(d, 'D');
await sleep(1500); await d.screenshot({ path: OUT + '/82-intro-route.png' });
await d.close();

const m = await browser.newPage(); await m.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); hook(m, 'M'); await mock(m);
await m.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await m.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await sleep(1000); await m.screenshot({ path: OUT + '/83-intro-mobile.png' });
const mIntro = await checkIntro(m, 'M');
const mRoute = await checkRoute(m, 'M');
await m.close();

const pageErrors = errs.filter(e => e.includes(' PE: '));
const other = errs.filter(e => !e.includes(' PE: ') && !/ERR_|AJAXError|Failed to (load|fetch)/.test(e));
console.log('RESULT:', dIntro && dRoute && mIntro && mRoute ? 'PASS' : 'FAIL');
console.log('APP pageerrors:', pageErrors.length ? pageErrors : 'none', '| other console errors:', other.length ? other : 'none');
await browser.close();
process.exit(dIntro && dRoute && mIntro && mRoute && pageErrors.length === 0 ? 0 : 1);