import { launch, gotoApp, sleep } from './harness.mjs';
const OUT = 'E:/ds工作区/.tmp-shots/';
const { browser, page: p } = await launch();
const quiet = () => p.evaluate(() => { const a = window.__app.agent; a.timings.idleMs = 1e9; a.timings.nudgeMs = 1e9; a.closeBubbles(); a.close(); });
const waitCard = () => p.waitForFunction(() => { const c = document.getElementById('context-card'); return !c.classList.contains('hidden') && getComputedStyle(c).visibility === 'visible' && window.__app.theaterZoomOk(); }, { timeout: 15000 });
const shot = n => p.screenshot({ path: OUT + n });
const pressGrip = async () => { const g = await p.evaluate(() => { const h = document.getElementById('swipe-handle').getBoundingClientRect(); return { x: h.left, y: innerHeight * 0.3 }; }); await p.mouse.move(g.x, g.y); await p.mouse.down(); await sleep(250); };

await gotoApp(p); await sleep(800); await shot('01-desktop-home.png');
await p.evaluate(() => window.__app.showTheater('shenzhen'));
await p.waitForFunction(() => !document.getElementById('context-card').classList.contains('hidden'), { timeout: 15000 });
await quiet(); await waitCard(); await sleep(700); await shot('02-desktop-card.png');
await pressGrip(); await shot('03-desktop-compare-press.png'); await p.mouse.up(); await sleep(200);
await p.evaluate(() => { const a = window.__app.agent; a.timings.fadeMs = 1e9; a.openBubbles(); }); await sleep(700); await shot('04-desktop-agent.png');

await p.setViewport({ width: 480, height: 800 }); await gotoApp(p);
await p.evaluate(() => window.__app.showTheater('shenzhen'));
await p.waitForFunction(() => !document.getElementById('context-card').classList.contains('hidden'), { timeout: 15000 });
await quiet(); await waitCard(); await sleep(700); await shot('05-mobile-card.png');
await pressGrip(); await shot('06-mobile-compare-press.png'); await p.mouse.up();
await browser.close();
console.log('shots done');