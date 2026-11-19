import puppeteer from 'puppeteer-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = process.argv[2] || 'http://localhost:4175/';
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const p = await browser.newPage(); await p.setViewport({ width: 1440, height: 900 });
await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await p.click('#intro-deeptime'); await sleep(2200);
const waitTex = (key) => p.waitForFunction((k) => {
  const m = window.__app.map;
  for (const s of ['a', 'b']) {
    const src = m.getSource('paleo-' + s);
    if (src && src.tiles && src.tiles[0].includes(`paleo://${k}/`) && m.getPaintProperty('paleo-' + s, 'raster-opacity') > 0.9) return true;
  }
  return false;
}, { timeout: 25000 }, key);
for (const [id, key] of [['quaternary', 't0000'], ['permian', 't0270'], ['carboniferous', 't0330'], ['triassic', 't0225']]) {
  await p.click(`.deep-period[data-id="${id}"]`);
  await waitTex(key); await sleep(1200);
  await p.screenshot({ path: `${OUT}/120-${id}.png` });
  console.log('shot', id);
}
await p.evaluate(() => window.__app.map.easeTo({ center: [180, 25], duration: 1200 }));
await sleep(2000);
await p.screenshot({ path: `${OUT}/121-seam-quaternary.png` });
await p.click('.deep-period[data-id="permian"]'); await waitTex('t0270'); await sleep(1000);
await p.screenshot({ path: `${OUT}/122-seam-permian.png` });
await p.evaluate(() => window.__app.map.easeTo({ center: [0, 78], zoom: 2.2, duration: 1200 }));
await sleep(2000);
await p.screenshot({ path: `${OUT}/123-pole-permian.png` });
console.log('done');
await browser.close();