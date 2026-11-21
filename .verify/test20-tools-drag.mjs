// R2：工具栏不再设专门拖动按钮，按住空白区域即可拖动；拖到边缘收起为箭头，点箭头展开。
import { launch, gotoApp, sleep, reporter } from './harness.mjs';

const { browser, page: p, errs } = await launch();
const { check, finish } = reporter();
await gotoApp(p);

const state = () => p.evaluate(() => {
  const t = document.querySelector('.tools'), tab = document.querySelector('.tools-tab');
  const r = t.getBoundingClientRect();
  return {
    docked: t.classList.contains('docked'), floating: t.classList.contains('floating'),
    tabHidden: tab.classList.contains('hidden'), tabEdge: tab.dataset.edge || null,
    tabRect: tab.getBoundingClientRect().toJSON(),
    left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height,
    vw: innerWidth, vh: innerHeight, display: getComputedStyle(t).display,
    hasReset: !!t.querySelector('.panel-reset'),
  };
});
// 空白点：容器左侧内边距中点（避开按钮与圆角）
const blankPoint = async () => { const r = await (await p.$('.tools')).boundingBox(); return { x: r.x + 2, y: r.y + r.height / 2 }; };
const dragTo = async (edge) => {
  let s = await state();
  if (s.docked) { await p.click('.tools-tab'); await sleep(200); s = await state(); }
  const g = await blankPoint();
  let tx = g.x, ty = g.y;
  if (edge === 'left') tx = g.x - s.left;
  else if (edge === 'right') tx = g.x + (s.vw - s.w - s.left);
  else if (edge === 'top') ty = g.y - s.top;
  else if (edge === 'bottom') ty = g.y + (s.vh - s.h - s.top);
  else if (edge === 'center') { tx = g.x + (500 - s.left); ty = g.y + (300 - s.top); }
  await p.mouse.move(g.x, g.y); await p.mouse.down();
  await p.mouse.move(tx, ty, { steps: 10 }); await p.mouse.up();
  await sleep(200);
  return state();
};
const inside = s => s.left >= 0 && s.top >= 0 && s.right <= s.vw && s.bottom <= s.vh;

// 1) 默认锚定，无专门拖动按钮，仅有复位按钮
let s = await state();
check('anchored, reset button present, no dedicated drag grip', !s.floating && !s.docked && s.display !== 'none' && s.hasReset && !(await p.$('.tools .tool-drag')));

// 2) 按住空白处拖到中间 => 浮动且完整在视口内
s = await dragTo('center');
check('blank-area drag to center floats', s.floating && !s.docked && s.tabHidden, JSON.stringify({ f: s.floating, d: s.docked }));
check('center fully inside', inside(s), JSON.stringify({ l: +s.left.toFixed(0), t: +s.top.toFixed(0) }));

// 3) 四条边：拖到边 => 收起为箭头；点箭头 => 展开且不被边缘挡
for (const edge of ['left', 'top', 'right', 'bottom']) {
  s = await dragTo(edge);
  check(`${edge}: docked to arrow`, s.docked && !s.tabHidden && s.tabEdge === edge && s.display === 'none', JSON.stringify({ d: s.docked, e: s.tabEdge }));
  const tr = s.tabRect;
  const atEdge = edge === 'left' ? tr.left <= 1 : edge === 'right' ? tr.right >= s.vw - 1 : edge === 'top' ? tr.top <= 1 : tr.bottom >= s.vh - 1;
  check(`${edge}: tab sits on edge`, atEdge);
  if (!s.tabHidden) { await p.click('.tools-tab'); await sleep(200); }
  s = await state();
  check(`${edge}: expand floats & inside`, s.floating && !s.docked && s.tabHidden && inside(s));
}

// 4) 展开后工具仍可用
const z0 = await p.evaluate(() => window.__app.map.getZoom());
await p.click('#tool-zoomin'); await sleep(600);
const z1 = await p.evaluate(() => window.__app.map.getZoom());
check('tool still clickable after expand', z1 > z0, `z ${z0.toFixed(2)} -> ${z1.toFixed(2)}`);

// 5) 复位按钮回到锚定
await p.click('.tools .panel-reset'); await sleep(200);
s = await state();
check('reset returns to anchor', !s.floating && !s.docked && s.tabHidden);

await finish(browser, errs);