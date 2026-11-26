// 深时控制排图标：播放漂移按钮恒为方块■（状态靠 playing 底色/aria），下一纪元单三角▶。
import { launch, gotoApp, sleep, reporter } from './harness.mjs';
import { fileURLToPath } from 'node:url';

const { browser, page: p, errs } = await launch();
const { check, finish } = reporter();
await gotoApp(p);
const SHOTS = fileURLToPath(new URL('./shots/', import.meta.url));

await p.click('#btn-deeptime'); await sleep(2600);
const icons = () => p.evaluate(() => ({
  play: document.getElementById('deep-play').textContent.trim(),
  next: document.getElementById('deep-next').textContent.trim(),
  prev: document.getElementById('deep-prev').textContent.trim(),
  playing: document.getElementById('deep-play').classList.contains('playing')
}));
let s = await icons();
check('idle: play ■ / next single ▶ / prev ◀', s.play === '■' && s.next === '▶' && s.prev === '◀' && !s.playing, JSON.stringify(s));
await p.screenshot({ path: SHOTS + 'icons-01-paused.png', clip: { x: 0, y: 686, width: 700, height: 96 } });

await p.click('#deep-play'); await sleep(600);
s = await icons();
check('playing: pause icon is square ■', s.play === '■' && s.playing, JSON.stringify(s));
await p.screenshot({ path: SHOTS + 'icons-02-playing.png', clip: { x: 0, y: 686, width: 700, height: 96 } });
await p.click('#deep-play'); await sleep(400);
s = await icons();
check('stop returns to ■ without playing', s.play === '■' && !s.playing, JSON.stringify(s));

const before = await p.evaluate(() => document.getElementById('deep-name').textContent);
await p.click('#deep-next'); await sleep(1400);
const after = await p.evaluate(() => document.getElementById('deep-name').textContent);
check('next still advances period', before !== after, `${before} -> ${after}`);

await finish(browser, errs);
