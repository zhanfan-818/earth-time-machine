// 纪元轴末尾「现代」板块：白框、顶端对齐、位于新生代右侧、点击回现代。
import { launch, gotoApp, sleep, reporter } from './harness.mjs';
import { fileURLToPath } from 'node:url';

const { browser, page: p, errs } = await launch();
const { check, finish } = reporter();
await gotoApp(p);
const SHOTS = fileURLToPath(new URL('./shots/', import.meta.url));

await p.click('#btn-deeptime'); await sleep(2800);

const info = await p.evaluate(() => {
  const strip = document.querySelector('.deep-strip');
  strip.scrollLeft = strip.scrollWidth;
  const blocks = [...strip.querySelectorAll('.deep-era')];
  const mod = blocks[blocks.length - 1];
  const h = mod.querySelector('.deep-era-head');
  const cs = getComputedStyle(mod);
  const cen = blocks.find(b => b.textContent.includes('新生代'));
  const mr = mod.getBoundingClientRect(), cr = cen.getBoundingClientRect();
  return {
    name: h.querySelector('.deep-era-name').textContent,
    range: h.querySelector('small').textContent,
    borderTop: cs.borderTopColor, borderTopW: cs.borderTopWidth,
    topDelta: mr.top - cr.top,
    rightOfCen: mr.left >= cr.right - 1,
    isLast: mod === strip.lastElementChild,
    ariaLabel: h.getAttribute('aria-label'),
    clickable: h.tagName === 'BUTTON'
  };
});
check('modern block is last in strip', info.isLast && info.rightOfCen, JSON.stringify({ last: info.isLast, right: info.rightOfCen }));
check('label 现代 + 2014–2026', info.name === '现代' && info.range === '2014–2026', JSON.stringify({ n: info.name, r: info.range }));
check('white frame', /^rgb\((2[34]\d|25[0-5]),\s*(2[3-5]\d|2[45]\d|25[0-5]),\s*(2[4-5]\d|25[0-5])\)$/.test(info.borderTop) && parseFloat(info.borderTopW) >= 2, JSON.stringify({ c: info.borderTop, w: info.borderTopW }));
check('top aligned with 新生代', Math.abs(info.topDelta) < 2, `delta=${info.topDelta.toFixed(1)}`);
check('head is button with aria-label', info.clickable && info.ariaLabel === '进入现代模式', info.ariaLabel);

await p.screenshot({ path: SHOTS + 'modern-01-strip.png', clip: { x: 0, y: 620, width: 1400, height: 260 } });

// 点击 → 退出深时回现代
await p.click('.deep-modern .deep-era-head'); await sleep(1800);
const after = await p.evaluate(() => ({
  mode: window.__app.state.mode,
  barHidden: document.getElementById('deeptime-bar').classList.contains('hidden'),
  wayback: window.__app.map.getLayoutProperty('wayback', 'visibility')
}));
check('click exits deeptime to modern', after.mode !== 'deeptime' && after.barHidden && after.wayback === 'visible', JSON.stringify(after));

// 再次进入仍可点击（重复可用）
await p.click('#btn-deeptime'); await sleep(2600);
await p.evaluate(() => { const s = document.querySelector('.deep-strip'); s.scrollLeft = s.scrollWidth; });
await p.click('.deep-modern .deep-era-head'); await sleep(1600);
check('re-entry repeatable', (await p.evaluate(() => window.__app.state.mode)) !== 'deeptime');

// 手机视口（纯尺寸切换，避免 isMobile 触发页面重载）：板块可达且点击同样退出
await p.setViewport({ width: 390, height: 780 });
await sleep(900);
await p.click('#btn-deeptime'); await sleep(2600);
const mob = await p.evaluate(() => {
  const strip = document.querySelector('.deep-strip');
  strip.scrollLeft = strip.scrollWidth;
  const mod = document.querySelector('.deep-modern');
  const r = mod.getBoundingClientRect();
  return { inView: r.right <= innerWidth + 2 && r.left >= -2, w: r.width };
});
check('mobile strip reaches modern block', mob.inView, JSON.stringify(mob));
await p.screenshot({ path: SHOTS + 'modern-02-mobile-strip.png' });
await p.click('.deep-modern .deep-era-head'); await sleep(1600);
check('mobile click exits deeptime', (await p.evaluate(() => window.__app.state.mode)) !== 'deeptime');

await finish(browser, errs);
