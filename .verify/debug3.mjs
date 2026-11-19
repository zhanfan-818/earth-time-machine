import puppeteer from 'puppeteer-core';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = process.argv[2] || 'http://localhost:4173/';
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const p = await browser.newPage(); await p.setViewport({ width: 1440, height: 900 });
await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
await p.waitForFunction('window.__app && window.__app.map.loaded()', { timeout: 45000 });
await sleep(1000);
await p.click('#intro-start'); await sleep(600);
const info0 = await p.evaluate(() => {
  const panel = document.getElementById('panel-routes');
  const item = document.querySelector('.route-item');
  const r = item && item.getBoundingClientRect();
  return { panelHidden: panel.classList.contains('hidden'), panelDisplay: getComputedStyle(panel).display, itemCount: document.querySelectorAll('.route-item').length, rect: r && { x: r.x, y: r.y, w: r.width, h: r.height }, sidebarCollapsed: document.getElementById('sidebar').classList.contains('collapsed') };
});
console.log('before tab:', JSON.stringify(info0));
await p.click('.sidebar-tab[data-panel="panel-routes"]'); await sleep(400);
const info1 = await p.evaluate(() => {
  const panel = document.getElementById('panel-routes');
  const item = document.querySelector('.route-item');
  const r = item && item.getBoundingClientRect();
  const cs = item && getComputedStyle(item);
  return { panelHidden: panel.classList.contains('hidden'), panelDisplay: getComputedStyle(panel).display, rect: r && { x: r.x, y: r.y, w: r.width, h: r.height }, display: cs && cs.display, vis: cs && cs.visibility, sidebarCollapsed: document.getElementById('sidebar').classList.contains('collapsed'), activeTab: document.querySelector('.sidebar-tab.active').dataset.panel };
});
console.log('after tab:', JSON.stringify(info1));
await browser.close();