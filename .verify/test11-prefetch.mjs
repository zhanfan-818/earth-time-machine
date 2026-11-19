import puppeteer from 'puppeteer-core';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const OUT = 'E:\\quoder\\work\\earth-timemachine\\.verify\\shots';
const URL = process.argv[2] || 'http://localhost:4173/';
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errs = [];
const p = await browser.newPage(); await p.setViewport({ width: 1440, height: 900 });
p.on('pageerror', e => errs.push('PE: ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('CE: ' + m.text().slice(0, 160)); });

// Spy on fetch BEFORE app boot. Maplibre loads raster tiles via <img>, so tile-host
// fetch() calls are exactly our prefetch activity.
await p.evaluateOnNewDocument(() => {
  window.__fetchLog = [];
  const of = window.fetch;
  window.fetch = function (input, init) {
    try {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (url.includes('wayback-usw2.maptiles.arcgis.com')) window.__fetchLog.push({ url, t: Math.round(performance.now()) });
    } catch (e) {}
    return of.apply(this, arguments);
  };
});

await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await p.click('#intro-start'); await sleep(600);

// Wait for the primary map to settle (idle) or time out under congestion.
async function waitIdle(ms = 22000) {
  await p.evaluate((timeout) => new Promise(res => {
    const m = window.__app.map;
    let done = false; const fin = () => { if (!done) { done = true; res(); } };
    if (m.areTilesLoaded() && !m.isMoving()) return fin();
    m.once('idle', fin); setTimeout(fin, timeout);
  }), ms);
  await sleep(700); // let the idle-gated prefetch dispatch its first center-out batch
}

// Compute the expected NEXT-stop center tile URLs exactly as prefetch.js does,
// then poll until they were fetched (prefetch is idle-gated, so allow time for idle).
async function checkNextPrefetch(label, maxMs = 24000) {
  const start = Date.now();
  let r;
  while (Date.now() - start < maxMs) {
    r = await p.evaluate(() => {
      const app = window.__app;
      const route = app.routes.find(x => x.id === app.state.follow.routeId);
      const cur = app.state.follow.idx;
      const next = route.stops[cur + 1];
      const log = window.__fetchLog.map(e => e.url);
      if (!next) return { cur, name: route.stops[cur].name, noNext: true, total: log.length };
      const rels = next.compare ? [app.releases[0].n, app.releases[app.releases.length - 1].n] : [app.releases[app.state.releaseIdx].n];
      const z = Math.min(19, Math.round(next.zoom + 1));
      const n = 2 ** z;
      const [lng, lat] = next.coords; const rad = lat * Math.PI / 180;
      const cx = Math.floor((lng + 180) / 360 * n);
      const cy = Math.floor((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * n);
      const centers = rels.map(rel => `/tile/${rel}/${z}/${cy}/${cx}`);
      const hit = centers.map(c => log.some(u => u.includes(c)));
      return { cur, name: route.stops[cur].name, nextName: next.name, z, cx, cy, rels, centers, hit, total: log.length };
    });
    if (r.noNext || r.hit.every(Boolean)) break;
    await sleep(600);
  }
  const ok = r.noNext ? false : r.hit.every(Boolean);
  console.log(`[${label}] on stop ${r.cur} (${r.name}) -> next "${r.nextName}" z${r.z} center(${r.cx},${r.cy}) rels[${r.rels}] prefetchHits=${JSON.stringify(r.hit)} totalPrefetchFetches=${r.total} waited=${Date.now() - start}ms => ${ok ? 'WARMED' : 'MISS'}`);
  return ok;
}

// --- Follow long-march, verify next-stop prefetch chains across two advances ---
await p.click('.sidebar-tab[data-panel="panel-routes"]'); await sleep(300);
await p.click('.route-item'); await sleep(1600);                 // overview + stop0 prefetch session
await p.click('#context-card .btn-primary.btn-block'); await sleep(1800); // start follow at stop0
await waitIdle();
const warm1 = await checkNextPrefetch('advance-1');
await p.screenshot({ path: OUT + '\\70-prefetch-stop0.png' });

await p.click('#route-next'); await sleep(1800);                  // -> stop1 (should hit cache)
await waitIdle();
const warm2 = await checkNextPrefetch('advance-2');
await p.screenshot({ path: OUT + '\\71-prefetch-stop1.png' });

// --- Exit, then re-enter a different route: prefetch must re-arm (counter not corrupted) ---
await p.click('#route-exit'); await sleep(3000);                 // let in-flight tile requests drain
const afterExit = await p.evaluate(() => window.__fetchLog.length);
await p.click('.route-item[data-id="zheng-he"]'); await sleep(2200);
await p.click('#context-card .btn-primary.btn-block'); await sleep(2200);
await waitIdle();
const warm3 = await checkNextPrefetch('re-enter');
const afterReenter = await p.evaluate(() => window.__fetchLog.length);
console.log('re-arm after exit/re-enter: fetches', afterExit, '->', afterReenter, 'grew=', afterReenter > afterExit);
await p.click('#route-exit'); await sleep(1500);

// --- Theater hover-prefetch warms two-phase tiles before click ---
await p.click('.sidebar-tab[data-panel="panel-theaters"]'); await sleep(300);
const beforeHover = await p.evaluate(() => window.__fetchLog.length);
await p.hover('.theater-item'); await sleep(900);                // >180ms debounce
const afterHover = await p.evaluate(() => window.__fetchLog.length);
console.log('theater hover prefetch: fetches', beforeHover, '->', afterHover, 'grew=', afterHover > beforeHover);

const pageErrors = errs.filter(e => e.startsWith('PE:'));
const netErrors = errs.filter(e => /ERR_|AJAXError|Failed to (load|fetch)/.test(e));
const otherErrors = errs.filter(e => !pageErrors.includes(e) && !netErrors.includes(e));
console.log('RESULT core chain (advance1&2):', warm1 && warm2 ? 'PASS' : 'FAIL', '| re-enter warm:', warm3, '| rearm:', afterReenter > afterExit, '| hover:', afterHover > beforeHover);
console.log('APP pageerrors:', pageErrors.length ? pageErrors : 'none', '| other console errors:', otherErrors.length ? otherErrors : 'none');
console.log('network timeouts (environmental, headless CDN congestion):', netErrors.length);
await browser.close();