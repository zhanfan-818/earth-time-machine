import { el } from './ui.js';

const MOBILE_BREAKPOINT = 860;
const MIN_W = 260;
const MIN_H = 150;

const FOLD_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 14 6-6 6 6"/></svg>';
const RESTORE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>';
const DRAG_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/></svg>';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// 讲解栏可拉伸/收起：把手与折叠按钮放在卡片之外的同级覆盖层，
// 卡片 innerHTML 每次重绘都不会冲掉它们；覆盖层用观察器跟随卡片盒子。
export function initCardResize() {
  const card = document.getElementById('context-card');
  const chrome = el('div', { class: 'card-chrome hidden', id: 'card-chrome' }, [
    el('button', { class: 'card-fold', type: 'button', title: '收起 / 展开讲解栏', 'aria-label': '收起或展开讲解栏', 'aria-expanded': 'true', html: FOLD_ICON }),
    el('button', { class: 'card-drag', type: 'button', title: '拖动讲解栏', 'aria-label': '拖动讲解栏', html: DRAG_ICON }),
    el('span', { class: 'card-grip grip-w', 'data-axis': 'w', title: '拖动调整宽度' }),
    el('span', { class: 'card-grip grip-s', 'data-axis': 'h', title: '拖动调整高度' }),
    el('span', { class: 'card-grip grip-sw', 'data-axis': 'wh', title: '拖动调整宽高' }),
    el('span', { class: 'card-grip grip-n', 'data-axis': 'hn', title: '拖动调整高度' })
  ]);
  document.getElementById('app').appendChild(chrome);
  const foldBtn = chrome.querySelector('.card-fold');
  const tab = el('button', { class: 'card-restore hidden', type: 'button', title: '展开讲解栏', 'aria-label': '展开讲解栏', html: RESTORE_ICON });
  document.getElementById('app').appendChild(tab);

  let restoreSize = null;
  let tabY = 0;

  function syncChrome() {
    const open = !card.classList.contains('hidden');
    const collapsed = card.classList.contains('collapsed');
    const visible = open && !collapsed;
    chrome.classList.toggle('hidden', !visible);
    tab.classList.toggle('hidden', !(open && collapsed));
    if (open && collapsed) tab.style.top = `${clamp(tabY - 22, 8, window.innerHeight - 52)}px`;
    if (!visible) return;
    const r = card.getBoundingClientRect();
    chrome.style.left = `${r.left}px`;
    chrome.style.top = `${r.top}px`;
    chrome.style.width = `${r.width}px`;
    chrome.style.height = `${r.height}px`;
    chrome.classList.toggle('folded', card.classList.contains('folded'));
  }
  new ResizeObserver(syncChrome).observe(card);
  new MutationObserver(muts => {
    // 收起期间若被新内容重新打开（hidden 移除），自动恢复展示
    for (const m of muts) {
      if ((m.oldValue || '').split(/\s+/).includes('hidden') && !card.classList.contains('hidden')) card.classList.remove('collapsed');
    }
    syncChrome();
  }).observe(card, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
  window.addEventListener('resize', () => {
    if (card.classList.contains('moved')) {
      const r = card.getBoundingClientRect();
      card.style.left = `${clamp(r.left, 0, window.innerWidth - r.width)}px`;
      card.style.top = `${clamp(r.top, 0, window.innerHeight - r.height)}px`;
    }
    syncChrome();
  });
  syncChrome();

  foldBtn.addEventListener('click', () => {
    const folded = card.classList.toggle('folded');
    foldBtn.setAttribute('aria-expanded', String(!folded));
    foldBtn.title = folded ? '展开讲解栏' : '收起 / 展开讲解栏';
    syncChrome();
  });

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
  // 把手所在边跟随指针、对边固定：锚定（桌面顶/右、手机底）与移动态（顶/左）都成立
  chrome.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    const mobile = window.innerWidth < MOBILE_BREAKPOINT;
    const moved = card.classList.contains('moved');
    const maxW = Math.min(680, Math.round(window.innerWidth * 0.7));
    const maxH = Math.round(window.innerHeight - (mobile ? 150 : 178));
    const r = drag.rect;
    if (drag.axis.includes('w')) {
      const left = clamp(r.left + dx, Math.max(0, r.right - maxW), r.right - MIN_W);
      card.style.width = `${r.right - left}px`;
      if (moved) card.style.left = `${left}px`;
    }
    if (drag.axis === 'h' || drag.axis === 'wh') {
      const bottom = clamp(r.bottom + dy, r.top + MIN_H, Math.min(window.innerHeight, r.top + maxH));
      card.style.height = `${bottom - r.top}px`;
      card.style.maxHeight = 'none';
      if (mobile && !moved) card.style.bottom = `${window.innerHeight - bottom}px`;
    }
    if (drag.axis === 'hn') {
      const top = clamp(r.top + dy, Math.max(0, r.bottom - maxH), r.bottom - MIN_H);
      card.style.height = `${r.bottom - top}px`;
      card.style.maxHeight = 'none';
      if (moved) card.style.top = `${top}px`;
    }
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
    syncChrome();
  });

  // 拖动手柄：把讲解栏移到视口任意位置（完整夹在视口内），移动后不再占用右侧布局
  const dragBtn = chrome.querySelector('.card-drag');
  let move = null;
  dragBtn.addEventListener('pointerdown', e => {
    e.preventDefault();
    const r = card.getBoundingClientRect();
    if (!card.classList.contains('moved')) {
      card.style.width = `${r.width}px`;
      card.classList.add('moved');
    }
    card.style.left = `${r.left}px`;
    card.style.top = `${r.top}px`;
    move = { x: e.clientX, y: e.clientY, left: r.left, top: r.top };
    dragBtn.setPointerCapture(e.pointerId);
    document.body.classList.add('card-moving');
    syncChrome();
  });
  dragBtn.addEventListener('pointermove', e => {
    if (!move) return;
    const r = card.getBoundingClientRect();
    card.style.left = `${clamp(move.left + e.clientX - move.x, 0, window.innerWidth - r.width)}px`;
    card.style.top = `${clamp(move.top + e.clientY - move.y, 0, window.innerHeight - r.height)}px`;
    syncChrome();
  });
  const endMove = () => { move = null; document.body.classList.remove('card-moving'); syncChrome(); };
  dragBtn.addEventListener('pointerup', endMove);
  dragBtn.addEventListener('pointercancel', endMove);
}