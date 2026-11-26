// 第五轮：分割角调节+两位小数提示、悬浮栏近边磁吸、深时底部纪元轴紧凑化。
import { launch, gotoApp, sleep, reporter } from './harness.mjs';
import { fileURLToPath } from 'node:url';

const { browser, page: p, errs } = await launch();
const { check, finish } = reporter();
await gotoApp(p);
const SHOTS = fileURLToPath(new URL('./shots/', import.meta.url));
const angle = () => p.evaluate(() => window.__app.state.compare.angle);
const badge = () => p.evaluate(() => {
  const b = document.querySelector('.swipe-angle');
  return { show: b.classList.contains('show'), op: parseFloat(getComputedStyle(b).opacity), text: b.querySelector('.swipe-angle-value').textContent };
});

/* ---------- A. 分割线角度 ---------- */
await p.click('#btn-compare'); await sleep(1500);
const lineX = await p.evaluate(() => document.getElementById('swipe-handle').getBoundingClientRect().left);
check('A1 initial angle 0 & vertical', (await angle()) === 0 && !(await p.evaluate(() => document.getElementById('swipe-handle').style.transform)));

// 滚轮 0.5°/格 + 提示两位小数
await p.mouse.move(lineX, 400);
await p.mouse.wheel({ deltaY: 120 }); await sleep(250);
check('A2 wheel rotates +0.5', (await angle()) === 0.5, `angle=${await angle()}`);
let b = await badge();
check('A2 badge shows 0.50°', b.show && b.op === 1 && b.text === '0.50°', JSON.stringify(b));
check('A2 handle rotated & polygon clip', await p.evaluate(() => document.getElementById('swipe-handle').style.transform.includes('rotate(0.5deg)') && document.getElementById('mapB').style.clipPath.startsWith('polygon(')));

// Shift 精调 0.05°
await p.keyboard.down('Shift'); await p.mouse.wheel({ deltaY: 120 }); await p.keyboard.up('Shift'); await sleep(200);
check('A3 shift-wheel fine 0.05', (await angle()) === 0.55, `angle=${await angle()}`);
check('A3 badge 0.55°', (await badge()).text === '0.55°');

// 提示短暂显示后自动隐去
await sleep(2000);
b = await badge();
check('A4 badge auto-hides', !b.show && b.op === 0, JSON.stringify(b));

// Shift+拖动：绕画面中心旋转，指针方位即分割角
const lh = await p.evaluate(() => document.getElementById('swipe-handle').getBoundingClientRect().left);
await p.keyboard.down('Shift');
await p.mouse.move(lh, 400); await p.mouse.down();
await p.mouse.move(920, 650, { steps: 8 }); await sleep(200);
await p.mouse.up(); await p.keyboard.up('Shift'); await sleep(200);
const a5 = await angle();
check('A5 shift-drag rotates to pointer bearing', Math.abs(a5 - (-45)) < 0.6, `angle=${a5}`);
check('A5 badge -45.00°', (await badge()).text === `${a5.toFixed(2)}°` && (await badge()).show);
await p.screenshot({ path: SHOTS + '/r5-compare-angle.png' });

// 键盘 ↑/↓（Shift 精调 0.1）与 0 复位
await p.focus('#swipe-handle');
await p.keyboard.press('ArrowUp'); await sleep(120);
check('A6 ArrowUp +1', Math.abs((await angle()) - (a5 + 1)) < 1e-6, `angle=${await angle()}`);
await p.keyboard.down('Shift'); await p.keyboard.press('ArrowDown'); await p.keyboard.up('Shift'); await sleep(120);
check('A6 shift ArrowDown -0.1', Math.abs((await angle()) - (a5 + 0.9)) < 1e-6, `angle=${await angle()}`);
await p.keyboard.press('0'); await sleep(120);
check('A6 key 0 resets vertical', (await angle()) === 0 && (await badge()).text === '0.00°');

// 双击恢复竖直
await p.mouse.wheel({ deltaY: 120 }); await sleep(150);
await p.mouse.click(lineX, 400, { clickCount: 2 }); await sleep(200);
check('A7 dblclick resets angle', (await angle()) === 0, `angle=${await angle()}`);

// 有角度时：按压点仍在线上、握柄在按压点浮现、拖动沿法线移动分割
await p.evaluate(() => window.__app.compare.setAngle(30)); await sleep(200);
const pt = await p.evaluate(() => {
  const app = window.__app, wrap = document.getElementById('map-wrap');
  const W = wrap.clientWidth, H = wrap.clientHeight;
  const rad = app.state.compare.angle * Math.PI / 180;
  const n = { x: Math.cos(rad), y: Math.sin(rad) }, d = { x: -Math.sin(rad), y: Math.cos(rad) };
  const off = (app.state.compare.split - 0.5) * W;
  const P = { x: W / 2 + n.x * off, y: H / 2 + n.y * off };
  const t = -H * 0.2;
  return { x: P.x + d.x * t, y: P.y + d.y * t, nx: n.x, ny: n.y, split: app.state.compare.split, W };
});
await p.mouse.move(pt.x, pt.y); await p.mouse.down(); await sleep(200);
const gc = await p.evaluate(() => { const r = document.querySelector('.swipe-grip').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, op: parseFloat(getComputedStyle(document.querySelector('.swipe-grip')).opacity) }; });
check('A8 grip appears at press point on rotated line', gc.op === 1 && Math.hypot(gc.x - pt.x, gc.y - pt.y) < 7, JSON.stringify({ gc, pt: { x: +pt.x.toFixed(0), y: +pt.y.toFixed(0) } }));
await p.mouse.move(pt.x + 120 * pt.nx, pt.y + 120 * pt.ny, { steps: 6 }); await sleep(150);
const split1 = await p.evaluate(() => window.__app.state.compare.split);
check('A8 drag moves split along normal', Math.abs(split1 - (pt.split + 120 / pt.W)) < 0.01, `${pt.split.toFixed(3)} -> ${split1.toFixed(3)}`);
await p.mouse.up(); await sleep(150);
check('A8 angle preserved after split drag', (await angle()) === 30);

// 退出再进：角度保持、提示不残留
await p.evaluate(() => window.__app.exitCompare()); await sleep(600);
check('A9 badge hidden on exit', !(await badge()).show);
await p.click('#btn-compare'); await sleep(1500);
check('A9 angle persists re-enter', (await angle()) === 30 && await p.evaluate(() => document.getElementById('swipe-handle').style.transform.includes('rotate(30deg)')));
await p.evaluate(() => { window.__app.compare.setAngle(0); window.__app.exitCompare(); }); await sleep(600);

/* ---------- B. 悬浮工具栏近边磁吸 ---------- */
const tstate = () => p.evaluate(() => {
  const t = document.querySelector('.tools'), tab = document.querySelector('.tools-tab');
  const r = t.getBoundingClientRect();
  return { docked: t.classList.contains('docked'), floating: t.classList.contains('floating'), hint: t.classList.contains('edge-hint'), tabHidden: tab.classList.contains('hidden'), left: r.left, top: r.top, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight };
});
const blank = async () => { const r = await (await p.$('.tools')).boundingBox(); return { x: r.x + 2, y: r.y + r.height / 2 }; };
const dragTools = async (targetLeft, release = true) => {
  const s = await tstate(); const g = await blank();
  await p.mouse.move(g.x, g.y); await p.mouse.down();
  await p.mouse.move(g.x + (targetLeft - s.left), g.y, { steps: 10 });
  const hint = (await tstate()).hint;
  if (release) { await p.mouse.up(); await sleep(400); }
  return { hint, s: await tstate() };
};
// 距左缘 15px 松手 => 吸附到 4px，仍浮动不收起
let r = await dragTools(15);
check('B1 edge-hint while near edge', r.hint);
check('B1 snaps flush to left edge', r.s.floating && !r.s.docked && Math.abs(r.s.left - 4) < 1.5, `left=${r.s.left.toFixed(1)}`);
await p.screenshot({ path: SHOTS + '/r5-tools-snapped.png' });
// 距右缘 10px 松手 => 吸附右侧
const s0 = await tstate();
r = await dragTools(s0.vw - s0.w - 10);
check('B2 snaps flush to right edge', r.s.floating && !r.s.docked && Math.abs(r.s.left - (r.s.vw - r.s.w - 4)) < 1.5, `left=${r.s.left.toFixed(1)}`);
// 贴边（0px）仍收起为箭头（原行为保留）
r = await dragTools(0);
check('B3 flush edge still docks to arrow', r.s.docked && !r.s.tabHidden);
await p.click('.tools-tab'); await sleep(300);
check('B3 expand after dock', (await tstate()).floating);
// 远离边缘松手 => 不吸附
const s1 = await tstate(); const g1 = await blank();
await p.mouse.move(g1.x, g1.y); await p.mouse.down();
await p.mouse.move(g1.x + (500 - s1.left), g1.y + (300 - s1.top), { steps: 10 }); await p.mouse.up(); await sleep(350);
const s2 = await tstate();
check('B4 mid-screen release does not snap', s2.floating && Math.abs(s2.left - 500) < 2 && Math.abs(s2.top - 300) < 2, JSON.stringify({ l: s2.left.toFixed(0), t: s2.top.toFixed(0) }));
await p.click('.tools .panel-reset'); await sleep(250);
check('B5 reset returns to anchor', !(await tstate()).floating);

/* ---------- C. 深时底部纪元轴紧凑化 ---------- */
await p.click('#btn-deeptime'); await sleep(2400);
const bar = await p.evaluate(() => {
  const el = document.getElementById('deeptime-bar');
  const r = el.getBoundingClientRect();
  return {
    h: r.height, top: r.top, bottom: r.bottom, vh: innerHeight,
    eras: document.querySelectorAll('.deep-era:not(.deep-modern)').length,
    chips: document.querySelectorAll('.deep-period').length,
    note: document.getElementById('deep-note').textContent,
    status: !!document.getElementById('deep-texture-status')
  };
});
check('C1 compact bar height <= 150', bar.h <= 150, `h=${bar.h.toFixed(0)}`);
check('C1 bar occupies < 18% viewport', bar.h / bar.vh < 0.18, `${(bar.h / bar.vh * 100).toFixed(1)}%`);
check('C2 all eras/chips/note preserved', bar.eras === 6 && bar.chips === 12 && bar.note.includes('PALEOMAP') && bar.status, JSON.stringify({ e: bar.eras, c: bar.chips }));
await p.click('.deep-period[data-id="cambrian"]'); await sleep(1600);
check('C3 chip still selects period', await p.evaluate(() => document.getElementById('deep-name').textContent === '寒武纪'));
await p.screenshot({ path: SHOTS + '/r5-deeptime-compact.png' });
await p.click('#deep-exit'); await sleep(1400);

// 移动端：深时无浮动讲解卡、轴可横滑
await p.setViewport({ width: 390, height: 844 }); await sleep(500);
await p.click('#btn-deeptime'); await sleep(2200);
const mob = await p.evaluate(() => {
  const bar = document.getElementById('deeptime-bar').getBoundingClientRect();
  const strip = document.getElementById('deep-strip');
  return { cardGone: getComputedStyle(document.getElementById('context-card')).display === 'none', barH: bar.height, scrollable: strip.scrollWidth > strip.clientWidth };
});
check('C4 mobile no floating card & strip scrollable', mob.cardGone && mob.scrollable, JSON.stringify(mob));
await p.screenshot({ path: SHOTS + '/r5-deeptime-mobile.png' });

await finish(browser, errs);