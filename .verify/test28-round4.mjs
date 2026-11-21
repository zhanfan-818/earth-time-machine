// 第四轮 R3/R4/R5/R6/R7 行为验证：文案边距、六种动效机制、握柄按压显现、实心常驻/玻璃临时、缩放感知隐藏。
import { launch, gotoApp, sleep, reporter } from './harness.mjs';

const { browser, page: p, errs } = await launch();
const { check, finish } = reporter();
await gotoApp(p);
const quietAgent = () => p.evaluate(() => { const a = window.__app.agent; a.timings.idleMs = 1e9; a.timings.nudgeMs = 1e9; a.timings.fadeMs = 1e9; a.closeBubbles(); a.close(); });
const alpha = rgba => { const m = /rgba?\(([^)]+)\)/.exec(rgba || ''); if (!m) return 1; const parts = m[1].split(',').map(s => parseFloat(s)); return parts.length >= 4 ? parts[3] : 1; };
const bg = sel => p.$eval(sel, el => getComputedStyle(el).backgroundColor).catch(() => null);

// R6：常驻容器实心（不透明），临时层玻璃（半透明 + 背景模糊）
const solidSels = ['.sidebar', '.tools', '.timeline-bar'];
for (const sel of solidSels) { const a = alpha(await bg(sel)); check(`R6 ${sel} solid opaque`, a === 1, `alpha=${a}`); }
const glassSels = ['.ai-panel', '.agent-panel'];
// 玻璃 = 半透明背景 + 声明了背景模糊（headless-shell 不做 GPU 合成，computed 可能为 none，故用 CSSOM 校验声明）
const blurDeclared = await p.evaluate(async () => {
  const hrefs = [...document.querySelectorAll('link[rel="stylesheet"]')].map(l => l.href);
  let css = '';
  for (const h of hrefs) { try { css += await (await fetch(h)).text(); } catch {} }
  return /backdrop-filter:\s*var\(--blur\)/.test(css) && /--blur:\s*blur\(/.test(css);
});
for (const sel of glassSels) {
  const a = alpha(await bg(sel));
  check(`R6 ${sel} glass translucent`, a < 1 && blurDeclared, `alpha=${a} blurDeclared=${blurDeclared}`);
}

// R4：物理弹簧交错（列表逐项弹入）
await p.click('#tab-panel-routes'); await sleep(150);
await p.click('#tab-panel-theaters'); await sleep(150);
const staggerAnim = await p.$eval('#panel-theaters .theater-item', el => getComputedStyle(el).animationName);
check('R4 spring stagger on list items', staggerAnim.includes('spring-pop'), staggerAnim);

// R4：滚动码表 + 磁吸刻度呼吸
const odo = await p.evaluate(() => ({ digits: document.querySelectorAll('.timeline-date .tl-digit').length, activeTick: !!document.querySelector('.tick.active') }));
check('R4 odometer digits present', odo.digits >= 6, JSON.stringify(odo));
const tickAnim = await p.evaluate(() => { const t = document.querySelector('.tick.active'); return t ? getComputedStyle(t, '::before').animationName : 'none'; });
check('R4 magnetic tick breathe', tickAnim.includes('tick-breathe'), tickAnim);

// 进入对比模式
await p.click('#btn-compare'); await sleep(1200);

// R4：动态弥散光晕边框（旋转流光）
const ringAnim = await p.evaluate(() => getComputedStyle(document.getElementById('compare-controls'), '::after').animationName);
check('R4 rotating glow ring', ringAnim.includes('ring-spin'), ringAnim);
const ccAlpha = alpha(await bg('#compare-controls'));
check('R6 compare bar solid', ccAlpha === 1, `alpha=${ccAlpha}`);

// R5：分割握柄默认隐去；按压分割线任意位置 => 握柄在按压点浮现；松手隐去
const gripState = () => p.evaluate(() => { const g = document.querySelector('.swipe-grip'); const r = g.getBoundingClientRect(); return { op: parseFloat(getComputedStyle(g).opacity), cy: r.top + r.height / 2 }; });
const lineX = await p.evaluate(() => document.getElementById('swipe-handle').getBoundingClientRect().left);
const vh = await p.evaluate(() => innerHeight);
check('R5 grip hidden at rest', (await gripState()).op === 0);
const pressY = Math.round(vh * 0.3);
await p.mouse.move(lineX, pressY); await p.mouse.down(); await sleep(200);
let gs = await gripState();
check('R5 grip appears on press', gs.op === 1, `op=${gs.op}`);
check('R5 grip at press position', Math.abs(gs.cy - pressY) < 6, `cy=${gs.cy.toFixed(0)} want=${pressY}`);
await p.mouse.up(); await sleep(300);
check('R5 grip hides on release', (await gripState()).op === 0);
const pressY2 = Math.round(vh * 0.75);
await p.mouse.move(lineX, pressY2); await p.mouse.down(); await sleep(200);
gs = await gripState();
check('R5 grip follows new press point', gs.op === 1 && Math.abs(gs.cy - pressY2) < 6, `cy=${gs.cy.toFixed(0)} want=${pressY2}`);
const split0 = await p.evaluate(() => window.__app.state.compare.split);
await p.mouse.move(lineX + 120, pressY2, { steps: 6 }); await sleep(150);
const split1 = await p.evaluate(() => window.__app.state.compare.split);
check('R5 press-drag still moves split', split1 > split0 + 0.02, `${split0.toFixed(2)}->${split1.toFixed(2)}`);
await p.mouse.up(); await sleep(200);

// R7：缩放感知——拉远收起讲解卡与提示，拉近恢复
await p.evaluate(() => window.__app.showTheater('shenzhen'));
await p.waitForFunction(() => !document.getElementById('context-card').classList.contains('hidden'), { timeout: 15000 });
await quietAgent();
await p.waitForFunction(() => window.__app.theaterZoomOk() && getComputedStyle(document.getElementById('context-card')).visibility === 'visible', { timeout: 15000 });
await sleep(400);
check('R7 card visible at theater zoom', await p.evaluate(() => window.__app.theaterZoomOk() && !document.getElementById('context-card').classList.contains('zoom-away')));
const tz = await p.evaluate(() => window.__app.theaters.find(t => t.id === 'shenzhen').zoom);
await p.evaluate(z => window.__app.map.setZoom(z), tz - 6);
await p.waitForFunction(() => !window.__app.theaterZoomOk(), { timeout: 15000 }); await sleep(400);
const away = await p.evaluate(() => ({ card: document.getElementById('context-card').classList.contains('zoom-away'), chrome: document.getElementById('card-chrome').classList.contains('zoom-away'), cc: document.getElementById('compare-controls').classList.contains('zoom-away'), vis: getComputedStyle(document.getElementById('context-card')).visibility }));
check('R7 zoomed out hides card+chrome+compare', away.card && away.chrome && away.cc && away.vis === 'hidden', JSON.stringify(away));
await p.evaluate(z => window.__app.map.setZoom(z), tz);
await p.waitForFunction(() => window.__app.theaterZoomOk(), { timeout: 15000 }); await sleep(400);
check('R7 zoom back restores card', await p.evaluate(() => !document.getElementById('context-card').classList.contains('zoom-away') && getComputedStyle(document.getElementById('context-card')).visibility === 'visible'));

// R3：手机端文案边距加大
await p.setViewport({ width: 480, height: 800 });
await gotoApp(p);
await p.evaluate(() => window.__app.showTheater('shenzhen'));
await p.waitForFunction(() => !document.getElementById('context-card').classList.contains('hidden'), { timeout: 15000 });
await quietAgent();
await p.waitForFunction(() => getComputedStyle(document.getElementById('context-card')).visibility === 'visible', { timeout: 15000 }); await sleep(400);
const pad = await p.$eval('#context-card', el => parseFloat(getComputedStyle(el).paddingLeft));
check('R3 mobile card padding generous', pad >= 18, `padding=${pad}px`);

await finish(browser, errs);