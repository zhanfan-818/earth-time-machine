// Credential-free handler check on Node (type stripping). Stubs Deno.env with NO key.
globalThis.Deno = { env: { get: () => undefined } };
const { handler } = await import('../functions/handler.ts');

const results = [];
async function check(name, req, expect) {
  const res = await handler(req);
  const j = await res.json().catch(() => null);
  const pass = expect(res.status, j);
  results.push([pass ? 'PASS' : 'FAIL', name, res.status, JSON.stringify(j)]);
}
const post = (body) => new Request('http://localhost/functions/v1/app', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const img = 'data:image/jpeg;base64,' + 'A'.repeat(100);

await check('GET health (unconfigured)', new Request('http://localhost/functions/v1/app'), (s, j) => s === 200 && j.ok === true && j.configured === false);
await check('POST no key -> service_not_configured', post({ image: img, earlyDate: '2014-02-20', lateDate: '2026-10-29' }), (s, j) => s === 200 && j.ok === false && j.error === 'service_not_configured');
await check('POST invalid image -> 400', post({ image: 'not-an-image' }), (s, j) => s === 400 && j.error === 'invalid_image');
await check('POST invalid json -> 400', new Request('http://localhost/functions/v1/app', { method: 'POST', body: '{bad' }), (s, j) => s === 400 && j.error === 'invalid_json');
await check('PUT -> 405', new Request('http://localhost/functions/v1/app', { method: 'PUT' }), (s, j) => s === 405 && j.error === 'method_not_allowed');

for (const r of results) console.log(r.join(' | '));
const failed = results.filter(r => r[0] === 'FAIL');
console.log(failed.length ? 'HANDLER FAIL' : 'HANDLER OK');