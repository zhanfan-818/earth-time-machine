import puppeteer from 'puppeteer-core';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errs = [];
page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
page.on('pageerror', e => errs.push('PE: ' + e.message));
await page.goto('http://localhost:5173/', { waitUntil: 'networkidle2' });
await page.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 30000 });
await page.click('#intro-start');
await page.evaluate(() => window.__app.showTheater('aral'));
await new Promise(r => setTimeout(r, 6000));
const dbg = await page.evaluate(() => {
  const a = window.__app;
  const cb = document.querySelector('#mapB canvas');
  return {
    mapBexists: !!a.mapB,
    mapBloaded: a.mapB?.loaded(),
    mapBsrcLoaded: a.mapB?.isSourceLoaded?.('wayback'),
    mapBcanvas: cb ? [cb.width, cb.height] : null,
    mapBcontainer: [document.getElementById('mapB').clientWidth, document.getElementById('mapB').clientHeight],
    mapBclip: document.getElementById('mapB').style.clipPath,
    mapBzoom: a.mapB?.getZoom(),
    mapBcenter: a.mapB?.getCenter(),
    mapAloaded: a.map.loaded(),
    mapAsrc: a.map.isSourceLoaded('wayback'),
    split: a.state.compare.split
  };
});
console.log(JSON.stringify(dbg, null, 1));
console.log('ERRS:', errs.slice(0, 8));
await browser.close();