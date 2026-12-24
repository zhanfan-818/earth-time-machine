// test40：AI 解说三场景（single/compare/paleo）+ 千问球 geo 导航（内置区划索引 / 索引外地名走 Photon / 失败提示 / 大城市本地）
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = process.argv[2] || 'http://localhost:4175/';
const PNG = readFileSync('E:/quoder/work/earth-timemachine/.verify/tile.png');
const HOSTS = ['wayback-usw2.maptiles.arcgis.com', 'wayback-a.maptiles.arcgis.com', 'wayback-b.maptiles.arcgis.com'];

const VISION_TEXT = 'AI 解说测试：画面格局稳定，可见水体与建成区。';
const visionPosts = [], chatPosts = [], aiRequests = [], photonLog = [];
let photonMode = 'ok'; // ok | empty | down

const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl', '--autoplay-policy=no-user-gesture-required'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errs = [];
const p = await browser.newPage(); await p.setViewport({ width: 1440, height: 900 });
p.on('pageerror', e => errs.push('PE: ' + e.message));
p.on('console', m => { if (m.type() === 'error' && !m.location()?.url?.includes('/functions/v1/app') && !m.text().includes('Failed to load resource') && !m.text().includes('photon.komoot.io')) errs.push('CE: ' + m.text().slice(0, 140)); });
await p.evaluateOnNewDocument(() => {
  const stub = { speak() {}, cancel() {}, getVoices: () => [], addEventListener() {}, removeEventListener() {} };
  Object.defineProperty(window, 'speechSynthesis', { value: stub, configurable: true });
});
await p.setRequestInterception(true);
p.on('request', req => {
  const u = new URL2(req.url());
  if (HOSTS.some(h => req.url().includes(h))) return req.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: PNG });
  if (u.pathname === '/functions/v1/app' && req.method() === 'POST') {
    const raw = req.postData() || '';
    const body = JSON.parse(raw);
    const requestOrigin = req.headers()['origin'] || '';
    if (body.mode === 'tts') return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'service_not_configured' }) });
    aiRequests.push({ mode: body.mode, raw, origin: requestOrigin, expectedOrigin: u.origin });
    if (body.mode === 'chat') {
      chatPosts.push(body);
      const last = body.messages?.at(-1)?.content || '';
      const m = /丽江|故宫|商丘|东京/.exec(last);
      const id = m ? m[0] : null;
      return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({
        ok: true, reply: id ? `好，带你去${id}。` : '好，带你去深圳。', action: id ? { type: 'geo', id } : null,
      }) });
    }
    visionPosts.push(body);
    return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, text: VISION_TEXT }) });
  }
  if (u.hostname === 'photon.komoot.io') {
    if (photonMode === 'down') return req.abort();
    const q = u.searchParams.get('q') || '';
    photonLog.push(q);
    const features = photonMode === 'empty' ? [] : [{ geometry: { type: 'Point', coordinates: [100.23, 26.87] }, properties: { name: q, osm_key: 'place', osm_value: 'city', country: '中国' } }];
    return req.respond({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ features }) });
  }
  return req.continue();
});
import { URL as URL2 } from 'node:url';
await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await p.evaluate(() => {
  document.getElementById('intro').classList.add('hidden');
  window.__app.map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 });
  window.__app.agent.timings.nudgeMs = 1e8; window.__app.agent.timings.idleMs = 1e8;
}); await sleep(600);

const results = [];
const check = (name, cond, info = '') => { results.push(!!cond); console.log(`[${name}]`, cond ? 'PASS' : 'FAIL', info); };
const aiState = () => p.evaluate(() => ({
  hidden: document.getElementById('ai-panel').classList.contains('hidden'),
  head: document.querySelector('#ai-panel .ai-head span').textContent,
  text: document.getElementById('ai-body').textContent,
}));
const waitAI = head => p.waitForFunction(h => {
  const b = document.getElementById('ai-body');
  return !document.getElementById('ai-panel').classList.contains('hidden') && b.textContent.includes('AI 解说测试') && document.querySelector('#ai-panel .ai-head span').textContent === h;
}, { timeout: 20000 }, head);

/* ---- 1. 现代非对比：single 屏幕解说 ---- */
await p.evaluate(() => window.__app.aiCommentary());
await waitAI('AI 即时解说 · 当前屏幕');
let s = await aiState();
let post = visionPosts.at(-1);
check('explore 模式开放 AI 解说（不再要求对比）', !s.hidden && s.head === 'AI 即时解说 · 当前屏幕');
check('single 载荷：屏幕截图 + scene{kind:single,date}', /^data:image\/jpeg;base64,/.test(post.image) && post.scene?.kind === 'single' && /^\d{4}-\d{2}-\d{2}$/.test(post.scene.date) && post.earlyDate === undefined);
check('single 首键与字段顺序', aiRequests.at(-1).raw.startsWith('{"mode":"vision","image":') && Object.keys(post)[0] === 'mode');
check('single 文案 + 范围声明', s.text.includes(VISION_TEXT) && s.text.includes('当前地图屏幕的一张截图') && s.text.includes('版本发布日期'));
await p.screenshot({ path: OUT + '/401-ai-single.png' });
await p.click('#ai-close'); await sleep(200);

/* ---- 2. 地点介绍卡（非对比）：single + label 携带地点名 ---- */
const theater = await p.evaluate(() => { const t = window.__app.theaters[0]; window.__app.showTheater(t.id); return { id: t.id, name: t.name }; });
await p.waitForFunction(() => !window.__app.map.isMoving(), { timeout: 20000 }); await sleep(400);
await p.evaluate(() => window.__app.exitCompare()); await sleep(400);
await p.evaluate(() => window.__app.aiCommentary());
await waitAI('AI 即时解说 · 当前屏幕');
post = visionPosts.at(-1);
check('single 场景携带剧场地点名', post.scene?.kind === 'single' && post.scene?.label === theater.name, JSON.stringify({ label: post.scene?.label }));
check('single 地点载荷保持 mode→image→scene', aiRequests.at(-1).raw.startsWith('{"mode":"vision","image":') && Object.keys(post).slice(0, 3).join(',') === 'mode,image,scene');
await p.click('#ai-close'); await sleep(200);

/* ---- 3. 对比模式仍走两期拼接 ---- */
await p.evaluate(() => { window.__app.exitTheater?.(); window.__app.enterCompare({ earlyIdx: 0, lateIdx: window.__app.releases.length - 1 }); });
await sleep(800);
await p.evaluate(() => window.__app.aiCommentary());
await waitAI('AI 即时解说');
s = await aiState(); post = visionPosts.at(-1);
check('compare 载荷：两期瓦片拼接（无 scene）', post.scene === undefined && !!post.earlyDate && !!post.lateDate);
check('compare 首键与字段顺序', aiRequests.at(-1).raw.startsWith('{"mode":"vision","image":') && Object.keys(post).join(',') === 'mode,image,earlyDate,lateDate');
check('compare 文案标注两期拼接范围', s.text.includes('同一块瓦片的两期拼接图') && s.text.includes('版本发布日期'));
await p.click('#ai-close'); await p.evaluate(() => window.__app.exitCompare()); await sleep(400);

/* ---- 4. 深时：paleo 屏幕解说 ---- */
await p.evaluate(() => window.__app.enterDeepTime());
await p.waitForFunction(() => window.__app.state.mode === 'deeptime' && !document.getElementById('deeptime-bar').classList.contains('hidden'), { timeout: 30000 });
await p.evaluate(() => window.__app.gotoPeriod('jurassic')); await sleep(600);
await p.evaluate(() => [...document.querySelectorAll('#deeptime-detail .card-actions .btn')].find(b => b.textContent === 'AI 解说').click());
await p.waitForFunction(() => document.getElementById('ai-body').textContent.includes('AI 解说测试'), { timeout: 20000 });
s = await aiState(); post = visionPosts.at(-1);
check('深时按钮走真 AI（paleo 载荷 + 标题）', s.head === '深时 AI 解说' && post.scene?.kind === 'paleo' && /侏罗纪/.test(post.scene?.label || '') && /^data:image\/jpeg/.test(post.image), JSON.stringify(post.scene));
check('paleo 首键与字段顺序', aiRequests.at(-1).raw.startsWith('{"mode":"vision","image":') && Object.keys(post).slice(0, 3).join(',') === 'mode,image,scene');
check('paleo 文案声明复原示意', s.text.includes('复原示意'));
await p.screenshot({ path: OUT + '/402-ai-paleo.png' });
await p.click('#ai-close'); await sleep(200);

/* ---- 5. geo 导航：中小城市（丽江）由内置区划索引直达，不出外网 ---- */
const chatBefore = chatPosts.length, photonBefore = visionPosts.length, geoBefore = photonLog.length;
await p.evaluate(() => window.__app.exitDeepTime());
await p.waitForFunction(() => window.__app.state.mode !== 'deeptime', { timeout: 20000 });
await p.waitForFunction(() => !window.__app.map.isMoving(), { timeout: 20000 }); await sleep(600);
await p.evaluate(() => { document.getElementById('agent-quick-input').value = '带我去丽江'; document.getElementById('agent-quick-form').requestSubmit(); });
try {
  await p.waitForFunction(() => window.__app.state.mode === 'compare' && document.getElementById('context-card').textContent.includes('丽江'), { timeout: 25000 });
} catch (e) {
  console.log('DIAG', JSON.stringify(await p.evaluate(() => ({
    mode: window.__app.state.mode,
    bubbles: document.getElementById('agent-bubbles').textContent.slice(-160),
    stackHidden: document.getElementById('agent-stack').classList.contains('hidden'),
    card: document.getElementById('context-card').textContent.slice(0, 60),
  }))));
  console.log('chatPosts', JSON.stringify(chatPosts.map(c => c.messages?.at(-1)?.content)));
  throw e;
}
s = await p.evaluate(() => ({ card: document.getElementById('context-card').textContent, mode: window.__app.state.mode }));
check('丽江（目录外）经 AI geo + 内置区划索引跳转对比（零地理编码请求）',
  chatPosts.length === chatBefore + 1 && photonLog.length === geoBefore && s.mode === 'compare' && s.card.includes('丽江'),
  JSON.stringify({ photon: photonLog.slice(geoBefore) }));
await p.screenshot({ path: OUT + '/403-agent-geo-lj.png' });

/* ---- 6. geo 失败：索引外地名（故宫）在 Photon 无结果/不可达时的提示 ---- */
photonMode = 'empty';
await p.evaluate(() => window.__app.exitCompare());
await p.waitForFunction(() => !window.__app.map.isMoving(), { timeout: 20000 }); await sleep(600);
await p.evaluate(() => { document.getElementById('agent-quick-input').value = '带我去故宫'; document.getElementById('agent-quick-form').requestSubmit(); });
await p.waitForFunction(() => document.getElementById('agent-bubbles').textContent.includes('没找到「故宫」') || document.getElementById('agent-messages').textContent.includes('没找到「故宫」'), { timeout: 25000 });
check('Photon 无结果给出可读失败气泡', true);
photonMode = 'down';
await p.evaluate(() => { document.getElementById('agent-quick-input').value = '带我去故宫'; document.getElementById('agent-quick-form').requestSubmit(); });
await p.waitForFunction(() => { const t = document.getElementById('agent-bubbles').textContent + document.getElementById('agent-messages').textContent; return t.includes('地理编码服务暂不可用'); }, { timeout: 25000 });
check('Photon 不可达给出降级气泡', true);
photonMode = 'ok';

/* ---- 7. 大城市（深圳）仍走本地目录，不发聊天请求 ---- */
await p.evaluate(() => { document.getElementById('agent-quick-input').value = '带我去深圳'; document.getElementById('agent-quick-form').requestSubmit(); });
await p.waitForFunction(() => window.__app.state.mode === 'compare' && (document.getElementById('context-card').textContent.includes('深圳') || document.getElementById('agent-bubbles').textContent.includes('深圳')), { timeout: 25000 });
check('深圳本地目录直达（未新增聊天请求）', chatPosts.length === chatBefore + 3, `chatPosts=${chatPosts.length - chatBefore}`);
check('AI 请求仅来自解说按钮', visionPosts.length === photonBefore);
check('真实浏览器 POST 同源且 mode 首键', aiRequests.length > 0 && aiRequests.every(r => r.origin === r.expectedOrigin && r.raw.startsWith(`{"mode":"${r.mode}"`)), JSON.stringify(aiRequests.map(r => ({ mode: r.mode, origin: r.origin, expectedOrigin: r.expectedOrigin, prefix: r.raw.slice(0, 24) }))));

await p.evaluate(() => window.__app.agent.close()); await sleep(200);
check('页面无未捕获错误', errs.length === 0, errs.slice(0, 3).join(' | '));

const failed = results.filter(r => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
await browser.close();
process.exit(failed ? 1 : 0);
