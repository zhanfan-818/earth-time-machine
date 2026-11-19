import puppeteer from 'puppeteer-core';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const OUT = 'E:\\quoder\\work\\earth-timemachine\\.verify\\shots';
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errs = [];
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
page.on('pageerror', e => errs.push('PE: ' + e.message));
await page.goto('http://localhost:5173/', { waitUntil: 'networkidle2' });
await page.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 30000 });
await sleep(1200);
await page.click('#intro-start'); await page.evaluate(() => window.__app.showTheater('aral'));
await page.waitForFunction('window.__app.mapB && window.__app.mapB.isSourceLoaded("wayback")', { timeout: 25000 }).catch(() => {});
await sleep(1500);

// Nudge variables consumed
const vars = await page.evaluate(() => {
  const cs = getComputedStyle(document.documentElement);
  return { siteAccent: cs.getPropertyValue('--site-accent').trim(), accent: cs.getPropertyValue('--accent').trim(), radius: cs.getPropertyValue('--radius').trim(), siteRadius: cs.getPropertyValue('--site-radius').trim() };
});
console.log('vars:', JSON.stringify(vars));

// AI fallback (no backend on dev server)
await page.evaluate(() => window.__app.aiCommentary());
await sleep(2000);
const ai = await page.evaluate(() => ({
  panelVisible: !document.getElementById('ai-panel').classList.contains('hidden'),
  body: document.getElementById('ai-body').textContent.slice(0, 120)
}));
console.log('ai:', JSON.stringify(ai));
await page.screenshot({ path: OUT + '\\41-ai-fallback.png' });
console.log('ERRORS:', errs.length ? errs.slice(0, 8) : 'none');
await browser.close();