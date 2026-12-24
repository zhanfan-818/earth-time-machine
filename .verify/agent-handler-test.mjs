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
let ipCounter = 0;
const sameOriginHeaders = () => ({
  Origin: 'https://x',
  'Sec-Fetch-Site': 'same-origin',
  'Content-Type': 'application/json',
  'X-Forwarded-For': `192.0.2.${++ipCounter}`,
});
let pass = 0, fail = 0;
const ok = (c, n) => { c ? (pass++, console.log('PASS', n)) : (fail++, console.log('FAIL', n)); };

// GET 状态
const g = await (await handler(new Request('https://x/functions/v1/app', { method: 'GET' }))).json();
ok(g.ok === true && g.configured === true, 'GET configured');

// chat 分支
const catalog = [{ type: 'period', id: 'jurassic', name: '侏罗纪' }, { type: 'theater', id: 'shenzhen', name: '深圳·前海扩张' }];
const res = await handler(new Request('https://x/functions/v1/app', {
  method: 'POST', headers: sameOriginHeaders(),
  body: JSON.stringify({ mode: 'chat', catalog, messages: [{ role: 'user', content: '我想看侏罗纪' }] }),
}));
const j = await res.json();
ok(j.ok === true && typeof j.reply === 'string' && j.action?.type === 'period' && j.action?.id === 'jurassic', 'chat returns reply+action');
ok(upstreamCall.body.model === 'qwen3-vl-plus', 'chat uses qwen3-vl-plus');
ok(upstreamCall.body.messages[0].role === 'system' && upstreamCall.body.messages[0].content.includes('侏罗纪'), 'system prompt carries catalog');
ok(upstreamCall.body.messages.some(m => m.role === 'user' && m.content === '我想看侏罗纪'), 'user history forwarded');

// 模型输出带代码围栏也能解析
globalThis.fetch = async () => Response.json({ choices: [{ message: { content: '```json\n{"reply":"去深圳","action":{"type":"theater","id":"shenzhen"}}\n```' } }] });
const j2 = await (await handler(new Request('https://x/', { method: 'POST', headers: sameOriginHeaders(), body: JSON.stringify({ mode: 'chat', catalog, messages: [{ role: 'user', content: '深圳' }] }) }))).json();
ok(j2.ok === true && j2.action?.id === 'shenzhen', 'fenced json parsed');

// 非法 action 被丢弃
globalThis.fetch = async () => Response.json({ choices: [{ message: { content: '{"reply":"hi","action":{"type":"theater","id":"nope"}}' } }] });
const j3 = await (await handler(new Request('https://x/', { method: 'POST', headers: sameOriginHeaders(), body: JSON.stringify({ mode: 'chat', catalog, messages: [{ role: 'user', content: 'x' }] }) }))).json();
ok(j3.ok === true && j3.action === null, 'invalid action id dropped');

// 未配置密钥 → 稳定降级
env.DASHSCOPE_API_KEY = '';
const j4 = await (await handler(new Request('https://x/', { method: 'POST', headers: sameOriginHeaders(), body: JSON.stringify({ mode: 'chat', catalog, messages: [] }) }))).json();
ok(j4.ok === false && j4.error === 'service_not_configured', 'chat degrades without key');
env.DASHSCOPE_API_KEY = 'test-key';

// 原影像解说分支保持不变
globalThis.fetch = async (url, opts) => {
  upstreamCall = { url, body: JSON.parse(opts.body) };
  return Response.json({ choices: [{ message: { content: '水体明显退缩。' } }] });
};
const j5 = await (await handler(new Request('https://x/', {
  method: 'POST', headers: sameOriginHeaders(),
  body: JSON.stringify({ mode: 'vision', image: `data:image/png;base64,${(await (await import('node:fs/promises')).readFile(new URL('./tile.png', import.meta.url))).toString('base64')}`, earlyDate: '2014-02-20', lateDate: '2026-10-29' }),
}))).json();
ok(j5.ok === true && j5.text === '水体明显退缩。', 'legacy image commentary unchanged');
ok(upstreamCall.body.messages[0].content[0].type === 'image_url', 'legacy path still sends image');

// 非法 chat  body
const j6 = await (await handler(new Request('https://x/', { method: 'POST', headers: sameOriginHeaders(), body: JSON.stringify({ mode: 'chat', messages: 'x' }) }))).json();
ok(j6.ok === false, 'invalid chat body rejected');

// ---- 单屏 / 深时 scene 分支 ----
const pngData = `data:image/png;base64,${(await (await import('node:fs/promises')).readFile(new URL('./tile.png', import.meta.url))).toString('base64')}`;
const visionReq = body => handler(new Request('https://x/', { method: 'POST', headers: sameOriginHeaders(), body: JSON.stringify({ mode: 'vision', image: pngData, ...body }) }));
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
const geo1 = await (await handler(new Request('https://x/', { method: 'POST', headers: sameOriginHeaders(), body: JSON.stringify({ mode: 'chat', catalog, messages: [{ role: 'user', content: '带我去丽江' }] }) }))).json();
ok(geo1.ok === true && geo1.action?.type === 'geo' && geo1.action?.id === '丽江', 'out-of-catalog geo action kept');
globalThis.fetch = async () => Response.json({ choices: [{ message: { content: '{"reply":"x","action":{"type":"geo","id":"' + 'y'.repeat(41) + '"}}' } }] });
const geo2 = await (await handler(new Request('https://x/', { method: 'POST', headers: sameOriginHeaders(), body: JSON.stringify({ mode: 'chat', catalog, messages: [{ role: 'user', content: 'x' }] }) }))).json();
ok(geo2.ok === true && geo2.action === null, 'overlong geo id dropped');
globalThis.fetch = async (url, opts) => {
  upstreamCall = { url, body: JSON.parse(opts.body) };
  return Response.json({ choices: [{ message: { content: '{"reply":"x","action":{"type":"geo","id":"时代x\\u0007"}}' } }] });
};
const geo3 = await (await handler(new Request('https://x/', { method: 'POST', headers: sameOriginHeaders(), body: JSON.stringify({ mode: 'chat', catalog, messages: [{ role: 'user', content: 'x' }] }) }))).json();
ok(geo3.ok === true && geo3.action === null, 'control-char geo id dropped');
ok(upstreamCall.body.messages[0].content.includes('"type":"geo"'), 'chat system prompt teaches geo fallback');

// ---- tts 分支：千问 TTS 预置音色库 ----
const ttsReq = body => handler(new Request('https://x/', { method: 'POST', headers: sameOriginHeaders(), body: JSON.stringify({ mode: 'tts', ...body }) }));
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

// ---- search 分支：公开证据 + 恒定付费 AI 摘要 ----
const DASHSCOPE_HOST = 'dashscope.aliyuncs.com';
const searchReq = body => handler(new Request('https://x/', { method: 'POST', headers: sameOriginHeaders(), body: JSON.stringify({ mode: 'search', ...body }) }));
let searchModelCalls = 0;
let searchPublicCalls = 0;
const searchFetch = async (url, opts) => {
  const href = String(url);
  if (href.includes(DASHSCOPE_HOST)) {
    searchModelCalls++;
    return Response.json({ choices: [{ message: { content: '深圳由小渔村发展为港口城市，证据见 [1]。' } }] });
  }
  searchPublicCalls++;
  if (href.includes('zh.wikipedia.org')) return Response.json({ query: { pages: { 1: { pageid: 1, title: '深圳历史', extract: '深圳从小渔村发展为港口城市。', fullurl: 'https://zh.wikipedia.org/wiki/深圳历史' } } } });
  if (href.includes('commons.wikimedia.org')) return Response.json({ query: { pages: {} } });
  if (href.includes('api.openalex.org')) return Response.json({ results: [] });
  return Response.json({ articles: [] });
};
globalThis.fetch = searchFetch;
const sh1 = await (await searchReq({ place: '深圳', keyword: '港口' })).json();
ok(sh1.ok === true && sh1.summaryKind === 'ai' && sh1.aiError === null, 'search happy path yields ai summary kind');
ok(searchModelCalls === 1, 'search makes exactly one paid model call');
ok(searchPublicCalls >= 1, 'search fans out to public evidence sources');
ok(sh1.warnings.some(w => w.includes('摘要由 AI 依据下列公开来源生成')), 'search carries the AI provenance warning');
ok(!sh1.warnings.some(w => w.includes('未调用 AI 模型')), 'search drops the legacy 未调用 AI 模型 warning');

searchModelCalls = 0;
searchPublicCalls = 0;
env.DASHSCOPE_API_KEY = '';
const sh2 = await (await searchReq({ place: '深圳' })).json();
env.DASHSCOPE_API_KEY = 'test-key';
ok(sh2.ok === true && sh2.summaryKind === 'extractive' && sh2.aiError === 'not_configured', 'search missing key degrades to not_configured extractive');
ok(searchModelCalls === 0, 'search without key never calls the paid model');
ok(sh2.warnings.some(w => w.includes('未能生成 AI 摘要')), 'not_configured carries the degradation reason');
ok(sh2.items.length >= 1 && sh2.sources.length === sh2.items.length, 'not_configured still returns intact evidence');

// ---- 浏览器直连多源证据回喂（mainland 边缘不可达时的降级链路）----
// 取证阶段由浏览器并行直连 OpenAlex / DOAJ / Crossref，服务端标签必须与这个口径
// 一致；这些字符串原样渲染给用户，所以逐字断言而不是模糊匹配。
const BROWSER_EV_WARNING = '服务端公开来源不可达，已使用浏览器直连采集的公开来源作为 AI 摘要依据。';
const BROWSER_EV_STATUS = '浏览器直连公开来源（OpenAlex / DOAJ / Crossref）';
const AI_SUMMARY_WARNING = '摘要由 AI 依据下列公开来源生成，可能存在不准确之处，请核对原始链接。';
let evModelCalls = 0;
let evPublicCalls = 0;
let evLastModelBody = null;
const evEvidence = [
  { title: '深圳前海城市扩张', url: 'https://arxiv.org/abs/2401.00001', date: '2026-11-02', description: '遥感影像显示填海区建成区快速增长。' },
  { title: 'Delta megacity growth', url: 'https://doi.org/10.1000/sz', source: 'Springer' },
];
const evBlockedFetch = async (url, opts) => {
  const href = String(url);
  if (href.includes(DASHSCOPE_HOST)) {
    evModelCalls++;
    evLastModelBody = JSON.parse(opts.body);
    return Response.json({ choices: [{ message: { content: '基于浏览器直连来源的 AI 摘要，覆盖 [1] 与 [2]。' } }] });
  }
  evPublicCalls++;
  throw new Error('境外来源全部超时');
};
globalThis.fetch = evBlockedFetch;
const sh3 = await (await searchReq({ place: '证据回喂', keyword: '前海', evidence: evEvidence })).json();
ok(sh3.ok === true && !('error' in sh3), 'browser evidence forces ok envelope and drops the fan-out error field');
// 修复的核心：请求自带证据时服务端扇出整段跳过，一个 provider URL 都不发，
// 把预算留给付费摘要，而不是等满 12 秒后以 budget_exceeded 降级。
ok(evModelCalls === 1 && evPublicCalls === 0, 'browser evidence skips the server fan-out outright and pays exactly one model call');
ok(sh3.evidenceOrigin === 'browser' && sh3.summaryKind === 'ai' && sh3.aiError === null, 'browser evidence yields ai summary with browser origin');
ok(sh3.items.length === 2 && sh3.items[0].url === 'https://arxiv.org/abs/2401.00001' && sh3.items[1].source === 'Springer', 'sanitized publisher-domain evidence returned as items');
ok(sh3.sources.every((s, i) => s.ref === i + 1) && sh3.sources[1].url === 'https://doi.org/10.1000/sz', 'sources map the client evidence with sequential refs');
// 浏览器层「替换」而非「追加」providerStatuses：没跑过的来源不能以 error 面目出现。
ok(sh3.providerStatuses.length === 1 && sh3.providerStatuses[0].name === BROWSER_EV_STATUS && sh3.providerStatuses[0].status === 'ok', 'providerStatuses report only the browser multi-source pool');
ok(sh3.warnings.includes(BROWSER_EV_WARNING), 'exact browser-evidence warning on the AI return');
ok(sh3.warnings.length === 2 && sh3.warnings[0] === AI_SUMMARY_WARNING, 'a skipped fan-out leaves no fan-out warnings behind');
const evUser = evLastModelBody.messages.find(m => m.role === 'user').content;
ok(/^\[1\] 深圳前海城市扩张 · 2026-11-02 · 遥感影像显示填海区建成区快速增长。$/m.test(evUser) && /^\[2\] Delta megacity growth · 日期未核验 · /m.test(evUser), 'browser evidence reaches the prompt as [n] 标题 · 日期 · 摘录 lines');

// 模型故障时同样保留浏览器证据与告警（extractive 降级）。
evModelCalls = 0;
evPublicCalls = 0;
globalThis.fetch = async url => {
  if (String(url).includes(DASHSCOPE_HOST)) { evModelCalls++; return new Response('boom', { status: 500 }); }
  evPublicCalls++;
  throw new Error('境外来源全部超时');
};
const sh4 = await (await searchReq({ place: '证据降级', keyword: '前海', evidence: evEvidence })).json();
ok(sh4.summaryKind === 'extractive' && sh4.aiError === 'upstream_error', 'model 500 on browser evidence degrades to extractive');
ok(sh4.ok === true && !('error' in sh4) && sh4.evidenceOrigin === 'browser', 'degraded browser-evidence return stays ok without error field');
ok(sh4.items.length === 2 && sh4.sources.some(s => s.url.includes('arxiv.org')), 'client links survive the extractive degradation');
ok(sh4.warnings.includes(BROWSER_EV_WARNING), 'browser-evidence warning kept on the degraded return');
ok(evPublicCalls === 0, 'the degraded retry still never touches a provider');

// 浏览器证据响应绝不进缓存：重试必须重新付费，且依旧零扇出。
const sh5 = await (await searchReq({ place: '证据降级', keyword: '前海', evidence: evEvidence })).json();
ok(evModelCalls === 2 && evPublicCalls === 0 && sh5.evidenceOrigin === 'browser', 'browser-evidence responses are never cached (retry pays again, no fan-out)');

// ---- 站内精选资料：公开来源全线不可达时的最后一层 ----
// place 命中 functions/internal-evidence-data.js 的真实别名（id `tengger`）才会启用。
const INTERNAL_PLACE = '腾格里沙漠光伏';
let tierModelCalls = 0;
let tierPublicCalls = 0;
let tierLastBody = null;
const tierBlockedFetch = async (url, opts) => {
  const href = String(url);
  if (href.includes(DASHSCOPE_HOST)) {
    tierModelCalls++;
    tierLastBody = JSON.parse(opts.body);
    return Response.json({ choices: [{ message: { content: '腾格里沙漠光伏阵列降低地表风速与蒸发，配合草方格实现固沙。' } }] });
  }
  tierPublicCalls++;
  throw new Error('境外来源全部超时');
};
globalThis.fetch = tierBlockedFetch;
const sh10 = await (await searchReq({ place: INTERNAL_PLACE })).json();
// 没有公开证据不再是跳过付费模型的理由：站内条目同样是有据可查的证据。
ok(sh10.ok === true && !('error' in sh10), 'curated evidence forces the ok envelope even though every provider failed');
ok(tierModelCalls === 1 && tierPublicCalls === 5, 'a request without client evidence still fans out, then falls to the curated tier');
ok(sh10.evidenceOrigin === 'internal' && sh10.summaryKind === 'ai' && sh10.aiError === null, 'curated tier yields an ai summary tagged internal');
ok(sh10.providerStatuses.length === 1 && sh10.providerStatuses[0].name === '站内精选资料' && sh10.providerStatuses[0].status === 'ok', 'providerStatuses name the curated tier instead of the dead fan-out');
ok(sh10.warnings.length === 1 && sh10.warnings[0] === '公开来源全部不可达，本次摘要只依据站内精选资料（本站编辑内容，不是公开检索结果，条目没有外部链接）。', 'the internal tier carries only its own provenance warning');
ok(sh10.items.length === 1 && sh10.items[0].url === '' && sh10.items[0].source === '站内精选资料', 'curated items carry no external link');
const tierSystem = tierLastBody.messages.find(m => m.role === 'system').content;
ok(tierSystem.includes('站内精选资料条目（本站自行编写的教学内容，不是公开检索结果）') && !tierSystem.includes('公开来源条目'), 'the internal-tier prompt never frames curated copy as public sources');
ok(tierSystem.includes('条目里没有的该地外部事实，就直说站内资料只覆盖上述主题，不要补充。'), 'the internal-tier prompt forbids topping up with outside facts');

// 站内兜底不能变成「总要返回点什么」：目录里没有的地点依旧诚实失败、零付费调用。
tierModelCalls = 0;
tierPublicCalls = 0;
const sh11 = await (await searchReq({ place: '无名小岛' })).json();
ok(tierModelCalls === 0 && sh11.evidenceOrigin === 'none' && sh11.summaryKind === 'extractive', 'an unmatched place gets no curated tier and no paid call');
ok(sh11.ok === false && sh11.error === 'public_sources_unavailable', 'the honest failure survives when no tier has evidence');
ok(sh11.summary === '未检索到“无名小岛”在所选时间范围内的可用公开来源，无法生成摘要。', 'the empty failure states plainly that no evidence was found');
ok(sh11.warnings[0] === '摘要为公开来源的原文摘录，供核对。' && !sh11.warnings.some(w => w.includes('站内精选资料')), 'no curated wording leaks into an unmatched place');
ok(sh11.providerStatuses.length === 4 && sh11.providerStatuses.every(p => p.status === 'error'), 'with no tier taking over the fan-out statuses are kept');

// 站内层的答案同样不进缓存：计数器在 sh11 前归零，所以这一次重试应当再付一次费、
// 再跑一次完全失败的扇出。
const publicBeforeCuratedRetry = tierPublicCalls;
const modelBeforeCuratedRetry = tierModelCalls;
const sh12 = await (await searchReq({ place: INTERNAL_PLACE })).json();
ok(
  tierModelCalls === modelBeforeCuratedRetry + 1
    && tierPublicCalls === publicBeforeCuratedRetry + 5
    && sh12.evidenceOrigin === 'internal',
  'curated-tier responses are never cached',
);

// 携带证据也不能绕过输入校验：400 依旧且零上游调用。
let bypassCalls = 0;
globalThis.fetch = async () => { bypassCalls++; throw new Error('should not reach'); };
const sh6 = await searchReq({ place: '', evidence: evEvidence });
const sh6body = await sh6.json();
const sh7 = await searchReq({ place: '深圳', start: '2026-02-30', evidence: evEvidence });
const sh7body = await sh7.json();
ok(sh6.status === 400 && sh6body.error === 'invalid_place', 'evidence cannot bypass invalid_place');
ok(sh7.status === 400 && sh7body.error === 'invalid_date', 'evidence cannot bypass invalid_date');
ok(bypassCalls === 0, 'invalid evidence-carrying requests never reach upstream');

// 搜索体积上限提高到 24 KiB（证据载荷需要）。
const bytesOf = value => new TextEncoder().encode(value).length;
const envelope = JSON.stringify({ mode: 'search', place: '大搜索体', padding: '' });
const slack = 24 * 1024 - bytesOf(envelope);
const under = JSON.stringify({ mode: 'search', place: '大搜索体', padding: 'x'.repeat(slack - 1) });
const over = JSON.stringify({ mode: 'search', place: '超限搜索', padding: 'x'.repeat(slack + 9) });
ok(bytesOf(under) === 24 * 1024 - 1 && bytesOf(over) > 24 * 1024, 'probe bodies straddle the raised 24 KiB cap');
globalThis.fetch = async () => { throw new Error('blocked'); };
const sh8 = await handler(new Request('https://x/', { method: 'POST', headers: sameOriginHeaders(), body: under }));
ok(sh8.status === 200, 'search body just under 24 KiB is accepted');
const sh9 = await handler(new Request('https://x/', { method: 'POST', headers: sameOriginHeaders(), body: over }));
ok(sh9.status === 413 && (await sh9.json()).error === 'payload_too_large', 'search body above 24 KiB is rejected with 413');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);