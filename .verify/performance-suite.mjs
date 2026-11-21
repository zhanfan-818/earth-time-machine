import puppeteer from 'puppeteer-core';
import fs from 'node:fs/promises';
const label = process.env.RUN_LABEL || 'baseline';
const browser = await puppeteer.launch({ executablePath: process.env.BROWSER_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--no-first-run', '--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const results = [];
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844, isMobile: true, hasTouch: true }, { width: 844, height: 390, isMobile: true, hasTouch: true }]) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setViewport({ ...viewport, deviceScaleFactor: 1 });
    await page.goto(process.env.TEST_URL || 'http://127.0.0.1:5173/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => __app.map?.isStyleLoaded());
    await page.click('#intro-deeptime');
    await page.waitForFunction(() => ['a', 'b'].some(s => __app.map.getLayer('paleo-' + s) && __app.map.getPaintProperty('paleo-' + s, 'raster-opacity') === 1), { timeout: 30000 });
    const stats = await page.evaluate(async () => {
      const frames = []; let last = performance.now(); const start = last;
      await new Promise(resolve => { function frame(now) { frames.push(now - last); last = now; if (now - start < 2500) requestAnimationFrame(frame); else resolve(); } requestAnimationFrame(frame); });
      const sorted = frames.toSorted((a,b) => a-b);
      const boxes = Object.fromEntries(['deeptime-bar','context-card','sidebar','deep-play','deep-exit'].map(id => { const e=document.getElementById(id), r=e.getBoundingClientRect(); return [id,{ x:r.x,y:r.y,width:r.width,height:r.height,visible:!!r.width&&!!r.height }]; }));
      return { frames: frames.length, averageMs: frames.reduce((a,b)=>a+b,0)/frames.length, p95Ms: sorted[Math.floor(sorted.length*.95)], longFrames:frames.filter(x=>x>50).length, heapBytes:performance.memory?.usedJSHeapSize, viewport:{width:innerWidth,height:innerHeight}, boxes, scrollWidth:document.documentElement.scrollWidth, firstPaint:performance.getEntriesByName('first-contentful-paint')[0]?.startTime };
    });
    await page.screenshot({ path: `.verify/shots/${label}-settled-${viewport.width}.png` });
    results.push({ viewport, stats, errors });
    await page.close();
  }
  await fs.writeFile(`.verify/${label}-performance.json`, JSON.stringify({ environment:'本机隔离Edge，SwiftShader软件渲染；非真实低端设备性能承诺', results },null,2));
  console.log(JSON.stringify(results,null,2));
} finally { await browser.close(); }
