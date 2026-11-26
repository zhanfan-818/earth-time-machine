import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = process.argv[2] || 'http://localhost:4175/';
const PNG = readFileSync('E:/quoder/work/earth-timemachine/.verify/tile.png');
const HOSTS = ['wayback-usw2.maptiles.arcgis.com', 'wayback-a.maptiles.arcgis.com', 'wayback-b.maptiles.arcgis.com'];

// 0.9s 正弦波 WAV（data URL），模拟千问 TTS 返回的音频
function wavDataUrl() {
  const rate = 8000, secs = 0.9, n = Math.floor(rate * secs);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(i / rate * 2 * Math.PI * 440) * 9000), 44 + i * 2);
  return 'data:audio/wav;base64,' + buf.toString('base64');
}
const WAV = wavDataUrl();
const VISION_TEXT = 'AI 解说测试：水体扩大，植被减少。';

const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl', '--autoplay-policy=no-user-gesture-required'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errs = [];
const ttsCalls = [];
let ttsFail = false;
const p = await browser.newPage(); await p.setViewport({ width: 1440, height: 900 });
p.on('pageerror', e => errs.push('PE: ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('CE: ' + m.text().slice(0, 140)); });
await p.evaluateOnNewDocument(() => {
  window.__spoken = []; window.__synthCancelled = 0;
  const stub = {
    speak: u => { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 500); },
    cancel: () => { window.__synthCancelled++; },
    getVoices: () => [{ lang: 'zh-CN', name: 'stub-zh' }],
    addEventListener() {}, removeEventListener() {},
  };
  Object.defineProperty(window, 'speechSynthesis', { value: stub, configurable: true });
});
await p.setRequestInterception(true);
p.on('request', req => {
  const u = req.url();
  if (HOSTS.some(h => u.includes(h))) return req.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG });
  if (u.includes('/functions/v1/app') && req.method() === 'POST') {
    const body = JSON.parse(req.postData() || '{}');
    if (body.mode === 'tts') {
      ttsCalls.push(body);
      return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(ttsFail ? { ok: false, error: 'service_not_configured' } : { ok: true, url: WAV, voice: body.voice }) });
    }
    if (body.mode === 'chat') return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, reply: '好的，带你去深圳。', action: null }) });
    return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, text: VISION_TEXT }) });
  }
  return req.continue();
});
await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await p.evaluate(() => { document.getElementById('intro').classList.add('hidden'); window.__app.map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 }); }); await sleep(600);

const results = [];
const check = (name, cond, info = '') => { results.push(!!cond); console.log(`[${name}]`, cond ? 'PASS' : 'FAIL', info); };
const vs = () => p.evaluate(() => window.__app.voiceState());
const send = async text => { await p.evaluate(t => { const i = document.getElementById('agent-input'); i.value = t; document.getElementById('agent-form').requestSubmit(); }, text); };

// 1) 左键球开气泡栈：欢迎语自动朗读（千问 TTS 路径）
await p.evaluate(() => document.getElementById('agent-ball').click()); await sleep(700);
let s = await vs();
check('voice default on', s.on === true, JSON.stringify(s));
check('welcome speaks via qwen tts', s.speaking === true && s.engine === 'qwen', JSON.stringify(s));
check('tts payload carries welcome text', ttsCalls.length === 1 && ttsCalls[0].text.includes('千问时光向导') && ttsCalls[0].voice === 'Cherry', JSON.stringify(ttsCalls[0] || null));
check('ball speaking animation', await p.evaluate(() => document.getElementById('agent-ball').classList.contains('speaking')));
check('mini mute control visible on stack', await p.evaluate(() => { const b = document.querySelector('#agent-stack .agent-voice-toggle'); if (!b) return false; const r = b.getBoundingClientRect(); return r.width > 10 && r.height > 10; }));
await p.screenshot({ path: OUT + '/99-voice-speaking.png' });
await sleep(1400);
s = await vs();
check('speech ends cleanly', s.speaking === false && s.engine === 'idle', JSON.stringify(s));
check('ball animation cleared', await p.evaluate(() => !document.getElementById('agent-ball').classList.contains('speaking')));

// 2) 右键开完整面板：音色库选择器 + 顶部静音开关
await p.evaluate(() => document.getElementById('agent-ball').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))); await sleep(600);
const bar = await p.evaluate(() => {
  const b = document.querySelector('#agent-panel .agent-voicebar');
  if (!b) return null;
  const sel = b.querySelector('select'); const tog = b.querySelector('.agent-voice-toggle');
  const r = b.getBoundingClientRect();
  return { opts: sel ? sel.options.length : 0, value: sel?.value, togVisible: tog && tog.getBoundingClientRect().width > 10, note: b.querySelector('.agent-voice-note')?.textContent, w: r.width, panelW: document.getElementById('agent-panel').getBoundingClientRect().width };
});
check('panel voicebar present', !!bar && bar.togVisible, JSON.stringify(bar));
check('7 preset voices offered', bar && bar.opts === 7 && bar.value === 'Cherry', JSON.stringify(bar && { opts: bar.opts, value: bar.value }));
check('voicebar fits panel', bar && bar.w <= bar.panelW + 1, JSON.stringify(bar && { w: bar.w, p: bar.panelW }));
check('idle note names tts library', bar && /千问 TTS/.test(bar.note || ''), bar && bar.note);

// 3) 换音色后聊天回复用所选音色朗读
await p.select('#agent-panel .agent-voice-select', 'Ethan');
await send('带我去深圳'); await sleep(400);
s = await vs();
check('chat reply speaks', s.speaking === true, JSON.stringify(s));
check('selected voice forwarded', ttsCalls.at(-1).voice === 'Ethan' && ttsCalls.at(-1).text.includes('深圳'), JSON.stringify(ttsCalls.at(-1)));
check('voice persisted', await p.evaluate(() => localStorage.getItem('etm-voice-id')) === 'Ethan');

// 4) 朗读中一键静音：立即停 + 持久化
await p.evaluate(() => document.querySelector('#agent-panel .agent-voice-toggle').click()); await sleep(300);
s = await vs();
check('mute stops speech instantly', s.on === false && s.speaking === false, JSON.stringify(s));
check('mute persisted', await p.evaluate(() => localStorage.getItem('etm-voice-on')) === '0');
check('mini toggle synced', await p.evaluate(() => document.querySelector('#agent-stack .agent-voice-toggle')?.getAttribute('aria-pressed')) === 'false');

// 5) 重载后保持静音：欢迎语不再发声
const callsBefore = ttsCalls.length;
await p.reload({ waitUntil: 'networkidle2' }); await sleep(800);
await p.evaluate(() => document.getElementById('intro').classList.add('hidden'));
await p.evaluate(() => document.getElementById('agent-ball').click()); await sleep(700);
s = await vs();
check('mute survives reload', s.on === false && s.speaking === false && ttsCalls.length === callsBefore, JSON.stringify({ s, calls: ttsCalls.length - callsBefore }));

// 6) 重新开启 + TTS 不可用时降级浏览器本地语音
await p.evaluate(() => document.querySelector('#agent-stack .agent-voice-toggle').click()); await sleep(200);
ttsFail = true;
await p.evaluate(() => document.getElementById('agent-ball').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))); await sleep(500);
await send('侏罗纪'); await sleep(400);
s = await vs();
const spoken = await p.evaluate(() => window.__spoken);
check('fallback to browser voice', s.engine === 'local' && s.speaking === true && spoken.some(t => t.includes('深圳') || t.includes('侏罗纪')), JSON.stringify({ s, spoken: spoken.slice(-2) }));
await sleep(900);
check('local speech ends cleanly', (await vs()).speaking === false);
ttsFail = false;

// 7) AI 解说成功后朗读解说文本；取消解说立即停声
await p.evaluate(() => window.__app.startFollow('long-march', 3)); await sleep(3200);
await p.evaluate(() => { const b = [...document.querySelectorAll('#context-card button')].find(x => x.textContent.trim() === '今昔对比'); b?.click(); }); await sleep(3000);
await p.evaluate(() => { const b = [...document.querySelectorAll('#context-card button')].find(x => x.textContent.includes('AI 解说')); b?.click(); }); await sleep(500);
s = await vs();
check('commentary speaks', s.speaking === true && ttsCalls.at(-1).text === VISION_TEXT, JSON.stringify({ s, last: ttsCalls.at(-1)?.text }));
await p.evaluate(() => window.__app.cancelAI()); await sleep(300);
check('cancelAI stops speech', (await vs()).speaking === false);

// 8) 移动端布局：语音条不超屏、开关可达
await p.setViewport({ width: 390, height: 780 }); await sleep(700);
await p.evaluate(() => { if (document.getElementById('agent-panel').classList.contains('hidden')) document.getElementById('agent-ball').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })); }); await sleep(600);
const mob = await p.evaluate(() => {
  const b = document.querySelector('#agent-panel .agent-voicebar'); const r = b?.getBoundingClientRect();
  const t = b?.querySelector('.agent-voice-toggle')?.getBoundingClientRect();
  return { barW: r?.width, barRight: r?.right, togW: t?.width, docW: document.documentElement.scrollWidth, panelHidden: document.getElementById('agent-panel').classList.contains('hidden') };
});
check('mobile voicebar within viewport', !mob.panelHidden && mob.barRight <= 391 && mob.togW > 10 && mob.docW <= 391, JSON.stringify(mob));
await p.screenshot({ path: OUT + '/99-voice-mobile.png' });

const pageErrors = errs.filter(e => e.startsWith('PE:'));
const other = errs.filter(e => !e.startsWith('PE:') && !/ERR_|AJAXError|Failed to (load|fetch)/.test(e));
const passed = results.every(Boolean);
console.log('RESULT:', passed ? 'PASS' : 'FAIL', `(${results.filter(Boolean).length}/${results.length})`);
console.log('APP pageerrors:', pageErrors.length ? pageErrors : 'none', '| other console errors:', other.length ? other : 'none');
await browser.close();
process.exit(passed && pageErrors.length === 0 ? 0 : 1);