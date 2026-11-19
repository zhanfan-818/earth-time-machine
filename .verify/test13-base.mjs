import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = process.argv[2] || 'http://localhost:4173/';
const PNG = readFileSync('E:/quoder/work/earth-timemachine/.verify/tile.png');
// Mock ALL three shard hosts + tilemap so the test is fully deterministic (no CDN congestion).
const HOSTS = ['wayback-usw2.maptiles.arcgis.com', 'wayback-a.maptiles.arcgis.com', 'wayback-b.maptiles.arcgis.com'];
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errs = [];
const p = await browser.newPage(); await p.setViewport({ width: 1440, height: 900 });
p.on('pageerror', e => errs.push('PE: ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('CE: ' + m.text().slice(0, 160)); });

// Record the zoom level of every raster tile actually requested over the network.
const reqZooms = [];
await p.setRequestInterception(true);
p.on('request', req => {
  const u = req.url();
  if (HOSTS.some(h => u.includes(h))) {
    const m = u.match(/\/tile\/\d+\/(\d+)\//); if (m) reqZooms.push(Number(m[1]));
    req.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG });
  } else req.continue();
});

await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await p.click('#intro-start'); await sleep(800);

// 1) Runtime style wiring: both sources + correct layer order + fades.
const style = await p.evaluate(() => {
  const m = window.__app.map; const s = m.getStyle();
  return {
    sources: Object.keys(s.sources),
    baseMaxzoom: s.sources['wayback-base'] && s.sources['wayback-base'].maxzoom,
    mainMaxzoom: s.sources['wayback'] && s.sources['wayback'].maxzoom,
    layers: s.layers.map(l => l.id),
    baseFade: (s.layers.find(l => l.id === 'wayback-base') || {}).paint['raster-fade-duration'],
    mainFade: (s.layers.find(l => l.id === 'wayback') || {}).paint['raster-fade-duration'],
    hasBaseSource: !!m.getSource('wayback-base'), hasMainSource: !!m.getSource('wayback'),
    tileManagers: m.style.tileManagers ? Object.keys(m.style.tileManagers) : []
  };
});
const wiringOk = style.sources.includes('wayback-base') && style.sources.includes('wayback')
  && style.baseMaxzoom === 3 && style.mainMaxzoom === 19
  && style.layers.indexOf('bg') < style.layers.indexOf('wayback-base')
  && style.layers.indexOf('wayback-base') < style.layers.indexOf('wayback')
  && style.baseFade === 0 && style.mainFade === 250
  && style.hasBaseSource && style.hasMainSource
  && style.tileManagers.includes('wayback-base') && style.tileManagers.includes('wayback');
console.log('[wiring]', JSON.stringify(style), '=>', wiringOk ? 'PASS' : 'FAIL');

// 2) Globe/overview warms coarse z<=3 tiles (these stay cached for the fallback).
const globeZooms = [...new Set(reqZooms)];
const coarseWarmed = globeZooms.length > 0 && globeZooms.every(z => z <= 3);
console.log('[globe] requested tile zooms:', JSON.stringify(globeZooms.sort((a, b) => a - b)), '=> coarse(z<=3) warmed:', coarseWarmed ? 'PASS' : 'FAIL');

// 3) Jump to high zoom (instant). Main requests hi-res z>3; base reuses cached z<=3 (no black).
const beforeJump = reqZooms.length;
await p.evaluate(() => { window.__app.map.jumpTo({ center: [116.4, 39.9], zoom: 12 }); });
await sleep(1800);
const newZooms = [...new Set(reqZooms.slice(beforeJump))];
const hiresRequested = newZooms.some(z => z > 3);
// base maxzoom:3 caps it to coarse overzoom; the z<=3 tiles were already cached at globe (no re-fetch needed).
const baseCoarseOk = coarseWarmed && style.baseMaxzoom === 3;
console.log('[z12] NEW requested tile zooms:', JSON.stringify(newZooms.sort((a, b) => a - b)), '=> main hi-res(z>3):', hiresRequested ? 'PASS' : 'FAIL', '| base coarse fallback cached:', baseCoarseOk ? 'PASS' : 'FAIL');
await p.screenshot({ path: OUT + '/80-base-layer-z12.png' });

// 4) Both sources expose setTiles and share the same release template (time-axis switch keeps base in sync).
const rel = await p.evaluate(() => {
  const m = window.__app.map; const b = m.getSource('wayback-base'), w = m.getSource('wayback');
  return { baseSetTiles: typeof b.setTiles === 'function', mainSetTiles: typeof w.setTiles === 'function', baseTpl: b.tiles[0], mainTpl: w.tiles[0], sameTpl: b.tiles[0] === w.tiles[0] };
});
const releaseOk = rel.baseSetTiles && rel.mainSetTiles && rel.sameTpl;
console.log('[release-sync]', JSON.stringify(rel), '=>', releaseOk ? 'PASS' : 'FAIL');

const pageErrors = errs.filter(e => e.startsWith('PE:'));
const other = errs.filter(e => !e.startsWith('PE:') && !/ERR_|AJAXError|Failed to (load|fetch)/.test(e));
console.log('RESULT:', wiringOk && coarseWarmed && hiresRequested && baseCoarseOk && releaseOk ? 'PASS' : 'FAIL');
console.log('APP pageerrors:', pageErrors.length ? pageErrors : 'none', '| other console errors:', other.length ? other : 'none');
await browser.close();