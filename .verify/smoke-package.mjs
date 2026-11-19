import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = process.argv[2] || 'http://localhost:4174/';
const PNG = readFileSync('E:\\quoder\\work\\earth-timemachine\\.verify\\tile.png');
const TILE_HOST = 'wayback-usw2.maptiles.arcgis.com';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const errs = [];
const p = await browser.newPage(); await p.setViewport({ width: 1440, height: 900 });
p.on('pageerror', e => errs.push('PE: ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('CE: ' + m.text().slice(0, 160)); });
await p.setRequestInterception(true);
p.on('request', req => {
  const u = req.url();
  if (u.includes(TILE_HOST)) req.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG });
  else req.continue();
});
const log = [];
await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
log.push('boot+map.loaded OK');
await p.evaluate(() => document.getElementById('intro-start').click()); await sleep(700);
log.push('intro dismissed');

// theater open (DOM click bypasses overlay/animation hit-test flakiness)
const thOk = await p.evaluate(() => { const n = document.querySelector('.theater-item'); if (!n) return false; n.click(); return true; });
await sleep(1400);
const thState = await p.evaluate(() => ({ active: document.querySelector('.theater-item.active')?.dataset.id || null, ctx: !document.getElementById('context-card').classList.contains('hidden') }));
log.push('theater clicked=' + thOk + ' state=' + JSON.stringify(thState));

// canvas present + sized
const canvasInfo = await p.evaluate(() => { const c = document.querySelector('canvas.maplibregl-canvas, canvas'); return c ? { w: c.width, h: c.height } : null; });
log.push('canvas ' + JSON.stringify(canvasInfo));

// switch to routes tab + open a route detail
const rOk = await p.evaluate(() => { document.querySelector('.sidebar-tab[data-panel="panel-routes"]').click(); const n = document.querySelector('.route-item'); if (!n) return false; n.click(); return true; });
await sleep(1600);
const rState = await p.evaluate(() => ({ active: document.querySelector('.route-item.active')?.dataset.id || null, activeRoute: window.__app.state.activeRoute }));
log.push('route opened=' + rOk + ' state=' + JSON.stringify(rState));
// start follow via the card primary button (real user flow; reveals route-controls)
const followOk = await p.evaluate(() => { const b = document.querySelector('#context-card .btn-primary'); if (!b) return false; b.click(); return true; });
await sleep(1800);
const fState = await p.evaluate(() => ({ follow: window.__app.state.follow, rc: !document.getElementById('route-controls').classList.contains('hidden') }));
log.push('follow started=' + followOk + ' state=' + JSON.stringify(fState));
// advance to next stop (now visible)
const nextOk = await p.evaluate(() => { const b = document.getElementById('route-next'); if (!b) return false; b.click(); return true; });
await sleep(1600);
const nState = await p.evaluate(() => ({ idx: window.__app.state.follow && window.__app.state.follow.idx }));
log.push('route-next clicked=' + nextOk + ' idx=' + JSON.stringify(nState));
// exit follow cleanly
await p.evaluate(() => document.getElementById('route-exit').click()); await sleep(1200);
log.push('follow exited follow=' + JSON.stringify(await p.evaluate(() => window.__app.state.follow)));

// compare mode toggle
const cmpOk = await p.evaluate(() => { const b = document.getElementById('btn-compare'); if (!b) return false; b.click(); return true; });
await sleep(1200);
const cmpState = await p.evaluate(() => ({ mapB: !document.getElementById('mapB').classList.contains('hidden'), cc: !document.getElementById('compare-controls').classList.contains('hidden') }));
log.push('compare clicked=' + cmpOk + ' state=' + JSON.stringify(cmpState));

await p.screenshot({ path: 'E:\\quoder\\work\\earth-timemachine\\.verify\\shots\\package-smoke.png' });
log.push('screenshot saved');
console.log(log.join('\n'));
console.log('ERRORS(' + errs.length + '): ' + (errs.slice(0, 12).join(' | ') || 'none'));
await browser.close();
process.exit(errs.filter(e => !/ERR_|net::|Failed to load resource|404|tile/i.test(e)).length ? 1 : 0);