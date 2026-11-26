import { el, show, hide } from './ui.js';

// 手机竖屏时控件相互拥挤且易触发缩放 bug：遮罩阻断访问，横屏后放行；
// Android 可经全屏+Orientation lock 自动横屏，iOS 不支持 lock 时引导手动旋转。
export function initRotate() {
  const appRoot = document.getElementById('app');
  const note = el('p', { class: 'rotate-note', id: 'rotate-note', role: 'status', 'aria-live': 'polite', text: ' ' });
  const lockBtn = el('button', {
    class: 'btn btn-primary rotate-lock', id: 'rotate-lock', type: 'button',
    html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v4h-4"/></svg><span>尝试自动横屏</span>'
  });
  const gate = el('div', { id: 'rotate-gate', class: 'hidden', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'rotate-title' }, [
    el('div', { class: 'rotate-inner' }, [
      el('div', {
        class: 'rotate-glyph', 'aria-hidden': 'true',
        html: '<svg viewBox="0 0 120 120" fill="none"><circle class="rotate-orbit" cx="60" cy="60" r="52" stroke="rgba(232,163,61,.55)" stroke-width="1.5" stroke-dasharray="4 7"/><path class="rotate-arrow" d="M104 38l8 6-9 4" stroke="#e8a33d" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><g class="rotate-device"><rect x="42" y="28" width="36" height="64" rx="7" stroke="#ece7dc" stroke-width="2.5"/><rect x="48" y="36" width="24" height="44" rx="2" fill="rgba(116,197,216,.28)" stroke="rgba(116,197,216,.8)" stroke-width="1"/><circle cx="60" cy="86" r="2.4" fill="#ece7dc"/></g></svg>'
      }),
      el('p', { class: 'rotate-kicker', text: 'EARTH TIME MACHINE · 横屏体验' }),
      el('h2', { id: 'rotate-title', text: '请把手机横过来' }),
      el('p', { class: 'rotate-copy', text: '横屏才能完整展开地球、时间轴与今昔对比滑杆；竖屏下控件会相互拥挤、误触缩放。旋转设备后本页自动继续。' }),
      lockBtn,
      note,
      el('p', { class: 'rotate-brand', html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.6 3 14.4 0 18M12 3c-3 3.6-3 14.4 0 18"/></svg><span>地球时光机</span>' })
    ])
  ]);
  document.body.appendChild(gate);

  const isPhone = () => matchMedia('(pointer: coarse)').matches && Math.min(innerWidth, innerHeight) < 600;
  // 手机横屏的物理视口宽度从 667 到 960+ 不等，同一套控件在不同机器上比例差很多。
  // 横屏时把布局视口统一收到 STAGE_W：浏览器按设备宽度等比缩放，宽屏机多出的部分由黑底补齐（letterbox），
  // 于是 innerWidth 恒定，CSS 的 vw/媒体查询与 JS 的 vw() 取到同一套数值。
  const STAGE_W = 820;
  const meta = document.querySelector('meta[name="viewport"]');
  const META_DEFAULT = meta?.getAttribute('content') || 'width=device-width, initial-scale=1.0';
  let letterboxed = false;
  function syncStage() {
    const want = isPhone() && innerWidth > innerHeight;
    if (want === letterboxed) return;
    letterboxed = want;
    document.body.classList.toggle('stage-letterbox', want);
    meta?.setAttribute('content', want ? `width=${STAGE_W}` : META_DEFAULT);
  }
  let gated = false;
  function evaluate() {
    syncStage();
    const want = isPhone() && innerHeight > innerWidth;
    if (want === gated) return;
    gated = want;
    if (gated) {
      appRoot.inert = true;
      show(gate);
      document.body.classList.add('rotate-gated');
      lockBtn.focus({ preventScroll: true });
    } else {
      appRoot.inert = false;
      hide(gate);
      document.body.classList.remove('rotate-gated');
      const back = document.getElementById('intro').classList.contains('hidden')
        ? document.getElementById('sidebar-toggle')
        : document.getElementById('intro-start');
      back.focus({ preventScroll: true });
    }
  }

  lockBtn.addEventListener('click', async () => {
    note.textContent = '正在请求全屏并锁定横屏…';
    try {
      if (!document.documentElement.requestFullscreen || !screen.orientation?.lock) throw new Error('unsupported');
      await document.documentElement.requestFullscreen();
      await screen.orientation.lock('landscape');
      note.textContent = '已锁定横屏，旋转设备即可继续。';
    } catch {
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      note.textContent = '当前浏览器不支持自动锁定（iOS 请手动旋转设备），横屏后自动继续。';
    }
  });

  addEventListener('resize', evaluate);
  addEventListener('orientationchange', evaluate);
  document.addEventListener('fullscreenchange', evaluate);
  screen.orientation?.addEventListener?.('change', evaluate);
  evaluate();
}

// 微信内置 WebView 的 WebGL 显存受限，加载大球体时会闪退：进站先引导用户改用系统浏览器打开。
export function initWechatGate() {
  if (!/MicroMessenger|WXWork/i.test(navigator.userAgent || '')) return;
  const dismiss = el('button', { class: 'btn btn-primary', type: 'button', text: '我已知悉，继续在微信内浏览' });
  const gate = el('div', { id: 'wechat-gate', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'wechat-title' }, [
    el('div', { class: 'rotate-inner wechat-inner' }, [
      el('p', { class: 'rotate-kicker', text: 'EARTH TIME MACHINE · 请用浏览器打开' }),
      el('h2', { id: 'wechat-title', text: '微信里打不开地球' }),
      el('p', { class: 'rotate-copy', text: '本站的 3D 地球需要完整的 WebGL 与较大显存，微信内置浏览器在加载时会闪退。请在系统浏览器中打开下面这个地址：' }),
      el('p', { class: 'wechat-host', text: location.href.split('?')[0] }),
      el('ol', { class: 'wechat-steps' }, [
        el('li', { text: '点右上角「…」' }),
        el('li', { text: '选「在浏览器打开」（iPhone 为「在 Safari 中打开」）' }),
        el('li', { text: '手机请横屏访问' })
      ]),
      dismiss,
      el('p', { class: 'rotate-brand', html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.6 3 14.4 0 18M12 3c-3 3.6-3 14.4 0 18"/></svg><span>地球时光机</span>' })
    ])
  ]);
  document.body.appendChild(gate);
  dismiss.addEventListener('click', () => gate.remove());
  dismiss.focus({ preventScroll: true });
}