import puppeteer from 'puppeteer-core';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const OUT = 'E:\\quoder\\work\\earth-timemachine\\.verify\\shots';
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errs = [];

async function probe(width, tag) {
  const m = await browser.newPage();
  await m.setViewport({ width, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  m.on('pageerror', e => errs.push(tag + ' PE: ' + e.message));
  await m.goto('http://localhost:5173/', { waitUntil: 'networkidle2' });
  await m.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 30000 });
  await sleep(1200);
  await m.click('#intro-start'); await m.evaluate(() => window.__app.showTheater('aral'));
  await m.waitForFunction('window.__app.mapB && window.__app.mapB.isSourceLoaded("wayback")', { timeout: 25000 }).catch(() => {});
  await sleep(2200);
  await m.screenshot({ path: OUT + `\\40-mobile-${width}.png` });
  const geo = await m.evaluate(() => {
    const r = id => { const e = document.getElementById(id); if (!e) return null; const b = e.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom), w: Math.round(b.width) }; };
    const toggle = document.getElementById('sidebar-toggle').getBoundingClientRect();
    const early = r('early-select'), late = r('late-select'), exit = r('compare-exit');
    const overflow = (early && early.l < 0) || (late && late.r > window.innerWidth) || (exit && exit.r > window.innerWidth);
    const overlapToggle = early && early.l < toggle.right && early.t < toggle.bottom && early.b > toggle.top;
    return { innerW: window.innerWidth, early, late, exit, toggleRight: Math.round(toggle.right), overflow, overlapToggle,
      earlyText: document.getElementById('early-select').selectedOptions[0]?.textContent,
      lateText: document.getElementById('late-select').selectedOptions[0]?.textContent };
  });
  console.log(`[${width}]`, JSON.stringify(geo));
  await m.close();
  return geo;
}

const a = await probe(390, '390');
const b = await probe(360, '360');
console.log('ERRORS:', errs.length ? errs.slice(0, 8) : 'none');
const ok = !a.overflow && !b.overflow && !a.overlapToggle && !b.overlapToggle;
console.log(ok ? 'LAYOUT OK' : 'LAYOUT FAIL');
await browser.close();