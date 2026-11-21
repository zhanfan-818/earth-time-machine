// R2：讲解卡不再设专门拖动按钮，按住空白处（标题区/内边距）即可拖动；边缘缩放/折叠/复位保留。
// 注意：打开剧场时千问向导会主动冒气泡（agent-overlay 会暂时隐去卡片），测试先静默向导再操作卡片。
import { launch, gotoApp, sleep, reporter } from './harness.mjs';

const { browser, page: p, errs } = await launch();
const { check, finish } = reporter();
await gotoApp(p);

const quietAgent = () => p.evaluate(() => {
  const a = window.__app.agent;
  a.timings.idleMs = 1e9; a.timings.nudgeMs = 1e9; a.timings.fadeMs = 1e9;
  a.closeBubbles(); a.close();
});
const waitCard = () => p.waitForFunction(() => {
  const c = document.getElementById('context-card');
  return !c.classList.contains('hidden') && !c.classList.contains('zoom-away')
    && getComputedStyle(c).visibility === 'visible' && window.__app.theaterZoomOk();
}, { timeout: 15000 });
const openTheater = async (id) => {
  await p.evaluate(id => window.__app.showTheater(id), id);
  await p.waitForFunction(() => !document.getElementById('context-card').classList.contains('hidden'), { timeout: 15000 });
  await quietAgent(); await waitCard(); await sleep(450);
};
await openTheater('shenzhen');

const box = () => p.evaluate(() => {
  const c = document.getElementById('context-card'), ch = document.getElementById('card-chrome');
  const r = c.getBoundingClientRect();
  return {
    moved: c.classList.contains('moved'), collapsed: c.classList.contains('collapsed'),
    position: getComputedStyle(c).position, left: r.left, top: r.top, w: r.width, h: r.height,
    chW: ch.getBoundingClientRect().width, chLeft: ch.getBoundingClientRect().left,
    vw: innerWidth, vh: innerHeight,
  };
});
const titlePoint = async () => { const b = await (await p.$('#context-card .card-title')).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
const dragCard = async (tx, ty) => {
  const s0 = await box();
  const g = await titlePoint();
  await p.mouse.move(g.x, g.y); await p.mouse.down();
  await p.mouse.move(g.x + (tx - s0.left), g.y + (ty - s0.top), { steps: 10 });
  await p.mouse.up(); await sleep(250);
};
const dragGrip = async (sel, dx, dy) => {
  const b = await (await p.$(sel)).boundingBox();
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await p.mouse.move(x, y); await p.mouse.down();
  await p.mouse.move(x + dx, y + dy, { steps: 8 }); await p.mouse.up(); await sleep(250);
};
const inside = s => s.left >= 0 && s.top >= 0 && s.left + s.w <= s.vw && s.top + s.h <= s.vh;

// 1) 无专门拖动按钮；按住标题空白处拖动 => 浮动且完整在视口内（卡片较高时 top 会被夹在视口内）
check('no dedicated card-drag button', !(await p.$('#context-card .card-drag')) && !(await p.$('#card-chrome .card-drag')));
let s = await box();
check('card starts anchored', !s.moved && s.position === 'absolute');
await dragCard(400, 300);
s = await box();
check('blank-area drag moves card', s.moved && s.position === 'fixed' && Math.abs(s.left - 400) < 3, JSON.stringify({ l: +s.left.toFixed(0), t: +s.top.toFixed(0) }));
check('moved card inside viewport', inside(s), JSON.stringify({ l: +s.left.toFixed(0), t: +s.top.toFixed(0), w: +s.w.toFixed(0), h: +s.h.toFixed(0) }));

// 2) 移动后仍可拉伸，覆盖层跟随
const w0 = s.w;
await dragGrip('.grip-w', -40, 0);
s = await box();
check('resize works while moved', Math.abs(s.w - (w0 + 40)) < 3 && Math.abs(s.chW - s.w) < 3 && Math.abs(s.chLeft - s.left) < 3, `w ${w0}->${s.w}`);

// 3) 拖出左上 => 夹在视口内
await dragCard(-600, -600);
s = await box();
check('clamped at viewport origin', s.left >= 0 && s.top >= 0 && inside(s), JSON.stringify({ l: +s.left.toFixed(0), t: +s.top.toFixed(0) }));

// 4) 移动态缩到最小 => 箭头；点箭头 => 原位恢复
const pl = s.left, pt = s.top, pw = s.w, ph = s.h;
await dragGrip('.grip-sw', 900, -900);
s = await box();
check('min collapse while moved', s.collapsed);
await p.click('.card-restore'); await sleep(400);
s = await box();
check('restore keeps moved position', s.moved && !s.collapsed && Math.abs(s.left - pl) < 3 && Math.abs(s.top - pt) < 3 && Math.abs(s.w - pw) < 3 && Math.abs(s.h - ph) < 3, JSON.stringify({ got: [+s.left.toFixed(0), +s.top.toFixed(0), +s.w.toFixed(0), +s.h.toFixed(0)], want: [+pl.toFixed(0), +pt.toFixed(0), +pw.toFixed(0), +ph.toFixed(0)] }));

// 5) 复位布局按钮 => 回到锚定
await p.click('#card-chrome .card-reset'); await sleep(300);
s = await box();
check('reset returns to anchor', !s.moved && s.position === 'absolute', JSON.stringify({ moved: s.moved, pos: s.position }));

// 6) 手机端：空白处仍可拖动且完整在视口内
await p.setViewport({ width: 480, height: 800 }); await sleep(400);
await openTheater('shenzhen');
await dragCard(20, 120);
s = await box();
check('mobile card draggable & inside', s.moved && Math.abs(s.left - 20) < 3 && inside(s), JSON.stringify({ l: +s.left.toFixed(0), t: +s.top.toFixed(0), w: +s.w.toFixed(0), h: +s.h.toFixed(0) }));

await finish(browser, errs);