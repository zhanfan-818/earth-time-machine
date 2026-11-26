// test41：千问球小城市导航回归（两级：内置区划索引离线命中 → Photon 兜底排序/变体补查/质量下限）
// 用法：node .verify/test41-geo-smallcity.mjs [http://localhost:4175/]
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
import { URL as URL2 } from 'node:url';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'E:/quoder/work/earth-timemachine/.verify/shots';
const URL = process.argv[2] || 'http://localhost:4175/';
const PNG = readFileSync('E:/quoder/work/earth-timemachine/.verify/tile.png');
const HOSTS = ['wayback-usw2.maptiles.arcgis.com', 'wayback-a.maptiles.arcgis.com', 'wayback-b.maptiles.arcgis.com'];
// 内置区划索引里的真值（scripts/build-cities-cn.mjs 产物，WGS-84），用于断言命中的是离线数据而非 Photon
const INDEX = Object.fromEntries(JSON.parse(readFileSync('E:/quoder/work/earth-timemachine/src/data/cities-cn.json', 'utf8'))
  .places.map(p => [p.name, p.coords]));

const f = (name, coords, osm_key, osm_value, state) => ({
  geometry: { type: 'Point', coordinates: coords },
  properties: { name, osm_key, osm_value, state, country: '中国' },
});
// 真实 Photon 的返回形态：车站/枢纽/同名小区常排在前面。这里只放区划索引覆盖不到的地名。
const PHOTON = {
  '阆中古城': [f('阆中古城', [105.96, 31.58], 'railway', 'station', '四川省'),
    f('阆中古城', [105.965, 31.577], 'tourism', 'theme_park', '四川省')],
  '香格里拉': [f('香格里拉', [121.4132126, 28.665671], 'landuse', 'residential', '浙江省'),
    f('香格里拉', [117.3260309, 31.8791629], 'place', 'neighbourhood', '安徽省')],
  '香格里拉市': [f('香格里拉市 སེམས་ཀྱི་ཉི་ཟླ།', [99.704, 27.836], 'place', 'city', '云南省')],
  '剑桥': [f('剑桥路', [115.770, 28.213], 'highway', 'primary', '江西省')],
  '剑桥市': [], '剑桥县': [],
  '朝阳区': [f('朝阳区', [116.48644, 39.92149], 'place', 'county', '北京市')],
};
const photonLog = [], chatLog = [];
let chatMode = 'null'; // null=模型只闲聊不给 action | geo=模型给 geo | down=AI 不可用
let searchMode = 'ok'; // down=地理编码服务不可达（模拟比赛现场断网）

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
    const body = JSON.parse(req.postData() || '{}');
    if (body.mode === 'tts') return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'service_not_configured' }) });
    if (body.mode === 'chat') {
      const last = body.messages?.at(-1)?.content || '';
      chatLog.push(last);
      if (chatMode === 'down') return req.respond({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'upstream_error' }) });
      const id = /商丘|丽江|香格里拉|婺源|剑桥/.exec(last)?.[0] || null;
      const action = chatMode === 'geo' && id ? { type: 'geo', id } : null;
      return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({
        ok: true, reply: action ? `好，带你去${id}。` : `${id || '这里'}的故事很多～想先听哪一段？`, action,
      }) });
    }
    return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, text: 'AI 解说测试。' }) });
  }
  if (u.hostname === 'photon.komoot.io') {
    const q = u.searchParams.get('q') || '';
    photonLog.push({ q, limit: u.searchParams.get('limit') });
    if (searchMode === 'down') return req.abort();
    return req.respond({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ features: PHOTON[q] || [] }) });
  }
  return req.continue();
});
await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await p.evaluate(() => {
  document.getElementById('intro').classList.add('hidden');
  window.__app.map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 });
  window.__app.agent.timings.nudgeMs = 1e8; window.__app.agent.timings.idleMs = 1e8;
}); await sleep(600);

const results = [];
const check = (name, cond, info = '') => { results.push(!!cond); console.log(`[${name}]`, cond ? 'PASS' : 'FAIL', info); };
const say = async text => {
  await p.evaluate(t => { document.getElementById('agent-quick-input').value = t; document.getElementById('agent-quick-form').requestSubmit(); }, text);
};
// flyTo 是在 enterCompare 的下一帧里才发起的：单次 isMoving 判定会读到位移中途，故要求连续两轮采样都静止
const settleMap = async () => {
  let idle = 0;
  for (let i = 0; i < 120 && idle < 2; i++) {
    await sleep(250);
    idle = await p.evaluate(() => window.__app.map.isMoving()) ? 0 : idle + 1;
  }
};
const state = () => p.evaluate(() => ({
  mode: window.__app.state.mode,
  center: [window.__app.map.getCenter().lng, window.__app.map.getCenter().lat],
  title: document.querySelector('#context-card .card-title')?.textContent || '',
  cardHidden: document.getElementById('context-card').classList.contains('hidden'),
  bubbles: document.getElementById('agent-bubbles').textContent,
  messages: document.getElementById('agent-messages').textContent,
}));
const near = (c, lng, lat, tol = 0.06) => Math.abs(c[0] - lng) < tol && Math.abs(c[1] - lat) < tol;
const reset = async () => { await p.evaluate(() => { window.__app.exitCompare(); window.__app.clearContext(); }); await settleMap(); };
let s;

/* ---- 1. 国内中小城市：模型只闲聊时也离线命中，全程不出网 ---- */
const offlineTo = async (name, phrase) => {
  const before = photonLog.length;
  await say(phrase);
  await p.waitForFunction(() => window.__app.state.mode === 'compare', { timeout: 25000 });
  await settleMap();
  const s = await state();
  check(`${name}：离线命中内置区划索引（零地理编码请求）`, photonLog.length === before && !s.cardHidden,
    JSON.stringify({ out: photonLog.slice(before).map(x => x.q), title: s.title }));
  check(`${name}：落在索引的 WGS-84 中心点`, near(s.center, INDEX[name][0], INDEX[name][1], 0.01),
    `${s.center.map(n => n.toFixed(4)).join(',')} vs ${INDEX[name]}`);
  await reset();
  return s;
};
await offlineTo('商丘', '带我去商丘');
check('兜底回复为确定性导航文案', /商丘/.test((await state()).bubbles + (await state()).messages) && /对比|变迁/.test((await state()).bubbles + (await state()).messages));
await offlineTo('婺源', '我想看看婺源的变迁');
await p.screenshot({ path: OUT + '/411-geo-offline-index.png' });

/* ---- 2. 模型给 geo 时同样优先走离线索引（短名不带民族文字后缀） ---- */
chatMode = 'geo';
let s2 = await offlineTo('香格里拉', '带我去香格里拉');
check('香格里拉卡片名取索引短名', s2.title === '香格里拉', s2.title);
chatMode = 'null';

/* ---- 3. AI 与外网同时不可用（比赛现场断网）仍能导航 ---- */
chatMode = 'down';
const beforeDown = photonLog.length;
await say('带我去商丘');
await p.waitForFunction(() => window.__app.state.mode === 'compare', { timeout: 25000 });
await settleMap();
s = await state();
check('断 AI + 断外网仍能导航', photonLog.length === beforeDown && near(s.center, INDEX['商丘'][0], INDEX['商丘'][1], 0.01), s.mode);
chatMode = 'null';
await reset();

/* ---- 4. 区划索引覆盖不到的地名（景区/古镇）交给 Photon 并按类型排序 ---- */
const beforeSpot = photonLog.length;
await say('带我去阆中古城');
await p.waitForFunction(() => window.__app.state.mode === 'compare', { timeout: 25000 });
await settleMap();
s = await state();
check('索引外地名回落到 Photon 且取 20 条候选', photonLog.slice(beforeSpot).some(x => x.q === '阆中古城' && x.limit === '20'), JSON.stringify(photonLog.slice(beforeSpot)));
check('Photon 排序跳过同名车站', near(s.center, 105.965, 31.577, 0.01), s.center.map(n => n.toFixed(4)).join(','));
await p.screenshot({ path: OUT + '/412-geo-photon-fallback.png' });
await reset();

/* ---- 5. 索引判为歧义的写法不在本地乱猜，交给在线地理编码 ---- */
const beforeAmb = photonLog.length;
await say('带我去朝阳区');
await p.waitForFunction(() => window.__app.state.mode === 'compare', { timeout: 25000 });
await settleMap();
s = await state();
check('「朝阳区」交给 Photon 定夺', photonLog.slice(beforeAmb).some(x => x.q === '朝阳区') && near(s.center, 116.48644, 39.92149, 0.01),
  JSON.stringify({ asked: photonLog.slice(beforeAmb).map(x => x.q), center: s.center.map(n => n.toFixed(4)).join(',') }));
await reset();

/* ---- 6. 只有同名道路：拒绝跳转并给可读失败提示 ---- */
const beforeFail = photonLog.length;
await say('带我去剑桥');
await p.waitForFunction(() => {
  const t = document.getElementById('agent-bubbles').textContent + document.getElementById('agent-messages').textContent;
  return t.includes('没找到「剑桥」') && t.includes('搜索框');
}, { timeout: 25000 });
s = await state();
const failText = s.bubbles + s.messages;
check('同名道路不当作目的地', s.mode !== 'compare' && s.cardHidden, s.mode);
check('失败提示可读且指引顶部搜索', /没找到「剑桥」/.test(failText) && /搜索框/.test(failText), JSON.stringify(failText.slice(-160)));
check('失败前尝试了市/县变体', photonLog.slice(beforeFail).map(x => x.q).join(',') === '剑桥,剑桥市,剑桥县', JSON.stringify(photonLog.slice(beforeFail).map(x => x.q)));
await p.screenshot({ path: OUT + '/413-geo-refuse-road.png' });
await reset();

/* ---- 7. 深时词汇与提问不会被误当地名 ---- */
const beforeGuard = photonLog.length;
await say('带我去三叶虫的时代');
await sleep(2500);
s = await state();
check('古生物词不触发地理编码', photonLog.length === beforeGuard && s.mode !== 'compare', JSON.stringify({ mode: s.mode, geo: photonLog.length - beforeGuard }));
await say('商丘在哪里？');
await sleep(2500);
s = await state();
check('提问不触发兜底导航', photonLog.length === beforeGuard && s.mode !== 'compare', JSON.stringify({ mode: s.mode, geo: photonLog.length - beforeGuard }));

/* ---- 8. 大城市仍走本地目录，不发聊天/地理编码请求 ---- */
const chatBefore2 = chatLog.length, geoBefore2 = photonLog.length;
await say('带我去深圳');
await p.waitForFunction(() => window.__app.state.mode === 'compare', { timeout: 25000 });
await settleMap();
s = await state();
check('深圳本地目录直达', chatLog.length === chatBefore2 && photonLog.length === geoBefore2 && s.title.includes('深圳'), JSON.stringify({ chat: chatLog.length - chatBefore2, geo: photonLog.length - geoBefore2 }));
const szCoords = await p.evaluate(() => window.__app.theaters.find(t => t.id === 'shenzhen').coords);
check('深圳坐标取自内置索引（剧场别名优先于地名表）', near(s.center, szCoords[0], szCoords[1]), s.center.map(n => n.toFixed(4)).join(','));
await p.screenshot({ path: OUT + '/414-geo-bigcity-local.png' });
await reset();

/* ---- 9. 断网时顶部搜索框仍能靠内置区划索引跳中小城市 ---- */
searchMode = 'down';
const geoBeforeSearch = photonLog.length;
const box = async phrase => {
  await p.evaluate(t => {
    const i = document.getElementById('search-input');
    i.value = t;
    i.dispatchEvent(new Event('input', { bubbles: true }));
  }, phrase);
};
await box('婺源');
await p.waitForFunction(() => /网络离线|不可用/.test(document.getElementById('search-results').textContent), { timeout: 15000 });
const options = await p.evaluate(() => [...document.querySelectorAll('#search-results .search-item')]
  .map(n => [n.querySelector('.search-name').textContent, n.querySelector('.search-sub').textContent]));
check('断网仍列出内置区划候选', options.some(([name, sub]) => name === '婺源' && /内置索引/.test(sub)), JSON.stringify(options));
await p.evaluate(() => [...document.querySelectorAll('#search-results .search-item')]
  .find(n => n.querySelector('.search-name').textContent === '婺源').click());
await p.waitForFunction(() => window.__app.state.mode === 'compare', { timeout: 25000 });
await settleMap();
s = await state();
check('断网点击内置候选完成跳转', near(s.center, INDEX['婺源'][0], INDEX['婺源'][1], 0.01) && s.title === '婺源',
  `${s.title} @ ${s.center.map(n => n.toFixed(4)).join(',')}`);
check('搜索全程未依赖在线地理编码成功', photonLog.length === geoBeforeSearch + 1, JSON.stringify(photonLog.slice(geoBeforeSearch)));
await p.screenshot({ path: OUT + '/415-geo-search-offline.png' });
searchMode = 'ok';
await reset();

check('页面无未捕获错误', errs.length === 0, errs.slice(0, 3).join(' | '));
await browser.close();
const pass = results.filter(Boolean).length;
console.log(`\ntest41: ${pass}/${results.length} PASS`);
process.exit(pass === results.length ? 0 : 1);