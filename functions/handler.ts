// AI 即时解说：通义千问 VL（DashScope OpenAI 兼容接口）。
// 仅描述两期影像中可见的变化；密钥缺失时返回稳定的 service_not_configured。

const DASHSCOPE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
const MAX_BODY = 3_000_000;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function buildPrompt(earlyDate: string, lateDate: string): string {
  return [
    `这是一张拼接的卫星影像对比图：左半为 ${earlyDate}，右半为 ${lateDate}，顶部有对应日期标注。`,
    '你是地理教学助手。请仅根据图中真实可见的内容，用简体中文写一段 120 字以内的解说，描述两期之间地表可见的变化（如水体、植被、建成区、道路、农田等）。',
    '要求：只描述看得见的变化；不要编造面积、年份、统计数字或图中没有的地物；不要推测成因除非图中有明显证据；语气客观、适合课堂。直接输出解说文本，不要标题或列表。',
  ].join('\n');
}

export async function handler(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { 'Allow': 'GET, POST, OPTIONS' } });
  }
  if (request.method === 'GET') {
    return json({ ok: true, service: 'ai-commentary', configured: Boolean(Deno.env.get('DASHSCOPE_API_KEY')) });
  }
  if (request.method !== 'POST') {
    return json({ ok: false, error: 'method_not_allowed' }, 405);
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY) return json({ ok: false, error: 'payload_too_large' }, 413);
    body = JSON.parse(raw);
  } catch {
    return json({ ok: false, error: 'invalid_json' }, 400);
  }
  if (!body || typeof body !== 'object') return json({ ok: false, error: 'invalid_body' }, 400);
  const { image, earlyDate, lateDate } = body as Record<string, unknown>;
  if (typeof image !== 'string' || !image.startsWith('data:image/')) {
    return json({ ok: false, error: 'invalid_image' }, 400);
  }
  const eDate = typeof earlyDate === 'string' ? earlyDate.slice(0, 10) : '早期';
  const lDate = typeof lateDate === 'string' ? lateDate.slice(0, 10) : '晚期';

  const key = Deno.env.get('DASHSCOPE_API_KEY');
  if (!key) return json({ ok: false, error: 'service_not_configured' });

  try {
    const res = await fetch(DASHSCOPE_URL, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'qwen3-vl-plus',
        messages: [{
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: image } },
            { type: 'text', text: buildPrompt(eDate, lDate) },
          ],
        }],
      }),
      signal: AbortSignal.timeout(45000),
    });
    if (!res.ok) {
      const eb = await res.json().catch(() => null);
      console.log('[ai] upstream', res.status, eb?.code || eb?.error?.code || '');
      return json({ ok: false, error: 'upstream_error' });
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) return json({ ok: false, error: 'empty_response' });
    return json({ ok: true, text: text.trim() });
  } catch {
    console.log('[ai] upstream network_or_timeout');
    return json({ ok: false, error: 'upstream_error' });
  }
}