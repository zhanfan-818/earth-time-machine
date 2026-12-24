import puppeteer from 'puppeteer-core';
import zlib from 'node:zlib';

export const EDGE = process.env.AGENT_BROWSER || 'C:/Users/RAHUYU/.cache/puppeteer/chrome-headless-shell/win64-154.0.8037.57/chrome-headless-shell-win64/chrome-headless-shell.exe';
export const URL = process.argv[2] || 'http://localhost:4173/';
export const sleep = ms => new Promise(r => setTimeout(r, ms));

function mockPng() {
  const w = 256, h = 256;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 3);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      raw[row + 1 + x * 3] = 40 + (x % 60);
      raw[row + 2 + x * 3] = 60 + (y % 60);
      raw[row + 3 + x * 3] = 90;
    }
  }
  const crcTable = [...Array(256)].map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = b => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const cr = Buffer.alloc(4); cr.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, cr]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}
const TILE = mockPng();

export async function launch() {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'shell', protocolTimeout: 60000,
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--enable-webgl', '--window-size=1440,900'],
    defaultViewport: { width: 1440, height: 900 },
  });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push('PE: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push('CE: ' + m.text().slice(0, 140)); });
  await page.setRequestInterception(true);
  page.on('request', req => {
    const u = req.url();
    if (u.includes('wayback') && u.includes('/tile/')) req.respond({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: TILE });
    else if (u.includes('photon.komoot.io')) req.respond({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"features":[]}' });
    else req.continue();
  });
  return { browser, page, errs };
}

export async function gotoApp(page) {
  await page.evaluateOnNewDocument(() => localStorage.setItem('etm-guide-seen-v1', '1'));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('#loading.hidden', { timeout: 20000 });
  await page.click('#intro-start');
  await sleep(600);
  await page.evaluate(() => window.__app.agent.closeBubbles());
}

export function reporter() {
  const results = [];
  const check = (name, cond, info = '') => { results.push(!!cond); console.log(`[${name}]`, cond ? 'PASS' : 'FAIL', info); };
  const finish = async (browser, errs) => {
    const pageErrors = errs.filter(e => e.startsWith('PE:'));
    const other = errs.filter(e => !e.startsWith('PE:') && !/ERR_|AJAXError|Failed to (load|fetch)/.test(e));
    const passed = results.every(Boolean);
    console.log('RESULT:', passed ? 'PASS' : 'FAIL', `(${results.filter(Boolean).length}/${results.length})`);
    console.log('APP pageerrors:', pageErrors.length ? pageErrors : 'none', '| other console errors:', other.length ? other : 'none');
    await browser.close();
    process.exit(passed && pageErrors.length === 0 ? 0 : 1);
  };
  return { check, finish };
}