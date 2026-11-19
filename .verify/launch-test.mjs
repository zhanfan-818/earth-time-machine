import puppeteer from 'puppeteer-core';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const variants = [
  ['new + no-sandbox only', 'new', ['--no-sandbox']],
  ['true + no-sandbox only', true, ['--no-sandbox']],
  ['new + no-sandbox + disable-gpu', 'new', ['--no-sandbox', '--disable-gpu']],
  ['new + empty args', 'new', []],
];
for (const [label, headless, args] of variants) {
  try {
    const b = await puppeteer.launch({ executablePath: EDGE, headless, args });
    console.log('OK  ', label, await b.version());
    await b.close();
  } catch (e) {
    console.log('FAIL', label, e.message.split('\n')[0]);
  }
}