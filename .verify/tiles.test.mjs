import test from 'node:test';
import assert from 'node:assert/strict';

const originalFetch = globalThis.fetch;
const tilemap = () => Response.json({ location: { left: 0, top: 0, width: 16 }, select: null });

test('已取消的瓦片请求不再发起网络访问', async () => {
  const { fetchTile } = await import('../src/tiles.js?cancelled');
  let calls = 0;
  globalThis.fetch = async url => { calls++; return String(url).includes('/tilemap/') ? tilemap() : new Response('tile'); };
  const controller = new AbortController(); controller.abort();
  try {
    await assert.rejects(fetchTile(10, 6, 1, 1, { signal: controller.signal }), { name: 'AbortError' });
    assert.equal(calls, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test('分流瓦片服务器响应503时回退主服务器', async () => {
  const { fetchTile } = await import('../src/tiles.js?http-error');
  const urls = [];
  globalThis.fetch = async url => {
    urls.push(String(url));
    if (String(url).includes('/tilemap/')) return tilemap();
    if (String(url).includes('wayback-a.')) return new Response('', { status: 503 });
    return new Response('valid tile');
  };
  try {
    const response = await fetchTile(10, 6, 0, 1);
    assert.equal(await response.text(), 'valid tile');
    assert.ok(urls.some(u => u.includes('wayback-usw2.') && u.includes('/tile/')));
  } finally { globalThis.fetch = originalFetch; }
});

test('瓦片查询期间取消后不继续下载影像', async () => {
  const { fetchTile } = await import('../src/tiles.js?during-resolve');
  const controller = new AbortController();
  let downloads = 0;
  globalThis.fetch = async url => {
    if (String(url).includes('/tilemap/')) { controller.abort(); return tilemap(); }
    downloads++; return new Response('tile');
  };
  try {
    await assert.rejects(fetchTile(10, 6, 0, 1, { signal: controller.signal }), { name: 'AbortError' });
    assert.equal(downloads, 0);
  } finally { globalThis.fetch = originalFetch; }
});
