// handler.ts chat 分支单元测试（Node 24 类型剥离 + Deno/fetch shim，不需要真密钥）。
// 用法：node .verify/agent-handler-test.mjs
const env = { DASHSCOPE_API_KEY: 'test-key' };
globalThis.Deno = { env: { get: k => env[k] } };

let upstreamCall = null;
globalThis.fetch = async (url, opts) => {
  upstreamCall = { url, body: JSON.parse(opts.body) };
  return Response.json({ choices: [{ message: { content: '{"reply":"好的，带你去侏罗纪。","action":{"type":"period","id":"jurassic"}}' } }] });
};

const { handler } = await import('../functions/handler.ts');
let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log('PASS', n)) : (fail++, console.log('FAIL', n)); };

// GET 状态
const g = await (await handler(new Request('https://x/functions/v1/app', { method: 'GET' }))).json();
ok(g.ok === true && g.configured === true, 'GET configured');

// chat 分支
const catalog = [{ type: 'period', id: 'jurassic', name: '侏罗纪' }, { type: 'theater', id: 'shenzhen', name: '深圳·前海扩张' }];
const res = await handler(new Request('https://x/functions/v1/app', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ mode: 'chat', catalog, messages: [{ role: 'user', content: '我想看侏罗纪' }] }),
}));
const j = await res.json();
ok(j.ok === true && typeof j.reply === 'string' && j.action?.type === 'period' && j.action?.id === 'jurassic', 'chat returns reply+action');
ok(upstreamCall.body.model === 'qwen3-vl-plus', 'chat uses qwen3-vl-plus');
ok(upstreamCall.body.messages[0].role === 'system' && upstreamCall.body.messages[0].content.includes('侏罗纪'), 'system prompt carries catalog');
ok(upstreamCall.body.messages.some(m => m.role === 'user' && m.content === '我想看侏罗纪'), 'user history forwarded');

// 模型输出带代码围栏也能解析
globalThis.fetch = async () => Response.json({ choices: [{ message: { content: '```json\n{"reply":"去深圳","action":{"type":"theater","id":"shenzhen"}}\n```' } }] });
const j2 = await (await handler(new Request('https://x/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'chat', catalog, messages: [{ role: 'user', content: '深圳' }] }) }))).json();
ok(j2.ok === true && j2.action?.id === 'shenzhen', 'fenced json parsed');

// 非法 action 被丢弃
globalThis.fetch = async () => Response.json({ choices: [{ message: { content: '{"reply":"hi","action":{"type":"theater","id":"nope"}}' } }] });
const j3 = await (await handler(new Request('https://x/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'chat', catalog, messages: [{ role: 'user', content: 'x' }] }) }))).json();
ok(j3.ok === true && j3.action === null, 'invalid action id dropped');

// 未配置密钥 → 稳定降级
env.DASHSCOPE_API_KEY = '';
const j4 = await (await handler(new Request('https://x/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'chat', catalog, messages: [] }) }))).json();
ok(j4.ok === false && j4.error === 'service_not_configured', 'chat degrades without key');
env.DASHSCOPE_API_KEY = 'test-key';

// 原影像解说分支保持不变
globalThis.fetch = async (url, opts) => {
  upstreamCall = { url, body: JSON.parse(opts.body) };
  return Response.json({ choices: [{ message: { content: '水体明显退缩。' } }] });
};
const j5 = await (await handler(new Request('https://x/', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ image: `data:image/png;base64,${(await (await import('node:fs/promises')).readFile(new URL('./tile.png', import.meta.url))).toString('base64')}`, earlyDate: '2014-02-20', lateDate: '2026-10-29' }),
}))).json();
ok(j5.ok === true && j5.text === '水体明显退缩。', 'legacy image commentary unchanged');
ok(upstreamCall.body.messages[0].content[0].type === 'image_url', 'legacy path still sends image');

// 非法 chat  body
const j6 = await (await handler(new Request('https://x/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'chat', messages: 'x' }) }))).json();
ok(j6.ok === false, 'invalid chat body rejected');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);