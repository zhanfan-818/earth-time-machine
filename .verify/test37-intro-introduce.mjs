import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = process.argv[2] || 'http://localhost:4175/';
const PNG = readFileSync('E:/quoder/work/earth-timemachine/.verify/tile.png');
const HOSTS = ['wayback-usw2.maptiles.arcgis.com', 'wayback-a.maptiles.arcgis.com', 'wayback-b.maptiles.arcgis.com'];
function wavDataUrl() {
  const rate = 8000, n = Math.floor(rate * 1.2);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(i / rate * 2 * Math.PI * 440) * 9000), 44 + i * 2);
  return 'data:audio/wav;base64,' + buf.toString('base64');
}
const WAV = wavDataUrl();
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl', '--autoplay-policy=no-user-gesture-required'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errs = []; const ttsCalls = [];
const p = await browser.newPage(); await p.setViewport({ width: 1440, height: 900 });
p.on('pageerror', e => errs.push('PE: ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('CE: ' + m.text().slice(0, 140)); });
await p.setRequestInterception(true);
p.on('request', req => {
  const u = req.url();
  if (HOSTS.some(h => u.includes(h))) return req.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG });
  if (u.includes('/functions/v1/app') && req.method() === 'POST') {
    const body = JSON.parse(req.postData() || '{}');
    if (body.mode === 'tts') { ttsCalls.push(body); return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, url: WAV, voice: body.voice }) }); }
    return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, reply: '好的。', action: null }) });
  }
  return req.continue();
});
const boot = async () => {
  await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
  await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
  await sleep(600);
};
await boot();
const results = [];
const check = (name, cond, info = '') => { results.push(!!cond); console.log(`[${name}]`, cond ? 'PASS' : 'FAIL', info); };
const welcomeCount = () => p.evaluate(() => [...document.querySelectorAll('#agent-bubbles .agent-bub')].filter(n => n.textContent.includes('你好，我是千问时光向导')).length);
const stackHidden = () => p.evaluate(() => document.getElementById('agent-stack').classList.contains('hidden'));

// 1) 开场界面上不自我介绍
check('intro visible at boot', await p.evaluate(() => !document.getElementById('intro').classList.contains('hidden')));
check('no speech before entry', ttsCalls.length === 0 && (await stackHidden()), JSON.stringify({ calls: ttsCalls.length }));
check('ball inert during intro', await p.evaluate(() => document.getElementById('agent-ball').inert === true));

// 2) 从开场进入现代模式：自动自我介绍（气泡+语音+摆球）
await p.evaluate(() => document.getElementById('intro-start').click()); await sleep(250);
check('ball wiggle on entry', await p.evaluate(() => document.getElementById('agent-ball').classList.contains('agent-wiggle')));
await sleep(600);
check('stack auto-opens with intro', !(await stackHidden()) && (await welcomeCount()) >= 1, 'bubbles ' + (await welcomeCount()));
let s = await p.evaluate(() => window.__app.voiceState());
check('intro speaks', s.speaking === true && ttsCalls.length === 1 && ttsCalls[0].text.includes('千问时光向导'), JSON.stringify({ s, n: ttsCalls.length }));
check('no keyboard focus steal on auto intro', await p.evaluate(() => document.activeElement?.id !== 'agent-quick-input'));
await p.screenshot({ path: OUT + '/99-intro-auto-introduce.png' });
await sleep(1600);

// 3) 现代 -> 演化：不再自我介绍
const callsBefore = ttsCalls.length;
await p.evaluate(() => document.getElementById('btn-deeptime').click()); await sleep(2600);
check('in deeptime', await p.evaluate(() => window.__app.state.mode === 'deeptime'));
check('no re-intro on modern->deep', ttsCalls.length === callsBefore && (await welcomeCount()) === 1, JSON.stringify({ calls: ttsCalls.length - callsBefore, welcome: await welcomeCount() }));

// 4) 演化 -> 现代：仍不重复
await p.evaluate(() => document.getElementById('deep-exit').click()); await sleep(2400);
check('no re-intro on deep->modern', ttsCalls.length === callsBefore && (await welcomeCount()) === 1, JSON.stringify({ calls: ttsCalls.length - callsBefore }));

// 5) 之后手动开面板：欢迎语只有一条
await p.evaluate(() => document.getElementById('agent-ball').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))); await sleep(700);
check('single welcome in panel history', (await p.evaluate(() => [...document.querySelectorAll('#agent-messages .agent-msg')].filter(n => n.textContent.includes('你好，我是千问时光向导')).length)) === 1);
check('no extra speech on manual open', ttsCalls.length === callsBefore);

// 6) 重载后从开场直接进演化：同样只介绍一次
await boot();
check('fresh session intro silent', ttsCalls.length === callsBefore && (await stackHidden()));
await p.evaluate(() => document.getElementById('intro-deeptime').click()); await sleep(900);
s = await p.evaluate(() => window.__app.voiceState());
check('deep entry from intro introduces', await p.evaluate(() => window.__app.state.mode === 'deeptime') && !(await stackHidden()) && ttsCalls.length === callsBefore + 1 && s.speaking === true, JSON.stringify({ mode: 'deeptime', calls: ttsCalls.length - callsBefore, s }));
await p.screenshot({ path: OUT + '/99-intro-deep-introduce.png' });
await sleep(1500);
await p.evaluate(() => document.getElementById('deep-exit').click()); await sleep(2400);
check('deep->modern after intro stays silent', ttsCalls.length === callsBefore + 1 && (await welcomeCount()) === 1);

// 7) 移动端：自动介绍气泡不超屏、不抢焦点
await p.setViewport({ width: 390, height: 780 }); await boot();
await p.evaluate(() => document.getElementById('intro-start').click()); await sleep(900);
const mob = await p.evaluate(() => {
  const r = document.getElementById('agent-stack').getBoundingClientRect();
  return { right: r.right, left: r.left, hidden: document.getElementById('agent-stack').classList.contains('hidden'), focus: document.activeElement?.id, docW: document.documentElement.scrollWidth };
});
check('mobile auto intro within viewport', !mob.hidden && mob.right <= 391 && mob.left >= -1 && mob.docW <= 391 && mob.focus !== 'agent-quick-input', JSON.stringify(mob));
await p.screenshot({ path: OUT + '/99-intro-mobile-introduce.png' });

const pageErrors = errs.filter(e => e.startsWith('PE:'));
const other = errs.filter(e => !e.startsWith('PE:') && !/ERR_|AJAXError|Failed to (load|fetch)/.test(e));
const passed = results.every(Boolean);
console.log('RESULT:', passed ? 'PASS' : 'FAIL', `(${results.filter(Boolean).length}/${results.length})`);
console.log('APP pageerrors:', pageErrors.length ? pageErrors : 'none', '| other console errors:', other.length ? other : 'none');
await browser.close();
process.exit(passed && pageErrors.length === 0 ? 0 : 1);