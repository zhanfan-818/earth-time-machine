// U1 验收第 4 点：线上 Edge Function 三场景 curl 真模型自检。
// 用法：node .verify/probe-live-ai.mjs
import { readFileSync } from 'node:fs';
const ENDPOINT = 'https://earth-time-machine-jr8j745q9pi.qoder.zone/functions/v1/app';
const img = `data:image/png;base64,${readFileSync('E:/quoder/work/earth-timemachine/.verify/tile.png').toString('base64')}`;

const cases = [
  ['compare', { image: img, earlyDate: '2014-02-20', lateDate: '2026-10-29' }],
  ['single', { image: img, scene: { kind: 'single', date: '2026-10-29', label: '深圳·前海扩张' } }],
  ['paleo', { image: img, scene: { kind: 'paleo', label: '侏罗纪 Jurassic · 201.4–145 Ma' } }]
];

for (const [kind, body] of cases) {
  const r = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://earth-time-machine-jr8j745q9pi.qoder.zone' },
    body: JSON.stringify(body)
  });
  const j = await r.json().catch(() => null);
  console.log(`[${kind}] status=${r.status} ok=${j?.ok} text=${(j?.text || j?.error || '').slice(0, 60)}`);
}
