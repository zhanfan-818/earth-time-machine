import puppeteer from 'puppeteer-core';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const browser = await puppeteer.launch({ executablePath: process.env.BROWSER_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--no-first-run', '--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
const tile = await fs.readFile('.verify/tile.png');
const errors = [];
const results = [];
page.on('pageerror', e => errors.push(e.message));
await page.setViewport({ width: 1440, height: 900 });
await page.setRequestInterception(true);
page.on('request', async request => {
  const url = request.url();
  if (url.includes('.maptiles.arcgis.com')) {
    if (url.includes('/tilemap/')) {
      const parts = new URL(url).pathname.split('/');
      await request.respond({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ location: { left: +parts.at(-3), top: +parts.at(-4), width: +parts.at(-1) }, select: null }) });
    } else await request.respond({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: tile });
  } else if (url.includes('/functions/v1/app')) await request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ configured: false }) });
  else await request.continue();
});
async function check(name, fn) {
  try { await fn(); results.push({ name, status: 'PASS' }); }
  catch (e) { results.push({ name, status: 'FAIL', reason: e.message }); }
}
try {
  await page.goto(process.env.TEST_URL || 'http://127.0.0.1:5173/', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__app?.map?.loaded());
  await page.click('#intro-start');
  await page.waitForFunction(() => !__app.map.isMoving());
  await check('快速进入并退出对比，不被待执行帧重新改为早期影像', async () => {
    const state = await page.evaluate(async () => {
      const a = __app; a.enterCompare({ earlyIdx: 0, lateIdx: 197 }); a.exitCompare();
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      return { mode: a.state.mode, tiles: a.map.getSource('wayback').tiles[0], current: a.releases[a.state.releaseIdx].n };
    });
    assert.equal(state.mode, 'explore'); assert.equal(state.tiles, `wayback://${state.current}/{z}/{y}/{x}`);
  });
  await page.evaluate(() => __app.enterCompare({ earlyIdx: 0, lateIdx: 197 }));
  try { await page.waitForFunction(() => __app.mapB?.loaded()); }
  catch (error) {
    console.log(await page.evaluate(() => ({ mode: __app.state.mode, mainLoaded: __app.map.loaded(), secondaryLoaded: __app.mapB.loaded(), secondaryStyle: __app.mapB.isStyleLoaded(), secondaryTiles: __app.mapB.areTilesLoaded(), moving: __app.mapB.isMoving(), sources: __app.mapB.getStyle()?.sources })));
    console.log({ errors }); throw error;
  }
  await check('热区在移动地图后不留在旧地点', async () => {
    const state = await page.evaluate(async () => {
      __app.map.jumpTo({ center: [10, 20], zoom: 7 });
      await __app.toggleHeatmap();
      const before = __app.map.getSource('heatmap')?.coordinates;
      __app.map.jumpTo({ center: [50, 30], zoom: 7 });
      await __app.toggleHeatmap(); await __app.toggleHeatmap();
      return { before, after: __app.map.getSource('heatmap')?.coordinates };
    });
    assert.ok(state.after); assert.notDeepEqual(state.after, state.before);
  });
  await check('相同影像的粗扫不宣称发现最大变化', async () => {
    const state = await page.evaluate(async () => {
      __app.setCompareEarly(0); __app.setCompareLate(197);
      await __app.diffScan();
      return { early: __app.state.compare.earlyIdx, late: __app.state.compare.lateIdx, message: document.querySelector('#toast').textContent };
    });
    assert.equal(state.early, 0); assert.equal(state.late, 197); assert.doesNotMatch(state.message, /变化最大的时刻/);
  });
  await check('浏览器无未捕获应用错误', async () => assert.deepEqual(errors, []));
  await fs.writeFile(process.env.RESULT_FILE || '.verify/behavior-results.json', JSON.stringify({ fixture: '本地同一瓦片，非真实影像质量验证', results }, null, 2));
  console.log(JSON.stringify(results, null, 2));
} finally { await browser.close(); }
if (results.some(r => r.status === 'FAIL')) process.exitCode = 1;
