// 第六轮：深时球体放大 + 侧栏/讲解卡收展时相机自适应构图（居中于自由画布）。
import { launch, gotoApp, sleep, reporter } from './harness.mjs';

const { browser, page: p, errs } = await launch();
const { check, finish } = reporter();
await gotoApp(p);
const SHOTS = 'E:/ds工作区/.tmp-shots';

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
  const card = document.getElementById('context-card');
  if (!card.classList.contains('hidden') && !card.classList.contains('collapsed')) {
    const r = card.getBoundingClientRect();
    if (r.width > 40 && r.height > 40) {
      if (r.width > vw * 0.6 && r.top > vh * 0.35) bottom = Math.min(bottom, r.top + r.height * 0.45 - gap);
      else if (r.left + r.width / 2 > vw / 2) right = Math.min(right, r.left - gap);
      else left = Math.max(left, r.right + gap);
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
    cardTop: card.getBoundingClientRect().top, barTop: bar.getBoundingClientRect().top, vw, vh
  };
});
const centered = (f, tol = 34) => Math.hypot(f.gx - f.cx, f.gy - f.cy) < tol;

/* ---------- 桌面 ---------- */
await p.click('#btn-deeptime'); await sleep(2800);
let f = await frame();
check('D1 globe enlarged vs old 1.35 baseline', f.zoom > 1.6 && f.d > 460, JSON.stringify({ z: +f.zoom.toFixed(2), d: f.d.toFixed(0) }));
check('D1 globe centered in free canvas', centered(f), JSON.stringify({ g: [f.gx | 0, f.gy | 0], c: [f.cx | 0, f.cy | 0] }));
check('D1 globe fits free canvas', f.d <= Math.min(f.fw, f.fh) + 24, `d=${f.d.toFixed(0)} min=${Math.min(f.fw, f.fh).toFixed(0)}`);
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

// 关闭讲解卡 => 球心右移、画布变宽后仍居中
await p.click('#context-card .card-close'); await sleep(1300);
g = await frame();
check('D4 card close recenters globe right', g.gx > openCx + 90 && centered(g), JSON.stringify({ gx: g.gx | 0, cx: g.cx | 0 }));
await p.screenshot({ path: SHOTS + '/r6-deep-card-closed.png' });
// 点纪元chip重新开卡 => 构图恢复
await p.click('.deep-period[data-id="jurassic"]'); await sleep(2200);
g = await frame();
check('D5 period select re-fits with card', Math.abs(g.gx - openCx) < 40 && centered(g), `gx=${g.gx | 0}`);

// 视口变化 => 重新构图
await p.setViewport({ width: 1100, height: 760 }); await sleep(5200);
g = await frame();
check('D6 resize refits framing', centered(g) && g.d <= Math.min(g.fw, g.fh) + 24, JSON.stringify({ g: [g.gx | 0, g.gy | 0], c: [g.cx | 0, g.cy | 0], d: g.d | 0, min: Math.min(g.fw, g.fh) | 0 }));
await p.setViewport({ width: 1440, height: 900 }); await sleep(3000);
await p.click('#deep-exit'); await sleep(1400);

/* ---------- 移动端 ---------- */
await p.setViewport({ width: 390, height: 844 }); await sleep(600);
await p.click('#btn-deeptime'); await sleep(2800);
let m = await frame();
check('M1 mobile globe above drawer & substantial', m.gy < m.cardTop && m.d > 280, JSON.stringify({ gy: m.gy | 0, cardTop: m.cardTop | 0, d: m.d | 0 }));
check('M1 mobile centered in free canvas', centered(m, 40), JSON.stringify({ g: [m.gx | 0, m.gy | 0], c: [m.cx | 0, m.cy | 0] }));
await p.screenshot({ path: SHOTS + '/r6-deep-mobile.png' });
const mD = m.d, mCy = m.gy;
await p.click('#context-card .card-close'); await sleep(2200);
m = await frame();
check('M2 mobile card close recenters globe into freed space', m.gy > mCy + 30 && centered(m, 40) && m.d > 280, JSON.stringify({ d: m.d | 0, was: mD | 0, gy: m.gy | 0, wasY: mCy | 0 }));
await p.screenshot({ path: SHOTS + '/r6-deep-mobile-open.png' });

// 重复收展稳定性：不累积偏移/不报错
for (let i = 0; i < 2; i++) {
  await p.click('.deep-period[data-id="cambrian"]'); await sleep(2600);
  await p.click('#context-card .card-close'); await sleep(2000);
}
m = await frame();
check('M3 repeated open/close stays framed', centered(m, 40) && m.d > 280, JSON.stringify({ g: [m.gx | 0, m.gy | 0], d: m.d | 0 }));

await finish(browser, errs);