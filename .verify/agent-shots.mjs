// 目视检查截图：node .verify/agent-shots.mjs [url]
import puppeteer from 'puppeteer-core';
import zlib from 'node:zlib';
import fs from 'node:fs';

const URL = process.argv[2] || 'http://localhost:4173/';
const BIN = 'C:/Users/RAHUYU/.cache/puppeteer/chrome-headless-shell/win64-154.0.8037.57/chrome-headless-shell-win64/chrome-headless-shell.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function mockPng() {
  const w = 256, h = 256;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 3);
    for (let x = 0; x < w; x++) {
      raw[row + 1 + x * 3] = 30 + (x % 70);
      raw[row + 2 + x * 3] = 50 + (y % 70);
      raw[row + 3 + x * 3] = 80;
    }
  }
  const crcTable = [...Array(256)].map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = b => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => {
    const l = Buffer.alloc(4); l.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t), d]);
    const cr = Buffer.alloc(4); cr.writeUInt32BE(crc(td));
    return Buffer.concat([l, td, cr]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const TILE = mockPng();
fs.mkdirSync('.verify/shots', { recursive: true });

const browser = await puppeteer.launch({ executablePath: BIN, headless: 'shell', args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl'], defaultViewport: { width: 1440, height: 900 } });
const page = await browser.newPage();
await page.setRequestInterception(true);
page.on('request', req => {
  const u = req.url();
  if (u.includes('wayback') && u.includes('/tile/')) req.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: TILE });
  else if (u.includes('photon.komoot.io')) req.respond({ status: 200, contentType: 'application/json', body: '{"features":[]}' });
  else req.continue();
});
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#loading.hidden');
await page.click('#intro-start');
await sleep(1200);
await page.screenshot({ path: '.verify/shots/agent-1-ball.png' });

await page.evaluate(() => { window.__app.agent.timings.nudgeMs = 900; window.__app.showTheater('shenzhen'); });
await page.waitForSelector('#agent-bubble:not(.hidden)');
await sleep(1300);
await page.screenshot({ path: '.verify/shots/agent-2-bubble.png' });

await page.click('#agent-ball');
await sleep(400);
await page.type('#agent-input', '我想去看深圳的变迁');
await page.keyboard.press('Enter');
await sleep(1500);
await page.screenshot({ path: '.verify/shots/agent-3-chat.png' });

await page.evaluate(() => window.__app.agent.close());
await page.evaluate(() => { window.__app.gotoPeriod('jurassic'); });
await sleep(2500);
await page.screenshot({ path: '.verify/shots/agent-4-jurassic.png' });

await page.setViewport({ width: 390, height: 844 });
await sleep(600);
await page.click('#agent-ball');
await sleep(500);
await page.screenshot({ path: '.verify/shots/agent-5-mobile.png' });

console.log('shots done');
await browser.close();