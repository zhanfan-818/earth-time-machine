import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const PNG = readFileSync('E:/quoder/work/earth-timemachine/.verify/tile.png');
const HOSTS = ['wayback-usw2.maptiles.arcgis.com', 'wayback-a.maptiles.arcgis.com', 'wayback-b.maptiles.arcgis.com'];
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const p = await browser.newPage(); await p.setViewport({ width: 1000, height: 800 });
p.on('console', m => { const t = m.text(); if (t.startsWith('[paleo]') || m.type() === 'error') console.log('[console]', m.type(), t.slice(0, 200)); });
p.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 300)));
await p.setRequestInterception(true);
p.on('request', req => { const u = req.url(); if (HOSTS.some(h => u.includes(h))) req.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG }); else req.continue(); });
await p.goto('http://localhost:4175/', { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await p.click('#intro-deeptime'); await sleep(2500);
await p.evaluate(() => document.querySelector('.deep-period[data-id="jurassic"]').click());
await sleep(2500);
for (const [lng, lat, z, tag] of [[180, 0, 2.2, 'anti'], [0, 0, 2.2, 'prime'], [180, 60, 4.0, 'zoom']]) {
  await p.evaluate(([ln, la, zz]) => { const m = window.__app.map; m.stop(); m.jumpTo({ zoom: zz, center: [ln, la], bearing: 0, pitch: 0 }); }, [lng, lat, z]);
  await sleep(4000);
  const info = await p.evaluate(async () => {
    const m = window.__app.map;
    const dump = id => {
      const s = m.getSource(id);
      if (!s) return null;
      const styleObj = m.style || m._style;
      const sc = styleObj && styleObj.sourceCaches ? styleObj.sourceCaches[id] : null;
      if (!sc) return { noCache: true, mapKeys: Object.keys(m).filter(k => /style|cache/i.test(k)), srcKeys: Object.keys(s) };
      const tiles = sc._tiles ? Object.values(sc._tiles).map(t => ({ id: t.tileID?.key, state: t.state, hasTex: !!t.texture })) : [];
      return { type: s.type, tiles: tiles.slice(0, 40), count: tiles.length, loaded: m.isSourceLoaded(id), scKeys: Object.keys(sc) };
    };
    const bmp = await createImageBitmap(await (await fetch('paleo/t0170.jpg')).blob());
    return {
      zoom: m.getZoom(), center: m.getCenter(), master: [bmp.width, bmp.height],
      layers: m.getStyle().layers.filter(l => /paleo|wayback/.test(l.id)).map(l => ({ id: l.id, vis: l.layout?.visibility, op: l.paint?.['raster-opacity'] })),
      a: dump('paleo-a'), b: dump('paleo-b'),
      bg: m.getStyle().layers.find(l => l.type === 'background')?.paint
    };
  });
  console.log('===', tag, JSON.stringify(info, null, 1).slice(0, 3000));
  await p.screenshot({ path: `${OUT}/dbg-${tag}.png` });
}
await browser.close();