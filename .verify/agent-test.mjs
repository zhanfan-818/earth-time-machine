// agent 悬浮向导验证：mock 瓦片 + 本地 preview（无后端 → 走降级路径）。
// 用法：node .verify/agent-test.mjs [url]   默认 http://localhost:4173/
import puppeteer from 'puppeteer-core';
import zlib from 'node:zlib';

const URL = process.argv[2] || 'http://localhost:4173/';
const EDGE = process.env.AGENT_BROWSER || 'C:/Users/RAHUYU/.cache/puppeteer/chrome-headless-shell/win64-154.0.8037.57/chrome-headless-shell-win64/chrome-headless-shell.exe';

// 256x256 纯色 PNG（mock 瓦片）
function mockPng() {
  const w = 256, h = 256;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 3);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      raw[row + 1 + x * 3] = 40 + (x % 60);
      raw[row + 2 + x * 3] = 60 + (y % 60);
      raw[row + 3 + x * 3] = 90;
    }
  }
  const crcTable = [...Array(256)].map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = b => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const cr = Buffer.alloc(4); cr.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, cr]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}
const TILE = mockPng();

let pass = 0, fail = 0;
const ok = (cond, name) => {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name); }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: 'shell',
  args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl', '--window-size=1440,900'],
  defaultViewport: { width: 1440, height: 900 },
});
const page = await browser.newPage();
page.on('pageerror', e => console.log('PAGEERROR', e.message));

await page.setRequestInterception(true);
page.on('request', req => {
  const u = req.url();
  if (u.includes('wayback') && u.includes('/tile/')) {
    req.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: TILE });
  } else if (u.includes('photon.komoot.io')) {
    req.respond({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"features":[]}' });
  } else req.continue();
});

await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForSelector('#loading.hidden', { timeout: 20000 });
await page.click('#intro-start');
await sleep(600);
// 先关掉自动渐隐/归边，避免干扰后续断言；专项测试再单独调小
await page.evaluate(() => { window.__app.agent.timings.fadeMs = 60000; window.__app.agent.timings.edgeMs = 60000; });

// 1 悬浮球存在且使用通义千问 logo
ok(await page.$eval('#agent-ball', b => !b.classList.contains('hidden') && b.querySelector('img')?.src.includes('qwen-logo')), 'ball visible with qwen logo');

// 2 全屏拖动
const before = await page.$eval('#agent-ball', b => { const r = b.getBoundingClientRect(); return { x: r.x, y: r.y }; });
const bb = await page.$('#agent-ball');
const box = await bb.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.down();
await page.mouse.move(300, 200, { steps: 12 });
await page.mouse.up();
await sleep(200);
const after = await page.$eval('#agent-ball', b => { const r = b.getBoundingClientRect(); return { x: r.x, y: r.y }; });
ok(Math.abs(after.x - before.x) > 100 && Math.abs(after.y - before.y) > 100, 'ball draggable across screen');
ok(after.x >= 0 && after.y >= 0 && after.x < 1440 && after.y < 900, 'ball clamped in viewport');

// 3 左键 = 气泡态：不出现大聊天框，输入气泡滚出
await page.click('#agent-ball');
const rollState = await page.evaluate(() => ({
  panelHidden: document.getElementById('agent-panel').classList.contains('hidden'),
  stackVisible: !document.getElementById('agent-stack').classList.contains('hidden'),
  quickVisible: !document.getElementById('agent-quick-form').classList.contains('hidden'),
  rolling: document.getElementById('agent-stack').classList.contains('rolling'),
}));
ok(rollState.panelHidden && rollState.stackVisible && rollState.quickVisible, 'left click opens bubble mode, no big panel');
ok(rollState.rolling, 'left click plays roll-out animation from ball');
await sleep(450);

// 4 深圳意图 → 剧场跳转，消息以逐条气泡呈现
await page.type('#agent-quick-input', '我想去看深圳的变迁');
await page.keyboard.press('Enter');
await page.waitForFunction(() => window.__app?.state.activeTheater === 'shenzhen' && window.__app.state.mode === 'compare', { timeout: 15000 });
ok(true, 'shenzhen intent jumps to theater');
await page.waitForFunction(() => [...document.querySelectorAll('#agent-bubbles .agent-bub.agent')].some(n => n.textContent.includes('深圳') && n.textContent.length > 12), { timeout: 15000 });
const bubState = await page.evaluate(() => ({
  user: [...document.querySelectorAll('#agent-bubbles .agent-bub.user')].some(n => n.textContent.includes('深圳')),
  agent: [...document.querySelectorAll('#agent-bubbles .agent-bub.agent')].some(n => n.textContent.includes('深圳')),
  tails: document.querySelectorAll('#agent-bubbles .agent-bub.tail').length,
  panelHidden: document.getElementById('agent-panel').classList.contains('hidden'),
}));
ok(bubState.user && bubState.agent, 'user + reply render as separate rounded bubbles');
ok(bubState.tails === 1, 'latest bubble carries tail pointing at ball');
ok(bubState.panelHidden, 'chat stays in bubble mode after jump');

// 5 回到球态 → 新场景主动冒出多个可选气泡
await page.click('#agent-ball');
await sleep(150);
ok(await page.$eval('#agent-stack', s => s.classList.contains('hidden')), 'left click again collapses to ball');
await page.evaluate(() => { window.__app.agent.timings.nudgeMs = 800; window.__app.showTheater('pudong'); });
await page.waitForFunction(() => {
  const s = document.getElementById('agent-stack');
  return !s.classList.contains('hidden') && s.textContent.includes('浦东');
}, { timeout: 8000 });
ok(true, 'proactive nudge bubbles after new scene in ball state');
const optCount = await page.$$eval('#agent-bubbles button.agent-bub.opt', bs => bs.length);
ok(optCount >= 3, 'nudge offers multiple selectable option bubbles');

// 6 选项气泡点击：知识点 → 气泡内给出卡片知识
await page.evaluate(() => {
  [...document.querySelectorAll('#agent-bubbles button.agent-bub.opt')]
    .find(b => b.textContent.includes('知识点'))?.click();
});
await sleep(600);
await page.waitForFunction(() => [...document.querySelectorAll('#agent-bubbles .agent-bub.agent')].some(n => n.textContent.includes('内置卡片')), { timeout: 15000 });
const knowState = await page.evaluate(() => ({
  quick: !document.getElementById('agent-quick-form').classList.contains('hidden'),
  reply: [...document.querySelectorAll('#agent-bubbles .agent-bub.agent')].some(n => (n.textContent.includes('城市化') || n.textContent.includes('知识点')) && n.textContent.includes('内置卡片')),
  panelHidden: document.getElementById('agent-panel').classList.contains('hidden'),
}));
ok(knowState.quick && knowState.reply, 'option bubble answers with knowledge card in bubble mode');
ok(knowState.panelHidden, 'option click does not open big panel');

// 7 右键 = 完整聊天框：滚向屏幕中央 + 居中圆角
await page.click('#agent-ball', { button: 'right' });
const panelRoll = await page.evaluate(() => ({
  visible: !document.getElementById('agent-panel').classList.contains('hidden'),
  rolling: document.getElementById('agent-panel').classList.contains('rolling'),
  stackHidden: document.getElementById('agent-stack').classList.contains('hidden'),
}));
ok(panelRoll.visible && panelRoll.stackHidden, 'right click opens full chat box');
ok(panelRoll.rolling, 'full box plays roll-to-center animation');
await sleep(500);
const center = await page.$eval('#agent-panel', p => {
  const r = p.getBoundingClientRect();
  return { dx: Math.abs(r.left + r.width / 2 - innerWidth / 2), dy: Math.abs(r.top + r.height / 2 - innerHeight / 2) };
});
ok(center.dx < 4 && center.dy < 4, 'full chat box rests at screen center');
ok(await page.$eval('#agent-messages', m => m.textContent.includes('深圳')), 'full box keeps conversation history');

// 8 关闭完整框 → 主动气泡回归；左键再进气泡态跳侏罗纪
await page.click('#agent-close');
await page.waitForFunction(() => {
  const s = document.getElementById('agent-stack');
  return !s.classList.contains('hidden') && s.textContent.includes('浦东');
}, { timeout: 8000 });
ok(true, 'closing full box re-arms proactive bubbles');
await page.click('#agent-ball');
await sleep(450);
await page.type('#agent-quick-input', '我想看侏罗纪');
await page.keyboard.press('Enter');
await page.waitForFunction(() => window.__app?.state.mode === 'deeptime', { timeout: 15000 });
await page.waitForFunction(() => document.getElementById('deep-name')?.textContent === '侏罗纪', { timeout: 15000 });
ok(true, 'jurassic intent enters deeptime at jurassic');

// 9 深时切纪 → 球态主动气泡跟随；先不用收掉整组
await page.click('#agent-ball');
await page.evaluate(() => { window.__app.agent.timings.nudgeMs = 600; });
await page.click('#deep-next');
await page.waitForFunction(() => document.getElementById('agent-stack').textContent.includes('白垩纪'), { timeout: 8000 });
ok(true, 'nudge follows period switch via UI');
await page.evaluate(() => {
  [...document.querySelectorAll('#agent-bubbles button.agent-bub.opt')]
    .find(b => b.textContent.includes('先不用'))?.click();
});
await sleep(200);
ok(await page.$eval('#agent-stack', s => s.classList.contains('hidden')), 'dismiss clears whole bubble group');

// 10 回归：退出深时 / 剧场 / 对比 / 时间轴
await page.click('#deep-exit');
await page.waitForFunction(() => window.__app?.state.mode === 'explore', { timeout: 8000 });
ok(true, 'exit deeptime回归 explore');
await page.evaluate(() => window.__app.showTheater('aral'));
await page.waitForFunction(() => window.__app?.state.activeTheater === 'aral', { timeout: 8000 });
ok(true, 'theater api still works');
ok(await page.$eval('#compare-controls', t => !t.classList.contains('hidden')), 'compare controls visible in theater');
await page.click('#btn-compare'); // 已在 compare → 退出
await page.waitForFunction(() => window.__app?.state.mode === 'explore', { timeout: 8000 });
ok(true, 'compare toggle still works');
ok(await page.$eval('#timeline-bar', t => !t.classList.contains('hidden')), 'timeline visible in explore');

// 11 空闲桌宠搭话（加速计时）→ 气泡组带选项
// 轮询间隔 1500ms + 阈值 1200ms：最坏触发于 reset 后 ~2700ms，等待需覆盖该相位
await page.evaluate(() => { window.__app.agent.timings.idleMs = 1200; window.__app.agent.resetGreeting(); });
await sleep(3300);
ok(await page.evaluate(() => {
  const s = document.getElementById('agent-stack');
  return !s.classList.contains('hidden') && s.querySelectorAll('button.agent-bub.opt').length >= 2;
}), 'idle greeting bubble group with options');

// 12 选中正文 → 问问千问 chip → 选中内容作为提问
await page.evaluate(() => {
  const node = document.querySelector('.brand-text');
  const range = document.createRange();
  range.selectNodeContents(node);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
});
await page.waitForSelector('#agent-ask:not(.hidden)', { timeout: 5000 });
ok(true, 'selection surfaces 问问千问 chip');
await page.click('#agent-ask');
await sleep(600);
ok(await page.evaluate(() => {
  const quick = !document.getElementById('agent-quick-form').classList.contains('hidden');
  const asked = [...document.querySelectorAll('#agent-bubbles .agent-bub.user')].some(n => n.textContent.includes('地球时光机'));
  const answered = document.querySelectorAll('#agent-bubbles .agent-bub.agent').length > 0;
  return quick && asked && answered;
}), 'ask chip sends selection as bubble question');

// 12b 聚焦无黄框
await page.evaluate(() => document.getElementById('agent-quick-input').focus());
const focusRing = await page.$eval('#agent-quick-input', i => { const s = getComputedStyle(i); return { style: s.outlineStyle, width: s.outlineWidth }; });
ok(focusRing.style === 'none' || focusRing.width === '0px', 'quick input focus has no amber outline');

// 12c 打字机逐字 + 12d 输入结束后渐隐
await page.mouse.move(10, 10);
await page.evaluate(() => { window.__app.agent.timings.fadeMs = 700; window.__app.agent.timings.fadeDurMs = 300; });
await page.evaluate(() => { const i = document.getElementById('agent-quick-input'); i.value = '你好'; i.dispatchEvent(new Event('input', { bubbles: true })); i.focus(); });
await page.keyboard.press('Enter');
await sleep(120);
const len1 = await page.evaluate(() => { const b = [...document.querySelectorAll('#agent-bubbles .agent-bub.agent')].pop(); return b ? b.querySelector('p').textContent.length : -1; });
await sleep(400);
const len2 = await page.evaluate(() => { const b = [...document.querySelectorAll('#agent-bubbles .agent-bub.agent')].pop(); return b ? b.querySelector('p').textContent.length : -1; });
ok(len1 >= 0 && len2 > len1, 'reply reveals char-by-char (typewriter)');
await page.waitForFunction(() => document.getElementById('agent-stack').classList.contains('hidden'), { timeout: 9000 });
ok(true, 'bubbles auto-fade then hide after typing ends');

// 12e 指针停留不再阻止渐隐：悬停其上仍按时隐去
await page.click('#agent-ball');
await sleep(150);
const sbox = await (await page.$('#agent-stack')).boundingBox();
await page.mouse.move(sbox.x + sbox.width / 2, sbox.y + 10);
await page.waitForFunction(() => document.getElementById('agent-stack').classList.contains('hidden'), { timeout: 9000 });
ok(true, 'bubbles fade even while pointer rests on them');
await page.mouse.move(10, 10);

// 12f 对话结束归边
await page.evaluate(() => { window.__app.agent.timings.edgeMs = 600; });
const box2 = await (await page.$('#agent-ball')).boundingBox();
await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
await page.mouse.down();
await page.mouse.move(720, 400, { steps: 10 });
await page.mouse.up();
await sleep(2600);
const edge = await page.$eval('#agent-ball', b => { const r = b.getBoundingClientRect(); return { l: r.left, r: r.right, vw: innerWidth }; });
ok(edge.l <= 24 || edge.r >= edge.vw - 24, 'ball glides back to screen edge after conversation');

// 12g 按压 0.96 回弹
const cbox = await (await page.$('#btn-compare')).boundingBox();
await page.mouse.move(cbox.x + cbox.width / 2, cbox.y + cbox.height / 2);
await page.mouse.down();
await sleep(120);
const pressed = await page.$eval('#btn-compare', b => getComputedStyle(b).scale);
await page.mouse.move(5, 5);
await page.mouse.up();
await sleep(300);
const released = await page.$eval('#btn-compare', b => getComputedStyle(b).scale);
const releasedVal = released === 'none' ? 1 : parseFloat(released);
ok(Math.abs(parseFloat(pressed) - 0.96) < 0.02, 'press scales button to 0.96');
ok(Math.abs(releasedVal - 1) < 0.02, 'button springs back to 1');

// 12h 苹果圆角 + 悬浮球生命感
const radii = await page.evaluate(() => ({
  panel: parseFloat(getComputedStyle(document.getElementById('agent-panel')).borderRadius),
  bub: parseFloat(getComputedStyle(document.querySelector('#agent-bubbles .agent-bub')).borderRadius),
  sidebar: parseFloat(getComputedStyle(document.getElementById('sidebar')).borderRadius),
}));
ok(radii.panel >= 24 && radii.bub >= 18 && radii.sidebar >= 18, 'apple-style rounded corners');
const life = await page.evaluate(() => ({
  orbit: getComputedStyle(document.getElementById('agent-ball'), '::before').animationName,
  idle: getComputedStyle(document.querySelector('#agent-ball img')).animationName,
  spark: !!document.querySelector('#agent-ball .agent-ball-spark'),
}));
ok(life.orbit === 'agent-orbit' && life.idle === 'agent-idle' && life.spark, 'ball has orbit ring + idle life + spark');

// 13 移动端布局不溢出
await page.evaluate(() => { window.__app.agent.timings.fadeMs = 60000; window.__app.agent.timings.edgeMs = 60000; });
await page.setViewport({ width: 390, height: 844 });
await sleep(400);
await page.click('#agent-ball', { button: 'right' });
await sleep(500);
const pr = await page.$eval('#agent-panel', p => { const r = p.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; });
ok(pr.l >= 0 && pr.r <= 390 && pr.b <= 844 && pr.t >= 0, 'mobile full box within viewport');
await page.click('#agent-ball');
await sleep(450);
const sr = await page.$eval('#agent-stack', s => { const r = s.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; });
ok(sr.l >= 0 && sr.r <= 390 && sr.b <= 844 && sr.t >= 0, 'mobile bubble stack within viewport');

console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);