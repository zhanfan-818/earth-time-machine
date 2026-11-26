import puppeteer from 'puppeteer-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = 'https://earth-time-machine-jr8j745q9pi.qoder.zone/';
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const p = await browser.newPage();
await p.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1.5 });
const paleoReqs = [];
p.on('response', r => { if (r.url().includes('/paleo/')) paleoReqs.push(`${r.status()} ${r.url().split('/').pop()}`); });
p.on('requestfailed', r => { if (r.url().includes('/paleo/')) paleoReqs.push(`FAIL ${r.failure()?.errorText} ${r.url().split('/').pop()}`); });
await p.goto(URL, { waitUntil: 'networkidle2', timeout: 90000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 60000 });
await p.click('#intro-deeptime');
await sleep(3000);
for (const [id, file] of [['jurassic', '171-live-deep-jurassic'], ['permian', '170-live-deep-permian']]) {
  await p.evaluate(pid => document.querySelector(`.deep-period[data-id="${pid}"]`).click(), id);
  const t0 = Date.now();
  let ok = false;
  while (Date.now() - t0 < 90000) {
    await sleep(3000);
    const st = await p.evaluate(() => ({ a: window.__app.map.getPaintProperty('paleo-a', 'raster-opacity'), b: window.__app.map.getPaintProperty('paleo-b', 'raster-opacity') }));
    if ((st.a ?? 0) > 0.5 || (st.b ?? 0) > 0.5) { ok = true; console.log(file, 'ready after', ((Date.now() - t0) / 1000).toFixed(0) + 's', JSON.stringify(st)); break; }
  }
  if (!ok) console.log(file, 'NEVER READY (90s)');
  await sleep(2000);
  await p.screenshot({ path: `${OUT}/${file}.png` });
}
console.log('paleo requests:', paleoReqs.join(' | ') || 'NONE');
await browser.close();
