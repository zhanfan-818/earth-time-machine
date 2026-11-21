// R8：对比时间条固定于底部居中，不再拖动（方便随时查看当前对比的两期）。
import { launch, gotoApp, sleep, reporter } from './harness.mjs';

const { browser, page: p, errs } = await launch();
const { check, finish } = reporter();
await gotoApp(p);
await p.click('#btn-compare'); await sleep(1500);

const state = () => p.evaluate(() => {
  const t = document.getElementById('compare-controls');
  const r = t.getBoundingClientRect();
  return {
    hidden: t.classList.contains('hidden'), docked: t.classList.contains('docked'), floating: t.classList.contains('floating'),
    position: getComputedStyle(t).position,
    hasGrip: !!t.querySelector('.compare-grip'), hasTab: !!document.querySelector('.compare-tab'),
    left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height,
    cx: r.left + r.width / 2, vw: innerWidth, vh: innerHeight,
    earlyVisible: !!document.getElementById('early-select') && getComputedStyle(document.getElementById('early-select')).display !== 'none',
    lateVisible: !!document.getElementById('late-select') && getComputedStyle(document.getElementById('late-select')).display !== 'none',
  };
});

// 1) 固定底部居中，无握柄/箭头，非浮动
let s = await state();
check('compare bar visible & anchored', !s.hidden && (s.position === 'fixed' || s.position === 'absolute') && !s.floating && !s.docked);
check('no drag grip or dock tab', !s.hasGrip && !s.hasTab);
check('bottom-centered', Math.abs(s.cx - s.vw / 2) < 4 && s.bottom >= s.vh - 40 && s.bottom <= s.vh, JSON.stringify({ cx: +s.cx.toFixed(0), bottom: +s.bottom.toFixed(0), vh: s.vh }));
check('early/late selects visible', s.earlyVisible && s.lateVisible);

// 2) 试图拖动 => 位置不变（固定不可拖）
const before = { left: s.left, top: s.top };
const g = { x: s.left + 6, y: s.top + s.h / 2 };
await p.mouse.move(g.x, g.y); await p.mouse.down();
await p.mouse.move(500, 300, { steps: 10 }); await p.mouse.up(); await sleep(250);
s = await state();
check('drag does not move fixed bar', !s.floating && !s.docked && Math.abs(s.left - before.left) < 2 && Math.abs(s.top - before.top) < 2, JSON.stringify({ l: +s.left.toFixed(0), t: +s.top.toFixed(0) }));

// 3) 下拉仍可用
const v0 = await p.$eval('#late-select', el => el.value);
await p.evaluate(() => { const el = document.getElementById('late-select'); el.selectedIndex = (el.selectedIndex + 1) % el.options.length; el.dispatchEvent(new Event('change', { bubbles: true })); });
await sleep(400);
const v1 = await p.$eval('#late-select', el => el.value);
check('late select usable', v1 !== v0, `${v0} -> ${v1}`);

// 4) 退出对比 => 隐藏；重进 => 仍固定底部居中
await p.evaluate(() => document.getElementById('btn-compare').click()); await sleep(1000);
s = await state();
check('exit hides bar', s.hidden);
await p.evaluate(() => document.getElementById('btn-compare').click()); await sleep(1500);
s = await state();
check('re-enter anchored bottom-center', !s.hidden && (s.position === 'fixed' || s.position === 'absolute') && !s.floating && Math.abs(s.cx - s.vw / 2) < 4 && s.bottom >= s.vh - 40);

await finish(browser, errs);