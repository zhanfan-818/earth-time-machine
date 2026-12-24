import puppeteer from 'puppeteer-core';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const browser = await puppeteer.launch({ executablePath: process.env.BROWSER_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--no-first-run', '--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const results = [];
async function check(name, fn) { try { await fn(); results.push({ name, status:'PASS' }); } catch (e) { results.push({ name,status:'FAIL',reason:e.message }); } }
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 844, height: 390, isMobile: true, hasTouch: true });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.evaluateOnNewDocument(() => localStorage.setItem('etm-guide-seen-v1', '1'));
  await page.goto(process.env.TEST_URL || 'http://127.0.0.1:5173/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => __app.map?.isStyleLoaded());
  await page.click('#intro-deeptime');
  await page.waitForFunction(() => ['a','b'].some(s => __app.map.getLayer('paleo-'+s) && __app.map.getPaintProperty('paleo-'+s,'raster-opacity') === 1), { timeout: 30000 });
  await check('减少动效偏好下深时地球不会持续自转', async () => {
    const delta = await page.evaluate(async () => { await new Promise(r=>setTimeout(r,1600)); const start=__app.map.getBearing(); await new Promise(r=>setTimeout(r,450)); return Math.abs(__app.map.getBearing()-start); });
    assert.ok(delta < .02, '检测到自动旋转角度 '+delta);
  });
  await check('宙选择器可以用键盘激活', async () => {
    await page.focus('.deep-era-head[data-id="archean"]');
    await page.keyboard.press('Enter');
    assert.equal(await page.$eval('#deep-name', e=>e.textContent),'太古宙');
  });
  await check('收起目录后不会留下可聚焦的隐藏交互', async () => {
    assert.ok(await page.$eval('#sidebar', e=>e.inert));
    assert.equal(await page.$eval('#sidebar-toggle',e=>e.getAttribute('aria-expanded')), 'false');
  });
  await check('手机横屏深时时间轴不过度挤占地球视野', async () => {
    const height = await page.$eval('#deeptime-bar',e=>e.getBoundingClientRect().height);
    assert.ok(height <= 210, '时间轴高度 '+height);
  });
  await fs.writeFile(process.env.RESULT_FILE || '.verify/accessibility-results.json', JSON.stringify(results,null,2));
  console.log(JSON.stringify(results,null,2));
} finally { await browser.close(); }
if(results.some(r=>r.status==='FAIL')) process.exitCode=1;
