import puppeteer from 'puppeteer-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = process.argv[2] || 'https://earth-time-machine-jr8j745q9pi.qoder.zone/';
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl', '--autoplay-policy=no-user-gesture-required'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const p = await browser.newPage(); await p.setViewport({ width: 1440, height: 900 });
const errs = [];
p.on('pageerror', e => errs.push('PE: ' + e.message));
p.on('console', m => {
  if (m.type() !== 'error') return;
  const t = m.text();
  // headless 访问同源 functions 被平台反bot 403（真浏览器正常），不计为缺陷
  if (/403/.test(t) && (m.location()?.url || '').includes('/functions/v1/app')) return;
  errs.push('CE: ' + t.slice(0, 140));
});
const results = [];
const check = (name, cond, info = '') => { results.push(!!cond); console.log(`[${name}]`, cond ? 'PASS' : 'FAIL', info); };
await p.goto(URL, { waitUntil: 'networkidle2', timeout: 90000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 60000 });
await sleep(800);
const ev = fn => p.evaluate(fn);
const mode = () => ev(() => window.__app.state.mode);

check('live boots without page errors', errs.length === 0, errs.join(' | '));
check('intro visible', await ev(() => !document.getElementById('intro').classList.contains('hidden')));
await ev(() => document.getElementById('intro-start').click()); await sleep(900);
check('⑥ intro auto-introduce bubble', await ev(() => [...document.querySelectorAll('#agent-bubbles .agent-bub')].some(n => n.textContent.includes('你好，我是千问时光向导'))));
check('⑤ voice controls present', await ev(() => !!document.querySelector('#agent-stack .agent-voicebar.mini') && document.querySelectorAll('#agent-panel .agent-voice-select option').length === 7));

await ev(() => document.getElementById('btn-compare').click()); await sleep(500);
const toast = await ev(() => ({ text: document.getElementById('toast').textContent, show: document.getElementById('toast').classList.contains('show'), hint: document.getElementById('interaction-hint').classList.contains('hidden') }));
check('⑦ compare toast rotate sentence', toast.show && toast.text.includes('按住 Shift 拖动滑杆可旋转分割线，双击回正'), toast.text);
check('⑦ intro hint dismissed under toast', toast.hint);
await p.screenshot({ path: OUT + '/99-live-seven-compare.png' });
await ev(() => document.getElementById('btn-compare').click()); await sleep(400);
check('compare exits to explore', (await mode()) === 'explore', await mode());

await ev(() => document.getElementById('btn-deeptime').click()); await sleep(1200);
const deep = await ev(() => ({
  deeptime: document.body.classList.contains('deeptime'),
  modern: !!document.querySelector('.deep-modern .deep-era-head'),
  singles: document.querySelectorAll('.deep-era-head.deep-era-single').length,
  play: document.getElementById('deep-play').textContent.trim(),
  next: document.getElementById('deep-next').textContent.trim(),
  globeHidden: getComputedStyle(document.getElementById('tool-globe')).display === 'none'
}));
check('① modern block at era tail', deep.deeptime && deep.modern, JSON.stringify(deep));
check('② single-eon stretched heads', deep.singles >= 4, 'singles ' + deep.singles);
check('③ play square / next single triangle', deep.play === '■' && deep.next === '▶', JSON.stringify({ play: deep.play, next: deep.next }));
check('⑦-era globe button hidden in deeptime', deep.globeHidden);
await ev(() => document.querySelector('.deep-modern .deep-era-head').click()); await sleep(900);
check('① modern block exits deeptime', (await mode()) !== 'deeptime', await mode());

await ev(() => document.getElementById('sidebar-toggle').click()); await sleep(400);
await ev(() => document.querySelector('.sidebar-tab[data-panel="panel-routes"]').click()); await sleep(400);
await ev(() => document.querySelector('#route-list .route-item').click()); await sleep(600);
await ev(() => document.querySelector('#context-card .route-stop-link').click()); await sleep(1500);
const fol = await ev(() => ({ mode: window.__app.state.mode, follow: !!window.__app.state.follow }));
check('④ route entry stays explore', fol.follow && fol.mode === 'explore', JSON.stringify(fol));
await ev(() => document.getElementById('route-exit').click()); await sleep(500);
check('route exit clears follow', await ev(() => !window.__app.state.follow));
check('no page errors across live flow', errs.length === 0, errs.join(' | '));
await browser.close();
const failed = results.filter(r => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);