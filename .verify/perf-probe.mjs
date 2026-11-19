// Measures real-CDN tile behaviour for one "enter theater" flight and one timeline step.
// Usage: node perf-probe.mjs [url] [theaterId]
import puppeteer from 'puppeteer-core';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = process.argv[2] || 'http://localhost:4173/';
const THEATER = process.argv[3] || 'hkzm';
const TILE_HOST = 'maptiles.arcgis.com';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const cdp = await page.createCDPSession();
await cdp.send('Network.enable');

let log = [];
const started = new Map();
cdp.on('Network.requestWillBeSent', e => {
  if (!e.request.url.includes(TILE_HOST)) return;
  if (e.redirectResponse) log.push({ kind: 'redirect', status: e.redirectResponse.status, protocol: e.redirectResponse.protocol });
  started.set(e.requestId, e.timestamp);
});
cdp.on('Network.responseReceived', e => {
  if (!e.response.url.includes(TILE_HOST)) return;
  log.push({ kind: 'response', status: e.response.status, protocol: e.response.protocol, host: new URL(e.response.url).hostname, fromDisk: !!e.response.fromDiskCache, ms: Math.round((e.timestamp - started.get(e.requestId)) * 1000) });
});
cdp.on('Network.loadingFailed', e => { if (started.has(e.requestId)) log.push({ kind: e.canceled ? 'canceled' : 'failed', error: e.errorText }); });

function summarize(label, elapsedMs) {
  const responses = log.filter(x => x.kind === 'response');
  const network = responses.filter(x => !x.fromDisk);
  const times = network.map(x => x.ms).sort((a, b) => a - b);
  const pct = p => times.length ? times[Math.min(times.length - 1, Math.floor(times.length * p))] : 0;
  console.log(`${label}: settle ${elapsedMs}ms | responses ${responses.length} (network ${network.length}, disk-cache ${responses.length - network.length}) | redirects ${log.filter(x => x.kind === 'redirect').length} | canceled ${log.filter(x => x.kind === 'canceled').length} | failed ${log.filter(x => x.kind === 'failed').length} | p50 ${pct(0.5)}ms p90 ${pct(0.9)}ms | protocols ${[...new Set(responses.map(x => x.protocol))].join(',')} | hosts ${[...new Set(responses.map(x => x.host))].join(',')}`);
  log = [];
}

async function settle(maxMs) {
  const t0 = Date.now();
  await page.evaluate(limit => new Promise(resolve => {
    const app = window.__app;
    const t = setTimeout(() => resolve('timeout'), limit);
    const check = () => {
      const maps = [app.map, app.state.mode === 'compare' ? app.mapB : null].filter(Boolean);
      if (maps.every(m => m.areTilesLoaded() && !m.isMoving())) { clearTimeout(t); resolve('ok'); } else setTimeout(check, 100);
    };
    setTimeout(check, 300);
  }), maxMs);
  return Date.now() - t0;
}

await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction('window.__app && window.__app.map', { timeout: 45000 });
summarize('initial globe', await settle(60000));

await page.click('#intro-start');
await sleep(1500);
log = [];
await page.evaluate(id => window.__app.showTheater(id), THEATER);
summarize(`enter theater ${THEATER}`, await settle(90000));

await page.evaluate(() => { window.__app.exitCompare(); window.__app.clearContext(); });
await settle(60000); log = [];
await page.evaluate(() => window.__app.setRelease(window.__app.releases.length - 30));
summarize('timeline step (same view, other release)', await settle(60000));

await page.evaluate(() => window.__app.startFollow('long-march', 0));
await settle(90000); log = [];
await page.evaluate(() => document.getElementById('route-next').click());
summarize('route next stop', await settle(90000));

await browser.close();
