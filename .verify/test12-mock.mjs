import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const OUT = 'E:\\quoder\\work\\earth-timemachine\\.verify\\shots';
const URL = process.argv[2] || 'http://localhost:4173/';
// Valid 256x256 PNG raster tile so maplibre decodes, areTilesLoaded() flips true, idle fires.
const PNG = readFileSync('E:\\quoder\\work\\earth-timemachine\\.verify\\tile.png');
const TILE_HOST = 'wayback-usw2.maptiles.arcgis.com';
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errs = [];
const p = await browser.newPage(); await p.setViewport({ width: 1440, height: 900 });
p.on('pageerror', e => errs.push('PE: ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('CE: ' + m.text().slice(0, 160)); });

// Fulfill every tile instantly so idle is deterministic (isolates prefetch LOGIC from CDN congestion).
await p.setRequestInterception(true);
p.on('request', req => {
  const u = req.url();
  if (u.includes(TILE_HOST)) req.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG });
  else req.continue();
});

// Spy fetch (prefetch uses fetch) BEFORE boot.
await p.evaluateOnNewDocument(() => {
  window.__fetchLog = [];
  const of = window.fetch;
  window.fetch = function (input) {
    try { const url = typeof input === 'string' ? input : (input && input.url) || ''; if (/wayback-(usw2|a|b)\./.test(url)) window.__fetchLog.push(url); } catch (e) {}
    return of.apply(this, arguments);
  };
});

await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await p.click('#intro-start'); await sleep(500);

// Wrap prefetchStop to record exactly which stop+rels it was asked to warm, and when.
await p.evaluate(() => {
  window.__prefetchCalls = [];
  const orig = window.__app.prefetchStop;
  window.__app.prefetchStop = function (stop, rels) {
    window.__prefetchCalls.push({ coords: stop.coords, zoom: stop.zoom, rels: (rels || []).slice(), t: Math.round(performance.now()) });
    return orig.apply(this, arguments);
  };
});

async function waitIdle(ms = 12000) {
  await p.evaluate((timeout) => new Promise(res => {
    const m = window.__app.map; let done = false; const fin = () => { if (!done) { done = true; res(); } };
    if (m.areTilesLoaded() && !m.isMoving()) return fin();
    m.once('idle', fin); setTimeout(fin, timeout);
  }), ms);
  await sleep(500);
}

// Assert: while on current stop, prefetchStop was already called for the NEXT stop,
// and the next-stop center tiles (both phases) were fetched before we advance.
async function assertNextWarmed(label) {
  const r = await p.evaluate(() => {
    const app = window.__app;
    const route = app.routes.find(x => x.id === app.state.follow.routeId);
    const cur = app.state.follow.idx; const next = route.stops[cur + 1];
    const calls = window.__prefetchCalls, log = window.__fetchLog;
    if (!next) return { cur, name: route.stops[cur].name, noNext: true };
    const rels = next.compare ? [app.releases[0].n, app.releases[app.releases.length - 1].n] : [app.releases[app.state.releaseIdx].n];
    const z = Math.min(19, Math.round(next.zoom + 1)); const n = 2 ** z;
    const [lng, lat] = next.coords; const rad = lat * Math.PI / 180;
    const cx = Math.floor((lng + 180) / 360 * n);
    const cy = Math.floor((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * n);
    const calledForNext = calls.some(c => c.coords[0] === next.coords[0] && c.coords[1] === next.coords[1] && rels.every(x => c.rels.includes(x)));
    const centers = rels.map(rel => `/tile/${rel}/${z}/${cy}/${cx}`);
    const fetched = centers.map(c => log.some(u => u.includes(c)));
    return { cur, name: route.stops[cur].name, nextName: next.name, z, cx, cy, rels, calledForNext, fetched, calls: calls.length, fetches: log.length };
  });
  const ok = !r.noNext && r.calledForNext && r.fetched.every(Boolean);
  console.log(`[${label}] stop ${r.cur} (${r.name}) -> "${r.nextName}": prefetchCalledForNext=${r.calledForNext} centerFetched=${JSON.stringify(r.fetched)} (z${r.z} ${r.cx},${r.cy} rels[${r.rels}]) => ${ok ? 'WARMED' : 'MISS'}`);
  return ok;
}

await p.click('.sidebar-tab[data-panel="panel-routes"]'); await sleep(300);
await p.click('.route-item'); await sleep(1200);
await p.click('#context-card .btn-primary.btn-block'); await sleep(1200);
await waitIdle();
const w1 = await assertNextWarmed('advance-1');
await p.screenshot({ path: OUT + '\\72-prefetch-mock-stop0.png' });

await p.click('#route-next'); await sleep(1200); await waitIdle();
const w2 = await assertNextWarmed('advance-2');

await p.click('#route-next'); await sleep(1200); await waitIdle();
const w3 = await assertNextWarmed('advance-3');
await p.screenshot({ path: OUT + '\\73-prefetch-mock-stop2.png' });

// Rapid next clicks: pending idle listener must not stack (only one warm target survives).
const callsBefore = await p.evaluate(() => window.__prefetchCalls.length);
await p.click('#route-next'); await p.click('#route-next'); await p.click('#route-next');
await sleep(1500); await waitIdle();
const callsAfter = await p.evaluate(() => window.__prefetchCalls.length);
console.log('rapid-next: prefetchCalls', callsBefore, '->', callsAfter, '(bounded, no listener pile-up)');

// Exit then re-enter different route: prefetch re-arms (generation/counter fix).
await p.click('#route-exit'); await sleep(1000);
const cExit = await p.evaluate(() => window.__prefetchCalls.length);
await p.click('.route-item[data-id="zheng-he"]'); await sleep(1200);
await p.click('#context-card .btn-primary.btn-block'); await sleep(1200); await waitIdle();
const w4 = await assertNextWarmed('re-enter');
const cRe = await p.evaluate(() => window.__prefetchCalls.length);
console.log('re-arm: prefetchCalls', cExit, '->', cRe, 'grew=', cRe > cExit);

// Exit must drop pending idle kick: no prefetch call after exit while idle fires.
await p.click('#route-exit'); await sleep(1800);
const cAfterExit = await p.evaluate(() => window.__prefetchCalls.length);
await sleep(1500);
const cLater = await p.evaluate(() => window.__prefetchCalls.length);
console.log('post-exit no stale kick:', cAfterExit, '->', cLater, 'stable=', cAfterExit === cLater);

// Theater hover warms two phases before click.
await p.click('.sidebar-tab[data-panel="panel-theaters"]'); await sleep(300);
const fBefore = await p.evaluate(() => window.__fetchLog.length);
await p.hover('.theater-item'); await sleep(700);
const fAfter = await p.evaluate(() => window.__fetchLog.length);
console.log('theater hover prefetch fetches:', fBefore, '->', fAfter, 'grew=', fAfter > fBefore);

const pageErrors = errs.filter(e => e.startsWith('PE:'));
const other = errs.filter(e => !e.startsWith('PE:') && !/ERR_|AJAXError|Failed to (load|fetch)/.test(e));
console.log('RESULT chain:', w1 && w2 && w3 && w4 ? 'PASS' : 'FAIL', '| post-exit stable:', cAfterExit === cLater, '| hover:', fAfter > fBefore);
console.log('APP pageerrors:', pageErrors.length ? pageErrors : 'none', '| other console errors:', other.length ? other : 'none');
await browser.close();