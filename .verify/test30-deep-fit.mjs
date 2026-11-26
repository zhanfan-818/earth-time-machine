// 第六轮：深时球体放大 + 侧栏/讲解卡收展时相机自适应构图（居中于自由画布）。
import { launch, gotoApp, sleep, reporter } from './harness.mjs';
import { fileURLToPath } from 'node:url';

const { browser, page: p, errs } = await launch();
const { check, finish } = reporter();
await gotoApp(p);
const SHOTS = fileURLToPath(new URL('./shots/', import.meta.url));

// 自由画布（与 src/deeptime.js freeRect 同口径）与球心屏幕坐标
const frame = () => p.evaluate(() => {
  const vw = innerWidth, vh = innerHeight, gap = 16;
  let left = gap, right = vw - gap, top = gap, bottom = vh - gap;
  const tb = document.querySelector('.topbar');
  if (tb) top = Math.max(top, tb.getBoundingClientRect().bottom + 8);
  const sb = document.querySelector('.sidebar');
  if (sb && !sb.classList.contains('collapsed')) {
    const r = sb.getBoundingClientRect();
    if (r.width > 40 && r.right < vw * 0.6) left = Math.max(left, r.right + gap);
  }
  const tl = document.querySelector('.tools');
  if (tl && !tl.classList.contains('hidden') && !tl.classList.contains('docked')) {
    const r = tl.getBoundingClientRect();
    if (r.width > 20 && r.height > 20) {
      if (r.width > r.height) {
        if (r.top + r.height / 2 <= vh / 2) top = Math.max(top, r.bottom + gap);
        else bottom = Math.min(bottom, r.top - gap);
      } else if (r.left + r.width / 2 <= vw / 2) left = Math.max(left, r.right + gap);
      else right = Math.min(right, r.left - gap);
    }
  }
  const bar = document.getElementById('deeptime-bar');
  if (!bar.classList.contains('hidden')) bottom = Math.min(bottom, bar.getBoundingClientRect().top - gap);
  if (right - left < 200) { left = gap; right = vw - gap; }
  if (bottom - top < 200) { top = gap; bottom = vh - gap; }
  const m = window.__app.map;
  const dc = window.__app.deepCamera();
  const a = m.project([dc.center[0] + 89.9, dc.center[1]]), b = m.project([dc.center[0] - 89.9, dc.center[1]]);
  const ctr = m.project(dc.center);
  return {
    cx: (left + right) / 2, cy: (top + bottom) / 2, fw: right - left, fh: bottom - top,
    gx: ctr.x, gy: ctr.y, d: Math.hypot(a.x - b.x, a.y - b.y), zoom: m.getZoom(),
    barTop: bar.getBoundingClientRect().top, vw, vh
  };
});
const centered = (f, tol = 34) => Math.hypot(f.gx - f.cx, f.gy - f.cy) < tol;

/* ---------- 桌面 ---------- */
await p.click('#btn-deeptime'); await sleep(2800);
let f = await frame();
check('D1 globe enlarged vs old 1.35 baseline', f.zoom > 1.6 && f.d > 460, JSON.stringify({ z: +f.zoom.toFixed(2), d: f.d.toFixed(0) }));
check('D1 globe centered in free canvas', centered(f), JSON.stringify({ g: [f.gx | 0, f.gy | 0], c: [f.cx | 0, f.cy | 0] }));
check('D1 globe fits free canvas', f.d <= Math.min(f.fw, f.fh) + 24, `d=${f.d.toFixed(0)} min=${Math.min(f.fw, f.fh).toFixed(0)}`);
const ts = await p.evaluate(() => {
  const t = document.querySelector('.tools'), r = t.getBoundingClientRect();
  const tb = document.querySelector('.topbar');
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height, floating: t.classList.contains('floating'), horizontal: t.classList.contains('horizontal'), tbBottom: tb.getBoundingClientRect().bottom, vw: innerWidth };
});
check('D0 tools rotated horizontal pinned flush top on deep entry', ts.floating && ts.horizontal && ts.w > ts.h && Math.abs(ts.top - 4) < 2 && Math.abs((ts.left + ts.right) / 2 - ts.vw / 2) < 3, JSON.stringify({ t: ts.top | 0, cx: ((ts.left + ts.right) / 2) | 0 }));
check('D0 globe clears top tools', f.gy - f.d / 2 >= ts.bottom + 8, JSON.stringify({ globeTop: (f.gy - f.d / 2) | 0, toolsBottom: ts.bottom | 0 }));
await p.screenshot({ path: SHOTS + '/r6-deep-open.png' });
const openCx = f.gx, openZoom = f.zoom;

// 收起侧栏 => 球心左移进入让出的空间，仍居中
await p.click('#sidebar-toggle'); await sleep(1300);
let g = await frame();
check('D2 sidebar collapse recenters globe left', g.gx < openCx - 90 && centered(g), JSON.stringify({ gx: g.gx | 0, cx: g.cx | 0, was: openCx | 0 }));
check('D2 no shrink jump; modest grow into freed space ok', g.zoom >= openZoom - 0.1 && g.zoom <= openZoom + 0.45, `${openZoom.toFixed(2)} -> ${g.zoom.toFixed(2)}`);
check('D2 globe stays clear of bar/topbar', g.gy + g.d / 2 <= g.barTop + 6 && g.gy - g.d / 2 >= -6, JSON.stringify({ top: (g.gy - g.d / 2) | 0, bottom: (g.gy + g.d / 2) | 0, barTop: g.barTop | 0 }));
await p.screenshot({ path: SHOTS + '/r6-deep-sidebar-closed.png' });

// 展开侧栏 => 回到原构图
await p.click('#sidebar-toggle'); await sleep(1300);
g = await frame();
check('D3 sidebar expand restores framing', Math.abs(g.gx - openCx) < 34 && centered(g), `gx=${g.gx | 0} want=${openCx | 0}`);

// 内嵌介绍打开：侧栏宽度不变、无浮动卡 => 自由画布与构图保持稳定
await p.click('.deep-item[data-id="jurassic"]'); await sleep(2400);
g = await frame();
check('D4 inline intro keeps framing (no floating card)', Math.abs(g.gx - openCx) < 34 && centered(g), JSON.stringify({ gx: g.gx | 0, cx: g.cx | 0 }));
await p.screenshot({ path: SHOTS + '/r6-deep-inline.png' });
// 返回上一级回目录 => 构图仍稳定
await p.click('#deeptime-detail .deep-detail-back'); await sleep(1300);
g = await frame();
check('D5 back to catalog keeps framing', Math.abs(g.gx - openCx) < 34 && centered(g), `gx=${g.gx | 0}`);
// 纪元chip切换（无内嵌介绍）=> 构图不漂移
await p.click('.deep-period[data-id="cambrian"]'); await sleep(2200);
g = await frame();
check('D5 chip select without intro keeps framing', Math.abs(g.gx - openCx) < 40 && centered(g), `gx=${g.gx | 0}`);

// 视口变化 => 重新构图
await p.setViewport({ width: 1100, height: 760 }); await sleep(5200);
g = await frame();
check('D6 resize refits framing', centered(g) && g.d <= Math.min(g.fw, g.fh) + 24, JSON.stringify({ g: [g.gx | 0, g.gy | 0], c: [g.cx | 0, g.cy | 0], d: g.d | 0, min: Math.min(g.fw, g.fh) | 0 }));
await p.setViewport({ width: 1440, height: 900 }); await sleep(3000);
const bp = await (await p.$('.tools')).boundingBox();
await p.mouse.move(bp.x + 2, bp.y + bp.height / 2); await p.mouse.down();
await p.mouse.move(2, bp.y + bp.height / 2, { steps: 8 }); await p.mouse.up(); await sleep(500);
const ls = await p.evaluate(() => {
  const t = document.querySelector('.tools'), r = t.getBoundingClientRect();
  return { left: r.left, top: r.top, docked: t.classList.contains('docked'), locked: t.classList.contains('locked'), tabHidden: document.querySelector('.tools-tab').classList.contains('hidden'), resetHidden: getComputedStyle(t.querySelector('.panel-reset')).display === 'none' };
});
check('D7 tools locked: drag to edge neither moves nor collapses', Math.abs(ls.left - ts.left) < 2 && Math.abs(ls.top - ts.top) < 2 && !ls.docked && ls.locked && ls.tabHidden && ls.resetHidden, JSON.stringify(ls));
await p.click('#deep-exit'); await sleep(1400);
const rs = await p.evaluate(() => { const t = document.querySelector('.tools'); return { floating: t.classList.contains('floating'), docked: t.classList.contains('docked'), horizontal: t.classList.contains('horizontal'), locked: t.classList.contains('locked'), left: t.style.left, top: t.style.top }; });
check('D8 exit restores modern tools layout', !rs.floating && !rs.docked && !rs.horizontal && !rs.locked && rs.left === '' && rs.top === '', JSON.stringify(rs));
const mb = await (await p.$('.tools')).boundingBox();
await p.mouse.move(mb.x + 2, mb.y + mb.height / 2); await p.mouse.down();
await p.mouse.move(mb.x - 120, mb.y - 80, { steps: 6 }); await p.mouse.up(); await sleep(300);
check('D8 modern drag restored after exit', await p.evaluate(() => document.querySelector('.tools').classList.contains('floating')));

/* ---------- 移动端 ---------- */
await p.setViewport({ width: 390, height: 844 }); await sleep(600);
await p.click('#btn-deeptime'); await sleep(2800);
let m = await frame();
check('M1 mobile globe above era bar & substantial', m.gy + m.d / 2 <= m.barTop + 6 && m.d > 280, JSON.stringify({ gy: m.gy | 0, barTop: m.barTop | 0, d: m.d | 0 }));
check('M1 mobile centered in free canvas', centered(m, 40), JSON.stringify({ g: [m.gx | 0, m.gy | 0], c: [m.cx | 0, m.cy | 0] }));
check('M1 mobile no floating card', await p.evaluate(() => getComputedStyle(document.getElementById('context-card')).display === 'none'));
await p.screenshot({ path: SHOTS + '/r6-deep-mobile.png' });
const mD = m.d, mCy = m.gy;
// 移动端侧栏为覆盖层：展开目录并打开内嵌介绍都不挤压画布 => 构图稳定
await p.click('#sidebar-toggle'); await sleep(900);
await p.click('.deep-item[data-id="cambrian"]'); await sleep(2200);
m = await frame();
check('M2 mobile overlay sidebar + inline intro keep globe framed', Math.abs(m.gy - mCy) < 30 && centered(m, 40) && m.d > 280, JSON.stringify({ d: m.d | 0, was: mD | 0, gy: m.gy | 0, wasY: mCy | 0 }));
await p.screenshot({ path: SHOTS + '/r6-deep-mobile-open.png' });

// 重复开合稳定性：不累积偏移/不报错
for (let i = 0; i < 2; i++) {
  await p.click('#deeptime-detail .deep-detail-back'); await sleep(1200);
  await p.click('.deep-period[data-id="cambrian"]'); await sleep(2600);
  await p.click('.deep-item[data-id="cambrian"]'); await sleep(1600);
}
m = await frame();
check('M3 repeated open/close stays framed', centered(m, 40) && m.d > 280, JSON.stringify({ g: [m.gx | 0, m.gy | 0], d: m.d | 0 }));

await finish(browser, errs);