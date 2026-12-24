import { el, show, hide, morphFrom } from './ui.js';
import { fetchTile } from './tiles.js';

const AI_ENDPOINT = '/functions/v1/app';
const SCOPE_NOTE = '仅发送地图中心同一块瓦片的两期拼接图，不是整个视野；日期是版本发布日期，不等于影像采集日期。';
const SINGLE_NOTE = '仅发送当前地图屏幕的一张截图（球面视角），不是整幅影像档案；日期是版本发布日期，不等于影像采集日期。';
const PALEO_NOTE = '仅发送当前深时屏幕的一张截图；深时画面为理论模型科学复原示意（PALEOMAP 等），非实测影像。';
const NOTES = { compare: SCOPE_NOTE, single: SINGLE_NOTE, paleo: PALEO_NOTE };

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
    releaseIdx: app.state.releaseIdx, deepPeriod: app.state.deepPeriod || null,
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

// WebGL 默认不保留绘图缓冲：只能在 render 回调内读 canvas；降采样控制像素与请求体积上限
function captureScreen(app, signal) {
  return new Promise((resolve, reject) => {
    const canvas = app.map.getCanvas();
    const cleanup = () => { app.map.off('render', grab); signal.removeEventListener('abort', onAbort); };
    const grab = () => {
      cleanup();
      if (signal.aborted) return reject(signal.reason);
      const scale = Math.min(1, 1280 / canvas.width);
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(canvas.width * scale));
      out.height = Math.max(1, Math.round(canvas.height * scale));
      out.getContext('2d').drawImage(canvas, 0, 0, out.width, out.height);
      resolve(out.toDataURL('image/jpeg', 0.85));
    };
    const onAbort = () => { cleanup(); reject(signal.reason); };
    app.map.on('render', grab);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) return onAbort();
    app.map.triggerRepaint();
  });
}

const maText = p => `${p.start}–${p.end === 0 ? '今' : p.end} Ma`;

// 对比解说绑定中心瓦片，相机一移动就过时；单屏/深时是对某一时刻截图的解说，键只看日期与场景，避免深时相机漂移把面板悄悄取消
function freshnessKey(capture, kind, paleoId) {
  if (kind === 'paleo') return JSON.stringify({ kind, mode: capture.mode, paleo: paleoId });
  if (kind === 'single') return JSON.stringify({ kind, mode: capture.mode, releaseIdx: capture.releaseIdx, name: capture.name, context: capture.context });
  return JSON.stringify({ kind, capture });
}

export function initAI(app) {
  const panel = document.getElementById('ai-panel');
  const body = document.getElementById('ai-body');
  let sequence = 0, active = null, displayed = null;
  let activeKind = 'compare', activePaleo = null;
  const currentKey = () => freshnessKey(snapshot(app), activeKind, activePaleo?.id || null);

  app.cancelAI = () => {
    sequence++;
    active?.controller.abort();
    active = null; displayed = null;
    app.stopVoice?.('ai');
    hide(panel);
  };
  document.getElementById('ai-close').addEventListener('click', app.cancelAI);
  for (const id of ['early-select', 'late-select']) document.getElementById(id)?.addEventListener('change', app.cancelAI);
  app.map.on('movestart', e => { if (e.originalEvent) app.cancelAI(); });
  app.map.on('moveend', () => {
    if (displayed && displayed !== currentKey()) app.cancelAI();
  });

  app.aiCommentary = function (opts = {}) {
    const paleo = opts.paleo || null;
    const kind = paleo ? 'paleo' : app.state.mode === 'compare' ? 'compare' : 'single';
    const capture = snapshot(app);
    const key = freshnessKey(capture, kind, paleo?.id || null);
    if (active?.key === key) return active.promise;
    app.cancelAI();
    activeKind = kind; activePaleo = paleo;
    const task = { id: sequence, key, controller: new AbortController(), promise: null };
    active = task; displayed = key;
    const heading = kind === 'paleo' ? '深时 AI 解说' : kind === 'single' ? 'AI 即时解说 · 当前屏幕' : 'AI 即时解说';
    panel.querySelector('.ai-head span').textContent = heading;
    panel.setAttribute('aria-label', heading);
    const trigger = document.activeElement?.closest?.('.card-actions .btn') || document.querySelector('.card-actions .btn');
    const from = trigger?.getBoundingClientRect() || null;
    show(panel);
    morphFrom(panel, from, { radius: '999px', duration: 420, base: 'translate(-50%, -50%)' });
    body.replaceChildren(
      el('div', { class: 'ai-loading', text: kind === 'compare' ? '正在截取影像并请求视觉模型…' : '正在截取当前屏幕并请求视觉模型…' }),
      el('p', { class: 'ai-disclaimer', text: NOTES[kind] })
    );
    const timer = setTimeout(() => task.controller.abort(new DOMException('请求超时', 'TimeoutError')), 60000);
    const current = () => {
      if (sequence !== task.id) return false;
      if (currentKey() !== key) { app.cancelAI(); return false; }
      return true;
    };
    const date = app.releases[capture.releaseIdx]?.d || capture.lateDate;
    const paleoLabel = paleo ? `${paleo.name} ${paleo.en} · ${maText(paleo)}` : '';
    task.promise = (async () => {
      try {
        const image = await abortable(
          kind === 'compare' ? captureComparison(capture, task.controller.signal) : captureScreen(app, task.controller.signal),
          task.controller.signal
        );
        if (!current()) return;
        task.controller.signal.throwIfAborted();
        const payload = kind === 'compare'
          ? { mode: 'vision', image, earlyDate: capture.earlyDate, lateDate: capture.lateDate }
          : kind === 'single'
            ? { mode: 'vision', image, scene: { kind: 'single', date, label: capture.name || null } }
            : { mode: 'vision', image, scene: { kind: 'paleo', label: paleoLabel } };
        const res = await abortable(fetch(AI_ENDPOINT, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
          body: JSON.stringify(payload), signal: task.controller.signal,
        }), task.controller.signal);
        const data = await abortable(res.json(), task.controller.signal);
        if (!current()) return;
        task.controller.signal.throwIfAborted();
        if (!res.ok || data?.ok !== true || typeof data.text !== 'string' || !data.text.trim()) throw new Error(data?.error || 'upstream_error');
        body.replaceChildren(
          el('div', { class: 'ai-badge', text: 'AI 生成 · 仅供参考' }),
          el('div', { class: 'ai-dates', text: kind === 'compare' ? `版本发布日期 ${capture.earlyDate} → ${capture.lateDate}` : kind === 'single' ? `版本发布日期 ${date} · 当前屏幕截图` : `${paleoLabel} · 理论复原示意` }),
          el('p', { class: 'ai-text', text: data.text }),
          el('p', { class: 'ai-disclaimer', text: NOTES[kind] + '模型可能出错，不作为测绘或事实依据。' }),
        );
        app.speak?.(data.text, 'ai');
      } catch (error) {
        if (!current()) return;
        task.controller.abort();
        const reason = error?.message === 'service_not_configured'
          ? 'AI 服务尚未配置。站点管理员配置视觉模型密钥后可重试。'
          : '影像或 AI 服务暂不可用，可能离线、请求超时或服务失败。请检查连接后重试。';
        body.replaceChildren(el('p', { class: 'ai-error', text: reason }), el('p', { class: 'ai-disclaimer', text: NOTES[kind] }));
        addRetry();
        body.appendChild(el('button', { type: 'button', class: 'btn', text: '阅读本地参考', onclick: () => {
          body.replaceChildren(el('div', { class: 'ai-badge', text: '本地参考 · 非实时 AI 判读' }));
          addRetry();
          if (kind === 'paleo' && paleo) {
            body.appendChild(el('div', { class: 'ai-dates', text: `${paleoLabel} · 预先撰写` }));
            for (const para of paleo.narration) body.appendChild(el('p', { class: 'ai-text', text: para }));
            body.appendChild(el('p', { class: 'ai-disclaimer', text: '本讲解由 AI 依据公开古生物学与古地理学资料预先撰写，年代为国际地层委员会通用约值，供教学参考，不作为测绘或事实依据。' }));
          } else {
            body.appendChild(el('p', { class: 'ai-text', text: capture.narration ? `${capture.name}：${capture.narration}` : kind === 'single' ? '拖动地球改变视角、用时间轴切换版本后再请求解说；也可从变化剧场打开内置参考内容。' : '拖动对比滑杆，先观察水体、植被与建成区边界；放大核对云、阴影、季节和拼接差异。也可从变化剧场打开内置参考内容。' }));
            body.appendChild(el('p', { class: 'ai-disclaimer', text: '本地内容仅作学习参考，仍需核对来源；版本发布日期不等于采集日期。' }));
          }
        } }));
      } finally {
        clearTimeout(timer);
        if (active === task) active = null;
      }
    })();
    return task.promise;
  };

  function addRetry() {
    body.appendChild(el('button', { type: 'button', class: 'btn btn-primary', text: '重试 AI 解说', onclick: () => app.aiCommentary(activePaleo ? { paleo: activePaleo } : {}) }));
  }
}
