import { el } from './ui.js';

const MOBILE_BREAKPOINT = 860;
const MIN_W = 260;
const MIN_H = 150;

const FOLD_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 14 6-6 6 6"/></svg>';
const RESTORE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>';

const clamp = (v, lo, hi) => Math.min(Math.max(lo, hi), Math.max(lo, v));

// 讲解栏可拉伸/收起：把手与折叠按钮放在卡片之外的同级覆盖层，
// 卡片 innerHTML 每次重绘都不会冲掉它们；覆盖层用观察器跟随卡片盒子。
// 移动不再依赖专门按钮：按住卡片空白处（标题区/内边距）即可拖动。
const DRAG_EXCLUDE = 'button, a, input, select, textarea, p, li, .card-narration, .anchor-text, .anchor-hint, .card-note, .source-entry, .card-tabs, .card-actions, .card-nav, .anchor';
export function initCardResize() {
  const card = document.getElementById('context-card');
  const chrome = el('div', { class: 'card-chrome hidden', id: 'card-chrome' }, [
    el('button', { class: 'card-fold', type: 'button', title: '收起 / 展开讲解栏', 'aria-label': '收起或展开讲解栏', 'aria-expanded': 'true', html: FOLD_ICON }),
    el('button', { class: 'card-reset card-fold', type: 'button', title: '复位布局', 'aria-label': '复位布局', text: '复位布局', style: 'right:88px;width:auto;font-size:11px' }),
    ...[['w', 'grip-w', '宽度'], ['h', 'grip-s', '高度'], ['wh', 'grip-sw', '宽高'], ['hn', 'grip-n', '高度']].map(([axis, cls, label]) =>
      el('span', { class: `card-grip ${cls}`, 'data-axis': axis, role: 'button', tabindex: '0', title: `拖动调整${label}；方向键缩放，Shift 加速，Home 复位`, 'aria-label': `调整${label}：方向键缩放，Shift 加速，Home 复位` }))
  ]);
  document.getElementById('app').appendChild(chrome);
  const foldBtn = chrome.querySelector('.card-fold');
  const tab = el('button', { class: 'card-restore hidden', type: 'button', title: '展开讲解栏', 'aria-label': '展开讲解栏', html: RESTORE_ICON });
  document.getElementById('app').appendChild(tab);

  let restoreSize = null;
  let tabY = 0;
  let foldedBottom = '';

  function fitCard() {
    if (card.classList.contains('hidden') || card.classList.contains('collapsed')) return;
    const moved = card.classList.contains('moved');
    const mobile = window.innerWidth < MOBILE_BREAKPOINT;
    const maxW = Math.max(1, window.innerWidth - (moved ? 0 : 32));
    const maxH = Math.max(1, window.innerHeight - (moved ? 0 : mobile ? 96 : 178));
    // 先缩尺寸再读盒子夹位；仅夹位会在窄视口得到负的上界。
    let r = card.getBoundingClientRect();
    if (r.width > maxW) card.style.width = `${maxW}px`;
    if (r.height > maxH) {
      card.style.height = `${maxH}px`;
      card.style.maxHeight = `${maxH}px`;
    }
    if (moved) {
      r = card.getBoundingClientRect();
      card.style.left = `${clamp(r.left, 0, window.innerWidth - r.width)}px`;
      card.style.top = `${clamp(r.top, 0, window.innerHeight - r.height)}px`;
    }
  }

  function syncChrome() {
    const open = !card.classList.contains('hidden');
    const collapsed = card.classList.contains('collapsed');
    const visible = open && !collapsed;
    chrome.classList.toggle('hidden', !visible);
    tab.classList.toggle('hidden', !(open && collapsed));
    if (open && collapsed) tab.style.top = `${clamp(tabY - 22, 8, window.innerHeight - 52)}px`;
    if (!visible) return;
    applyChromeRect(card.getBoundingClientRect());
    const folded = card.classList.contains('folded');
    chrome.classList.toggle('folded', folded);
    foldBtn.setAttribute('aria-expanded', String(!folded));
    startTracking();
  }
  // 事件驱动（ResizeObserver 只报尺寸、不报位移）会漏掉入场动画、CSS 过渡与布局位移，
  // 外框一旦停在旧盒子上就再也不回来；可见期间逐帧比对卡片盒子，只有变化才写回。
  let chromeRectKey = '', tracking = false;
  const rectKey = r => `${r.left}|${r.top}|${r.width}|${r.height}`;
  function applyChromeRect(r) {
    chromeRectKey = rectKey(r);
    chrome.style.left = `${r.left}px`;
    chrome.style.top = `${r.top}px`;
    chrome.style.width = `${r.width}px`;
    chrome.style.height = `${r.height}px`;
  }
  function trackChrome() {
    if (chrome.classList.contains('hidden')) { tracking = false; return; }
    const r = card.getBoundingClientRect();
    if (rectKey(r) !== chromeRectKey) applyChromeRect(r);
    requestAnimationFrame(trackChrome);
  }
  function startTracking() {
    if (tracking) return;
    tracking = true;
    requestAnimationFrame(trackChrome);
  }
  new ResizeObserver(syncChrome).observe(card);
  new MutationObserver(muts => {
    // 只在替换内容或重新打开时展开，不把用户主动折叠的 class 变更撤销。
    if (muts.some(m => (m.type === 'childList' && m.addedNodes.length > 0)
      || (m.type === 'attributes' && (m.oldValue || '').split(/\s+/).includes('hidden') && !card.classList.contains('hidden')))) {
      card.classList.remove('collapsed');
      setFolded(false);
      restoreSize = null;
    }
    fitCard(); syncChrome();
  }).observe(card, { childList: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true });
  window.addEventListener('resize', () => { fitCard(); syncChrome(); });
  syncChrome();

  // 手机非 moved 态缩放会留下 inline bottom，与折叠的顶锚冲突、把标题条拉回整列；折叠期间暂存
  function setFolded(on) {
    const folded = card.classList.toggle('folded', on);
    foldBtn.setAttribute('aria-expanded', String(!folded));
    foldBtn.title = folded ? '展开讲解栏' : '收起 / 展开讲解栏';
    if (folded) { foldedBottom = card.style.bottom; card.style.bottom = ''; }
    else if (foldedBottom) { card.style.bottom = foldedBottom; foldedBottom = ''; }
    syncChrome();
  }
  foldBtn.addEventListener('click', () => setFolded(!card.classList.contains('folded')));

  let drag = null;
  chrome.addEventListener('pointerdown', e => {
    const grip = e.target.closest('.card-grip');
    if (!grip || card.classList.contains('folded')) return;
    e.preventDefault();
    const r = card.getBoundingClientRect();
    drag = {
      axis: grip.dataset.axis, x: e.clientX, y: e.clientY, w: card.offsetWidth, h: card.offsetHeight,
      rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    };
    grip.setPointerCapture(e.pointerId);
    document.body.classList.add('card-resizing');
  });
  // 指针与键盘共用同一边缘缩放逻辑，对边固定。
  function resizeFrom(d, dx, dy) {
    const mobile = window.innerWidth < MOBILE_BREAKPOINT;
    const moved = card.classList.contains('moved');
    const maxW = Math.max(1, Math.min(window.innerWidth, 680, Math.max(MIN_W, Math.round(window.innerWidth * 0.7))));
    const maxH = Math.max(1, window.innerHeight - (mobile ? 150 : 178));
    const r = d.rect;
    const minW = Math.min(MIN_W, maxW, r.right);
    const minH = Math.min(MIN_H, maxH, d.axis === 'hn' ? r.bottom : window.innerHeight - r.top);
    if (d.axis.includes('w')) {
      const left = clamp(r.left + dx, Math.max(0, r.right - maxW), r.right - minW);
      card.style.width = `${r.right - left}px`;
      if (moved) card.style.left = `${left}px`;
    }
    if (d.axis === 'h' || d.axis === 'wh') {
      const bottom = clamp(r.bottom + dy, r.top + minH, Math.min(window.innerHeight, r.top + maxH));
      card.style.height = `${bottom - r.top}px`;
      card.style.maxHeight = 'none';
      if (mobile && !moved) card.style.bottom = `${window.innerHeight - bottom}px`;
    }
    if (d.axis === 'hn') {
      const top = clamp(r.top + dy, Math.max(0, r.bottom - maxH), r.bottom - minH);
      card.style.height = `${r.bottom - top}px`;
      card.style.maxHeight = 'none';
      if (moved) card.style.top = `${top}px`;
    }
    fitCard(); syncChrome();
  }
  chrome.addEventListener('pointermove', e => {
    if (drag) resizeFrom(drag, e.clientX - drag.x, e.clientY - drag.y);
  });
  const endDrag = () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    document.body.classList.remove('card-resizing');
    const mobile = window.innerWidth < MOBILE_BREAKPOINT;
    // 缩到最小尺寸 => 隐藏为贴边箭头，点箭头恢复收缩前的尺寸
    if (card.offsetHeight <= MIN_H + 1 && (mobile || card.offsetWidth <= MIN_W + 1)) {
      restoreSize = { w: d.axis.includes('w') ? d.w : null, h: d.h, left: d.rect.left, top: d.rect.top };
      const r = card.getBoundingClientRect();
      tabY = r.top + r.height / 2;
      card.classList.add('collapsed');
      syncChrome();
    }
  };
  chrome.addEventListener('pointerup', endDrag);
  chrome.addEventListener('pointercancel', endDrag);

  tab.addEventListener('click', () => {
    card.classList.remove('collapsed');
    if (restoreSize) {
      if (restoreSize.w != null) card.style.width = `${restoreSize.w}px`;
      card.style.height = `${restoreSize.h}px`;
      card.style.maxHeight = 'none';
      if (card.classList.contains('moved')) {
        card.style.left = `${restoreSize.left}px`;
        card.style.top = `${restoreSize.top}px`;
      }
    }
    fitCard(); syncChrome();
  });

  // 按住空白处把讲解栏移到视口任意位置（完整夹在视口内），移动后不再占用右侧布局
  let move = null;
  function resetLayout() {
    drag = move = restoreSize = foldedBottom = null;
    document.body.classList.remove('card-moving', 'card-resizing');
    card.classList.remove('moved', 'collapsed', 'folded');
    for (const prop of ['width', 'height', 'maxHeight', 'left', 'top', 'bottom']) card.style[prop] = '';
    foldBtn.setAttribute('aria-expanded', 'true');
    foldBtn.title = '收起 / 展开讲解栏';
    syncChrome();
  }
  chrome.querySelector('.card-reset').addEventListener('click', resetLayout);
  chrome.addEventListener('keydown', e => {
    const handle = e.target.closest('.card-grip');
    if (!handle) return;
    if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); resetLayout(); return; }
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!delta) return;
    e.preventDefault(); e.stopPropagation();
    const step = e.shiftKey ? 40 : 10;
    fitCard();
    if (!card.classList.contains('folded')) resizeFrom({ axis: handle.dataset.axis, rect: card.getBoundingClientRect() }, delta[0] * step, delta[1] * step);
  });

  // 空白区域拖动：标题区与内边距可拖，正文/按钮/链接保留选中与点击
  function beginMove(x, y) {
    const r = card.getBoundingClientRect();
    if (!card.classList.contains('moved')) {
      card.style.width = `${r.width}px`;
      card.classList.add('moved');
    }
    card.style.left = `${r.left}px`;
    card.style.top = `${r.top}px`;
    move = { x, y, left: r.left, top: r.top };
    document.body.classList.add('card-moving');
    syncChrome();
  }
  function moveTo(x, y) {
    if (!move) return;
    const r = card.getBoundingClientRect();
    card.style.left = `${clamp(move.left + x - move.x, 0, window.innerWidth - r.width)}px`;
    card.style.top = `${clamp(move.top + y - move.y, 0, window.innerHeight - r.height)}px`;
    syncChrome();
  }
  const endMove = () => { if (!move) return; move = null; document.body.classList.remove('card-moving'); syncChrome(); };
  card.addEventListener('pointerdown', e => {
    if (card.classList.contains('folded') || card.classList.contains('collapsed')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest(DRAG_EXCLUDE)) return;
    if (e.offsetX > card.clientWidth || e.offsetY > card.clientHeight) return; // 滚动条不触发拖动
    e.preventDefault();
    beginMove(e.clientX, e.clientY);
    card.setPointerCapture(e.pointerId);
  });
  card.addEventListener('pointermove', e => { if (move) moveTo(e.clientX, e.clientY); });
  card.addEventListener('pointerup', endMove);
  card.addEventListener('pointercancel', endMove);
  card.setAttribute('tabindex', '0');
  card.setAttribute('aria-label', '地点与航线详情；聚焦后方向键移动，Shift 加速，Home 复位');
  card.addEventListener('keydown', e => {
    if (e.target !== card) return;
    if (e.key === 'Home') { e.preventDefault(); resetLayout(); return; }
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!delta || card.classList.contains('folded')) return;
    e.preventDefault();
    const step = e.shiftKey ? 40 : 10;
    const r = card.getBoundingClientRect();
    if (!card.classList.contains('moved')) { card.style.width = `${r.width}px`; card.classList.add('moved'); }
    card.style.left = `${clamp(r.left + delta[0] * step, 0, window.innerWidth - r.width)}px`;
    card.style.top = `${clamp(r.top + delta[1] * step, 0, window.innerHeight - r.height)}px`;
    syncChrome();
  });
}