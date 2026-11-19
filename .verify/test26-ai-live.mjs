import puppeteer from 'puppeteer-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = process.argv[2] || 'https://earth-time-machine-jr8j745q9pi.qoder.zone/';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const p = await browser.newPage();
await p.setViewport({ width: 1440, height: 900 });
const errors = [];
p.on('pageerror', e => errors.push('pageerror: ' + e.message));
await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await p.click('#intro-start');
await sleep(1500);
await p.click('.theater-item[data-id="aral"]');
await p.waitForFunction('window.__app.state.mode === "compare"', { timeout: 20000 });
await sleep(5000);
const health = await p.evaluate(async () => (await fetch('/functions/v1/app')).json());
console.log('health', JSON.stringify(health));
if (health.code === 'BOT_DETECTED') {
  console.log('ENV-BLOCKED: Sites gateway anti-bot rejects headless Function calls; verify service level via curl POST with same-origin Origin, UI via real browser.');
  await browser.close();
  process.exit(2);
}
if (health.configured !== true) { console.log('FAIL configured'); await browser.close(); process.exit(1); }
await p.evaluate(() => {
  const btns = [...document.querySelectorAll('#context-card button')];
  const b = btns.find(x => x.textContent.trim() === 'AI 解说');
  if (!b) throw new Error('AI button not found');
  b.click();
});
await p.waitForFunction(() => {
  const panel = document.getElementById('ai-panel');
  return panel && !panel.classList.contains('hidden') && (panel.querySelector('.ai-text') || panel.querySelector('.ai-error'));
}, { timeout: 90000 });
const result = await p.evaluate(() => ({
  text: document.querySelector('#ai-panel .ai-text')?.textContent || '',
  error: document.querySelector('#ai-panel .ai-error')?.textContent || '',
  badge: document.querySelector('#ai-panel .ai-badge')?.textContent || '',
  dates: document.querySelector('#ai-panel .ai-dates')?.textContent || ''
}));
await sleep(800);
await p.screenshot({ path: `${OUT}/live-ai-commentary.png` });
console.log('badge:', result.badge);
console.log('dates:', result.dates);
console.log('text:', result.text);
console.log('error:', result.error);
console.log('pageerrors:', errors.length ? errors.join(' | ') : 'none');
const pass = result.text.length > 10 && !result.error && result.badge.includes('AI 生成') && errors.length === 0;
console.log(pass ? 'PASS ai-commentary end-to-end' : 'FAIL ai-commentary end-to-end');
await browser.close();
process.exit(pass ? 0 : 1);