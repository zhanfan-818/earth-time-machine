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

// ---- 单屏 / 深时 scene 分支 ----
const pngData = `data:image/png;base64,${(await (await import('node:fs/promises')).readFile(new URL('./tile.png', import.meta.url))).toString('base64')}`;
const visionReq = body => handler(new Request('https://x/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image: pngData, ...body }) }));
globalThis.fetch = async (url, opts) => {
  upstreamCall = { url, body: JSON.parse(opts.body) };
  return Response.json({ choices: [{ message: { content: '建成区沿河谷扩展。' } }] });
};
const s1 = await (await visionReq({ scene: { kind: 'single', date: '2024-05-18', label: '丽江' } })).json();
const s1prompt = upstreamCall.body.messages[0].content.find(c => c.type === 'text').text;
ok(s1.ok === true && s1prompt.includes('当前地图屏幕的截图') && s1prompt.includes('2024-05-18') && s1prompt.includes('丽江'), 'single scene uses screen prompt with date+label');
const s2 = await (await visionReq({ scene: { kind: 'single', date: '2024-13-99' } })).json();
ok(s2.ok === false && s2.error === 'invalid_date', 'single scene rejects invalid date');
const s3 = await (await visionReq({ scene: { kind: 'paleo', label: '侏罗纪 Jurassic · 201–145 Ma' } })).json();
const s3prompt = upstreamCall.body.messages[0].content.find(c => c.type === 'text').text;
ok(s3.ok === true && s3prompt.includes('深时地球屏幕截图') && s3prompt.includes('复原示意') && s3prompt.includes('侏罗纪'), 'paleo scene uses paleo prompt');
const s4 = await (await visionReq({ scene: { kind: 'paleo' } })).json();
ok(s4.ok === false && s4.error === 'invalid_body', 'paleo scene without label rejected');
const s5 = await (await visionReq({ scene: { kind: 'paleo', label: 'x'.repeat(61) } })).json();
ok(s5.ok === false && s5.error === 'invalid_body', 'overlong paleo label rejected');
const s6 = await (await visionReq({ earlyDate: '2014-02-20', lateDate: '2026-10-29' })).json();
ok(s6.ok === true && upstreamCall.body.messages[0].content.find(c => c.type === 'text').text.includes('两期卫星影像拼接图'), 'compare remains default scene');

// ---- chat geo 动作：目录外真实地点 ----
globalThis.fetch = async () => Response.json({ choices: [{ message: { content: '{"reply":"好，带你去丽江。","action":{"type":"geo","id":"丽江"}}' } }] });
const geo1 = await (await handler(new Request('https://x/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'chat', catalog, messages: [{ role: 'user', content: '带我去丽江' }] }) }))).json();
ok(geo1.ok === true && geo1.action?.type === 'geo' && geo1.action?.id === '丽江', 'out-of-catalog geo action kept');
globalThis.fetch = async () => Response.json({ choices: [{ message: { content: '{"reply":"x","action":{"type":"geo","id":"' + 'y'.repeat(41) + '"}}' } }] });
const geo2 = await (await handler(new Request('https://x/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'chat', catalog, messages: [{ role: 'user', content: 'x' }] }) }))).json();
ok(geo2.ok === true && geo2.action === null, 'overlong geo id dropped');
globalThis.fetch = async (url, opts) => {
  upstreamCall = { url, body: JSON.parse(opts.body) };
  return Response.json({ choices: [{ message: { content: '{"reply":"x","action":{"type":"geo","id":"时代x\\u0007"}}' } }] });
};
const geo3 = await (await handler(new Request('https://x/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'chat', catalog, messages: [{ role: 'user', content: 'x' }] }) }))).json();
ok(geo3.ok === true && geo3.action === null, 'control-char geo id dropped');
ok(upstreamCall.body.messages[0].content.includes('"type":"geo"'), 'chat system prompt teaches geo fallback');

// ---- tts 分支：千问 TTS 预置音色库 ----
const ttsReq = body => handler(new Request('https://x/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'tts', ...body }) }));
globalThis.fetch = async (url, opts) => {
  upstreamCall = { url, body: JSON.parse(opts.body) };
  return Response.json({ output: { audio: { url: 'http://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/x.wav' } }, request_id: 'r1' });
};
const t1 = await (await ttsReq({ text: '水体明显退缩。' })).json();
ok(t1.ok === true && t1.url === 'https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/x.wav', 'tts returns https-upgraded audio url');
ok(upstreamCall.url.includes('multimodal-generation/generation') && upstreamCall.body.model === 'qwen3-tts-flash', 'tts uses qwen3-tts-flash endpoint');
ok(upstreamCall.body.input.voice === 'Cherry' && upstreamCall.body.input.language_type === 'Chinese', 'tts default voice Cherry + Chinese');
const t2 = await (await ttsReq({ text: '你好', voice: 'Ethan' })).json();
ok(t2.ok === true && upstreamCall.body.input.voice === 'Ethan', 'tts preset voice forwarded');
const t3 = await (await ttsReq({ text: '你好', voice: 'evil-voice' })).json();
ok(t3.ok === true && upstreamCall.body.input.voice === 'Cherry', 'unknown voice falls back to preset');
const t4 = await ttsReq({ text: 'x'.repeat(601) });
ok(t4.status === 400, 'overlong tts text rejected');
const t5 = await ttsReq({ text: '  ' });
ok(t5.status === 400, 'empty tts text rejected');
const t6 = await ttsReq({ text: 'bad\x07text' });
ok(t6.status === 400, 'control chars rejected');
globalThis.fetch = async () => new Response('nope', { status: 500 });
const t7 = await (await ttsReq({ text: '你好' })).json();
ok(t7.ok === false && t7.error === 'upstream_error', 'tts upstream failure degrades');
globalThis.fetch = async () => Response.json({ output: {} });
const t8 = await (await ttsReq({ text: '你好' })).json();
ok(t8.ok === false && t8.error === 'empty_response', 'tts missing audio url degrades');
env.DASHSCOPE_API_KEY = '';
const t9 = await (await ttsReq({ text: '你好' })).json();
ok(t9.ok === false && t9.error === 'service_not_configured', 'tts without key degrades');
env.DASHSCOPE_API_KEY = 'test-key';

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);