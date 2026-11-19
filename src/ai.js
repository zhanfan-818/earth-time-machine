import { el, show, hide, toast } from './ui.js';

const BASE = 'https://wayback-usw2.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile';
const AI_ENDPOINT = '/functions/v1/app';

function tileXY(lat, lon, z) {
  const x = Math.floor((lon + 180) / 360 * 2 ** z);
  const y = Math.floor((1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z);
  return { x, y };
}
function loadTile(release, z, x, y) {
  return new Promise((resolve, reject) => {
    const img = new Image(); img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img); img.onerror = reject;
    img.src = `${BASE}/${release}/${z}/${y}/${x}`;
  });
}

async function captureComparison(app) {
  const center = app.map.getCenter();
  const z = Math.max(6, Math.min(13, Math.round(app.map.getZoom())));
  const { x, y } = tileXY(center.lat, center.lng, z);
  const early = app.releases[app.state.compare.earlyIdx];
  const late = app.releases[app.state.compare.lateIdx];
  const [imgA, imgB] = await Promise.all([
    loadTile(early.n, z, x, y), loadTile(late.n, z, x, y)
  ]);
  const c = document.createElement('canvas'); c.width = 512; c.height = 280;
  const ctx = c.getContext('2d');
  ctx.drawImage(imgA, 0, 24, 256, 256);
  ctx.drawImage(imgB, 256, 24, 256, 256);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 512, 24);
  ctx.fillStyle = '#ffd166'; ctx.font = 'bold 14px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(early.d, 128, 17); ctx.fillText(late.d, 384, 17);
  return { dataUrl: c.toDataURL('image/jpeg', 0.85), earlyDate: early.d, lateDate: late.d };
}

export function initAI(app) {
  const panel = document.getElementById('ai-panel');
  const body = document.getElementById('ai-body');
  const closeBtn = document.getElementById('ai-close');
  closeBtn.addEventListener('click', () => hide(panel));

  app.aiCommentary = async function () {
    if (app.state.mode !== 'compare') { toast('请先进入对比模式'); return; }
    show(panel);
    body.innerHTML = '';
    body.appendChild(el('div', { class: 'ai-loading', text: '正在调用视觉模型判读两期影像…' }));
    let capture;
    try { capture = await captureComparison(app); }
    catch { body.innerHTML = ''; body.appendChild(el('p', { class: 'ai-error', text: '影像截取失败，请稍后重试。' })); return; }

    try {
      const res = await fetch(AI_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ image: capture.dataUrl, earlyDate: capture.earlyDate, lateDate: capture.lateDate }),
        signal: AbortSignal.timeout(60000)
      });
      const j = await res.json().catch(() => null);
      if (res.ok && j && j.ok === true && typeof j.text === 'string' && j.text) {
        renderResult(j.text, capture);
        return;
      }
      throw new Error(j && j.error ? j.error : 'http ' + res.status);
    } catch (e) {
      body.innerHTML = '';
      body.appendChild(el('p', { class: 'ai-error', text: 'AI 解说服务暂不可用。该功能需在部署站点配置视觉模型密钥（通义千问 VL）后启用。' }));
      body.appendChild(el('p', { class: 'ai-fallback', text: '你可以先阅读剧场的人工审校解说，或用「找变化最大时刻」与测距工具自行判读。' }));
    }
  };

  function renderResult(text, capture) {
    body.innerHTML = '';
    body.appendChild(el('div', { class: 'ai-badge', text: 'AI 生成 · 仅供参考' }));
    body.appendChild(el('div', { class: 'ai-dates', text: `${capture.earlyDate} → ${capture.lateDate}` }));
    body.appendChild(el('p', { class: 'ai-text', text }));
    body.appendChild(el('p', { class: 'ai-disclaimer', text: '本内容由视觉模型自动生成，仅描述影像中可见的变化，可能存在误差，不作为测绘或事实依据。' }));
  }
}