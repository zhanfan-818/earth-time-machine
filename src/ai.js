import { el, show, hide, toast, morphFrom } from './ui.js';
import { fetchTile } from './tiles.js';

const AI_ENDPOINT = '/functions/v1/app';
const SCOPE_NOTE = '仅发送地图中心同一块瓦片的两期拼接图，不是整个视野；日期是版本发布日期，不等于影像采集日期。';

function snapshot(app) {
  const center = app.map.getCenter(), zoom = app.map.getZoom();
  const z = Math.max(6, Math.min(13, Math.round(zoom))), size = 2 ** z;
  const lat = Math.max(-85.05112878, Math.min(85.05112878, center.lat));
  const lon = ((center.lng + 180) % 360 + 360) % 360 - 180;
  const x = Math.min(size - 1, Math.floor((lon + 180) / 360 * size));
  const y = Math.max(0, Math.min(size - 1, Math.floor((1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * size)));
  const early = app.releases[app.state.compare.earlyIdx], late = app.releases[app.state.compare.lateIdx];
  const theater = app.theaters.find(t => t.id === app.state.activeTheater);
  return {
    mode: app.state.mode, lat: center.lat, lon: center.lng, zoom, x, y, z,
    earlyRelease: early.n, lateRelease: late.n, earlyDate: early.d, lateDate: late.d,
    context: [app.state.activeTheater || null, app.state.activeRoute || null],
    narration: theater?.narration || '', name: theater?.name || '',
  };
}

// Decoding cannot itself be aborted. Stop waiting immediately, but let its finally close late bitmaps.
function abortable(promise, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

async function captureComparison(capture, signal) {
  const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 280;
  const ctx = canvas.getContext('2d');
  const draw = async (release, left) => {
    const res = await fetchTile(release, capture.z, capture.y, capture.x, { signal });
    signal.throwIfAborted();
    const blob = await res.blob();
    signal.throwIfAborted();
    const bitmap = await createImageBitmap(blob);
    try { signal.throwIfAborted(); ctx.drawImage(bitmap, left, 24, 256, 256); }
    finally { bitmap.close(); }
  };
  await Promise.all([draw(capture.earlyRelease, 0), draw(capture.lateRelease, 256)]);
  signal.throwIfAborted();
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 512, 24);
  ctx.fillStyle = '#ffd166'; ctx.font = 'bold 14px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(capture.earlyDate, 128, 17); ctx.fillText(capture.lateDate, 384, 17);
  return canvas.toDataURL('image/jpeg', 0.85);
}

export function initAI(app) {
  const panel = document.getElementById('ai-panel');
  const body = document.getElementById('ai-body');
  let sequence = 0, active = null, displayed = null;

  app.cancelAI = () => {
    sequence++;
    active?.controller.abort();
    active = null; displayed = null;
    hide(panel);
  };
  document.getElementById('ai-close').addEventListener('click', app.cancelAI);
  for (const id of ['early-select', 'late-select']) document.getElementById(id)?.addEventListener('change', app.cancelAI);
  app.map.on('movestart', e => { if (e.originalEvent) app.cancelAI(); });
  app.map.on('moveend', () => {
    if (displayed && displayed !== JSON.stringify(snapshot(app))) app.cancelAI();
  });

  app.aiCommentary = function () {
    if (app.state.mode !== 'compare') { toast('请先进入对比模式'); return Promise.resolve(); }
    const capture = snapshot(app), key = JSON.stringify(capture);
    if (active?.key === key) return active.promise;
    app.cancelAI();
    const task = { id: sequence, key, controller: new AbortController(), promise: null };
    active = task; displayed = key;
    panel.querySelector('.ai-head span').textContent = 'AI 即时解说';
    panel.setAttribute('aria-label', 'AI 即时解说');
    const trigger = document.activeElement?.closest?.('.card-actions .btn') || document.querySelector('.card-actions .btn');
    const from = trigger?.getBoundingClientRect() || null;
    show(panel);
    morphFrom(panel, from, { radius: '999px', duration: 420, base: 'translate(-50%, -50%)' });
    body.replaceChildren(el('div', { class: 'ai-loading', text: '正在截取影像并请求视觉模型…' }), el('p', { class: 'ai-disclaimer', text: SCOPE_NOTE }));
    const timer = setTimeout(() => task.controller.abort(new DOMException('请求超时', 'TimeoutError')), 60000);
    const current = () => {
      if (sequence !== task.id) return false;
      if (JSON.stringify(snapshot(app)) !== key) { app.cancelAI(); return false; }
      return true;
    };
    task.promise = (async () => {
      try {
        const image = await abortable(captureComparison(capture, task.controller.signal), task.controller.signal);
        if (!current()) return;
        task.controller.signal.throwIfAborted();
        const res = await abortable(fetch(AI_ENDPOINT, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
          body: JSON.stringify({ image, earlyDate: capture.earlyDate, lateDate: capture.lateDate }), signal: task.controller.signal,
        }), task.controller.signal);
        const data = await abortable(res.json(), task.controller.signal);
        if (!current()) return;
        task.controller.signal.throwIfAborted();
        if (!res.ok || data?.ok !== true || typeof data.text !== 'string' || !data.text.trim()) throw new Error(data?.error || 'upstream_error');
        body.replaceChildren(
          el('div', { class: 'ai-badge', text: 'AI 生成 · 仅供参考' }),
          el('div', { class: 'ai-dates', text: `版本发布日期 ${capture.earlyDate} → ${capture.lateDate}` }),
          el('p', { class: 'ai-text', text: data.text }),
          el('p', { class: 'ai-disclaimer', text: SCOPE_NOTE + '模型可能出错，不作为测绘或事实依据。' }),
        );
      } catch (error) {
        if (!current()) return;
        task.controller.abort();
        const reason = error?.message === 'service_not_configured'
          ? 'AI 服务尚未配置。站点管理员配置视觉模型密钥后可重试。'
          : '影像或 AI 服务暂不可用，可能离线、请求超时或服务失败。请检查连接后重试。';
        body.replaceChildren(el('p', { class: 'ai-error', text: reason }), el('p', { class: 'ai-disclaimer', text: SCOPE_NOTE }));
        addRetry();
        body.appendChild(el('button', { type: 'button', class: 'btn', text: '阅读本地参考', onclick: () => {
          body.replaceChildren(el('div', { class: 'ai-badge', text: '本地参考 · 非实时 AI 判读' }));
          addRetry();
          body.appendChild(el('p', { class: 'ai-text', text: capture.narration ? `${capture.name}：${capture.narration}` : '拖动对比滑杆，先观察水体、植被与建成区边界；放大核对云、阴影、季节和拼接差异。也可从变化剧场打开内置参考内容。' }));
          body.appendChild(el('p', { class: 'ai-disclaimer', text: '本地内容仅作学习参考，仍需核对来源；版本发布日期不等于采集日期。' }));
        } }));
      } finally {
        clearTimeout(timer);
        if (active === task) active = null;
      }
    })();
    return task.promise;
  };

  function addRetry() {
    body.appendChild(el('button', { type: 'button', class: 'btn btn-primary', text: '重试 AI 解说', onclick: () => app.aiCommentary() }));
  }
}
