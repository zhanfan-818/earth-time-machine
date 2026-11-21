// R2 回归：讲解栏边缘缩放/折叠/收起-恢复/覆盖层对齐（锚定态与移动态），合并自旧 test19/21/24，改用 harness 与空白拖动。
import { launch, gotoApp, sleep, reporter } from './harness.mjs';

const { browser, page: p, errs } = await launch();
const { check, finish } = reporter();
await gotoApp(p);
const quietAgent = () => p.evaluate(() => {
  const a = window.__app.agent; a.timings.idleMs = 1e9; a.timings.nudgeMs = 1e9; a.timings.fadeMs = 1e9; a.closeBubbles(); a.close();
});
const waitCard = () => p.waitForFunction(() => {
  const c = document.getElementById('context-card');
  return !c.classList.contains('hidden') && !c.classList.contains('zoom-away') && getComputedStyle(c).visibility === 'visible' && window.__app.theaterZoomOk();
}, { timeout: 15000 });
const openTheater = async () => {
  await p.evaluate(() => window.__app.showTheater('shenzhen'));
  await p.waitForFunction(() => !document.getElementById('context-card').classList.contains('hidden'), { timeout: 15000 });
  await quietAgent(); await waitCard(); await sleep(450);
};
await openTheater();

const box = () => p.evaluate(() => {
  const c = document.getElementById('context-card'), ch = document.getElementById('card-chrome'), tab = document.querySelector('.card-restore'), t = document.querySelector('.tools');
  const r = c.getBoundingClientRect(), tr = tab.getBoundingClientRect();
  return {
    hidden: c.classList.contains('hidden'), collapsed: c.classList.contains('collapsed'), folded: c.classList.contains('folded'), moved: c.classList.contains('moved'),
    display: getComputedStyle(c).display, left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height,
    chromeHidden: ch.classList.contains('hidden'), chW: ch.getBoundingClientRect().width, chH: ch.getBoundingClientRect().height,
    chLeft: ch.getBoundingClientRect().left, chTop: ch.getBoundingClientRect().top,
    tabHidden: tab.classList.contains('hidden'), tabRight: tr.right, tabTop: tr.top,
    toolsRight: t.getBoundingClientRect().right, vw: innerWidth, vh: innerHeight,
    narrationDisplay: getComputedStyle(c.querySelector('.card-narration')).display,
    gripW: getComputedStyle(ch.querySelector('.grip-w')).display, gripN: getComputedStyle(ch.querySelector('.grip-n')).display,
  };
});
const dragGrip = async (sel, dx, dy) => {
  const b = await (await p.$(sel)).boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + dx, y + dy, { steps: 8 }); await p.mouse.up(); await sleep(250);
};
const titlePoint = async () => { const b = await (await p.$('#context-card .card-title')).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
const dragCard = async (tx, ty) => {
  const s0 = await box(); const g = await titlePoint();
  await p.mouse.move(g.x, g.y); await p.mouse.down(); await p.mouse.move(g.x + (tx - s0.left), g.y + (ty - s0.top), { steps: 10 }); await p.mouse.up(); await sleep(250);
};
const near = (a, b) => Math.abs(a - b) < 4;

// 1) 覆盖层对齐 + 桌面把手
let s = await box();
check('chrome aligned', !s.chromeHidden && near(s.chW, s.w) && near(s.chH, s.h) && near(s.chLeft, s.left) && near(s.chTop, s.top), JSON.stringify({ w: s.w, chW: s.chW }));
check('desktop grips w shown n hidden', s.gripW !== 'none' && s.gripN === 'none');

// 2) 锚定态边缘缩放：左缘变宽、底缘变矮
const w0 = s.w, h0 = s.h;
await dragGrip('.grip-w', -80, 0); s = await box();
check('anchored west grip widens', s.w > w0 + 60 && near(s.chW, s.w), `w ${w0}->${s.w}`);
await dragGrip('.grip-s', 0, -120); s = await box();
check('anchored south grip shrinks height', s.h < h0 - 80 && near(s.chH, s.h), `h ${h0}->${s.h}`);

// 3) 折叠/展开
await p.click('.card-fold'); await sleep(300); s = await box();
check('fold hides narration & slim', s.folded && s.narrationDisplay === 'none' && s.h < 200 && s.gripW === 'none', JSON.stringify({ h: s.h }));
await p.click('.card-fold'); await sleep(300); s = await box();
check('unfold restores', !s.folded && s.narrationDisplay !== 'none' && s.h > 200);

// 4) 锚定态部分收缩不隐藏；缩到最小 => 贴边箭头 + 工具栏回收空间
const w1 = s.w, h1 = s.h;
await dragGrip('.grip-s', 0, -40); s = await box();
check('partial shrink stays visible', !s.collapsed && s.display !== 'none' && s.h < h1);
const toolsBefore = s.toolsRight;
await dragGrip('.grip-sw', 900, -900); s = await box();
check('min collapse hides card', s.collapsed && s.display === 'none' && s.chromeHidden);
check('arrow at right edge', !s.tabHidden && s.tabRight >= s.vw - 1 && s.tabTop > 0 && s.tabTop < s.vh, JSON.stringify({ r: s.tabRight, t: s.tabTop }));
check('tools reclaim space', s.toolsRight > toolsBefore + 40, `tools ${toolsBefore}->${s.toolsRight}`);
await p.click('.card-restore'); await sleep(350); s = await box();
check('arrow restores pre-shrink size', !s.collapsed && s.display !== 'none' && s.tabHidden && near(s.w, w1), JSON.stringify({ w: s.w, w1 }));
check('chrome aligned after restore', !s.chromeHidden && near(s.chW, s.w) && near(s.chH, s.h));

// 5) 移动态边缘缩放：对边固定
await dragCard(400, 200); let a = await box();
check('moved via blank drag', a.moved);
await dragGrip('.grip-w', 80, 0); let b = await box();
check('moved west grip: left follows right fixed', near(b.left, a.left + 80) && near(b.right, a.right) && near(b.w, a.w - 80), JSON.stringify({ l: b.left, r: b.right, w: b.w }));
a = b;
await dragGrip('.grip-s', 0, 60); b = await box();
check('moved south grip: bottom follows top fixed', near(b.bottom, a.bottom + 60) && near(b.top, a.top), JSON.stringify({ t: b.top, b: b.bottom }));

// 6) 手机端：全新启动（避免桌面缩放残留的内联样式），把手切换 + 锚定/移动态顶缘缩放
await p.setViewport({ width: 480, height: 800 });
await gotoApp(p);
await openTheater(); s = await box();
check('mobile grips n shown w hidden', s.gripN !== 'none' && s.gripW === 'none');
const mh0 = s.h;
await dragGrip('.grip-n', 0, -80); s = await box();
check('mobile anchored north grip grows height', s.h > mh0 + 40, `h ${mh0}->${s.h}`);
await dragCard(20, 120); a = await box();
await dragGrip('.grip-n', 0, 60); b = await box();
check('mobile moved north grip shrinks from top', near(b.top, a.top + 60) && near(b.bottom, a.bottom) && near(b.h, a.h - 60), JSON.stringify({ t: b.top, b: b.bottom, h: b.h }));

await finish(browser, errs);