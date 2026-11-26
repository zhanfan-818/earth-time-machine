// 深时顶栏去掉「回到数字地球」按钮：现代模式保留，深时隐藏，退出恢复。
import { launch, gotoApp, sleep, reporter } from './harness.mjs';
import { fileURLToPath } from 'node:url';

const { browser, page: p, errs } = await launch();
const { check, finish } = reporter();
await gotoApp(p);
const SHOTS = fileURLToPath(new URL('./shots/', import.meta.url));

const globeState = () => p.evaluate(() => {
  const g = document.getElementById('tool-globe');
  const r = g.getBoundingClientRect();
  const t = document.querySelector('.tools').getBoundingClientRect();
  return {
    display: getComputedStyle(g).display, visible: r.width > 4 && r.height > 4,
    toolsTop: t.top, toolsW: t.width,
    others: [...document.querySelectorAll('.tools .tool')].filter(b => b.id !== 'tool-globe')
      .map(b => getComputedStyle(b).display)
  };
});

// 现代模式：按钮在
let s = await globeState();
check('modern keeps globe button', s.visible && s.display !== 'none', JSON.stringify({ d: s.display, v: s.visible }));
await p.screenshot({ path: SHOTS + 'globe-01-modern-tools.png', clip: { x: 0, y: 0, width: 1400, height: 120 } });

// 进入深时：隐藏，其余工具仍在，顶栏仍贴顶
await p.click('#btn-deeptime'); await sleep(2800);
s = await globeState();
check('deeptime hides globe button', !s.visible && s.display === 'none', JSON.stringify({ d: s.display, v: s.visible }));
check('deeptime keeps other tools visible', s.others.every(d => d !== 'none') && s.others.length >= 5, JSON.stringify(s.others));
check('deeptime tools strip still pinned flush top', Math.abs(s.toolsTop - 4) < 2 && s.toolsW > 100, JSON.stringify({ top: s.toolsTop | 0, w: s.toolsW | 0 }));
const mode = await p.evaluate(() => window.__app.state.mode);
check('deeptime mode active', mode === 'deeptime', mode);
await p.screenshot({ path: SHOTS + 'globe-02-deeptime-tools.png', clip: { x: 0, y: 0, width: 1400, height: 120 } });

// 深时内点击子板块仍正常（内嵌介绍不受影响）
await p.evaluate(() => window.__app.gotoPeriod('jurassic')); await sleep(2200);
s = await globeState();
check('inline intro unaffected, globe still hidden', s.display === 'none', s.display);

// 退出深时：按钮恢复
await p.click('#btn-deeptime'); await sleep(1600);
s = await globeState();
check('exit deeptime restores globe button', s.visible && s.display !== 'none', JSON.stringify({ d: s.display, v: s.visible }));

// 现代模式按钮功能仍在（点击回全景不报错）
await p.click('#tool-globe'); await sleep(1400);
check('modern globe click still works', (await p.evaluate(() => window.__app.state.mode)) !== 'deeptime');

console.log('ERRORS:', errs.length ? errs.slice(0, 6) : 'none');
await finish(browser, errs);
