// 单板块宙按钮：底端与其他纪元小板块齐平；名称/时间跨度两行各自水平居中；字号不变。
import { launch, gotoApp, sleep, reporter } from './harness.mjs';
import { fileURLToPath } from 'node:url';

const { browser, page: p, errs } = await launch();
const { check, finish } = reporter();
await gotoApp(p);
const SHOTS = fileURLToPath(new URL('./shots/', import.meta.url));

await p.click('#btn-deeptime'); await sleep(2600);

const geo = () => p.evaluate(() => {
  const chip = document.querySelector('.deep-period[data-id="cambrian"]').getBoundingClientRect();
  return ['hadean', 'archean', 'proterozoic'].map(id => {
    const head = document.querySelector(`.deep-era-head[data-id="${id}"]`);
    const hr = head.getBoundingClientRect();
    const name = head.querySelector('.deep-era-name');
    const small = head.querySelector('small');
    const nr = name.getBoundingClientRect(), sr = small.getBoundingClientRect();
    const cx = r => (r.left + r.right) / 2;
    return {
      id,
      bottomDelta: +(hr.bottom - chip.bottom).toFixed(2),
      nameCenterDelta: +(cx(nr) - cx(hr)).toFixed(2),
      rangeCenterDelta: +(cx(sr) - cx(hr)).toFixed(2),
      twoRows: sr.top >= nr.bottom - 0.5,
      nameFont: getComputedStyle(name).fontSize,
      rangeFont: getComputedStyle(small).fontSize,
      rangeText: small.textContent
    };
  });
});

let g = await geo();
for (const r of g) {
  check(`${r.id} bottom flush with chips`, Math.abs(r.bottomDelta) < 1.5, `delta=${r.bottomDelta}`);
  check(`${r.id} name row centered`, Math.abs(r.nameCenterDelta) < 1, `delta=${r.nameCenterDelta}`);
  check(`${r.id} range row centered on 2nd line`, r.twoRows && Math.abs(r.rangeCenterDelta) < 1, JSON.stringify({ two: r.twoRows, d: r.rangeCenterDelta }));
  check(`${r.id} fonts unchanged`, r.nameFont === '12.5px' && r.rangeFont === '9px', JSON.stringify({ n: r.nameFont, r: r.rangeFont }));
}
check('range moved below name', g.every(r => /Ma$/.test(r.rangeText)), JSON.stringify(g.map(r => r.rangeText)));

await p.screenshot({ path: SHOTS + 'single-01-desktop-strip.png', clip: { x: 0, y: 740, width: 1400, height: 140 } });

// 点击单板块头仍切换时期（内嵌介绍）
await p.click('.deep-era-head[data-id="hadean"]'); await sleep(1800);
check('hadean head still selects', await p.evaluate(() => document.getElementById('deep-name').textContent === '冥古宙'));

// 手机视口同样对齐 + 居中
await p.setViewport({ width: 390, height: 780 }); await sleep(1200);
g = await geo();
for (const r of g) {
  check(`mobile ${r.id} flush+centered`, Math.abs(r.bottomDelta) < 1.5 && Math.abs(r.nameCenterDelta) < 1 && Math.abs(r.rangeCenterDelta) < 1 && r.twoRows, JSON.stringify(r));
}
await p.screenshot({ path: SHOTS + 'single-02-mobile-strip.png' });

await finish(browser, errs);
