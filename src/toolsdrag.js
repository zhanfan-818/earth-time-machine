import { el } from './ui.js';

const MARGIN = 12;
const DOCK = 2;
const TAB_SHORT = 22;
const TAB_LONG = 44;

const GRIP_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/></svg>';
const ARROW_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// 可拖动面板：拖到视口边缘收起为一个小箭头，点箭头再展开（展开后完整落在视口内，不被边缘裁切）
function initDockDrag(target, opts) {
  const grip = el('button', { class: opts.gripClass, type: 'button', title: opts.gripTitle, 'aria-label': opts.gripTitle, html: GRIP_ICON });
  if (opts.gripBetween) target.insertBefore(grip, target.children[1] || null);
  else target.prepend(grip);
  const tab = el('button', { class: `${opts.tabClass} hidden`, type: 'button', title: '展开面板', 'aria-label': '展开面板', html: ARROW_ICON });
  document.getElementById('app').appendChild(tab);

  const vw = () => window.innerWidth, vh = () => window.innerHeight;
  let mode = 'anchor';
  let dock = null;
  let drag = null;
  let size = { w: 0, h: 0 };

  const rect = () => target.getBoundingClientRect();
  // 顶栏 z-index 高于普通 chrome：从顶边展开时默认落在顶栏下方，避免遮住品牌与搜索
  const topbarBottom = () => { const tb = document.querySelector('.topbar'); return tb ? tb.getBoundingClientRect().bottom : 0; };
  const setPos = (x, y) => { target.style.left = `${x}px`; target.style.top = `${y}px`; };
  const refreshTab = () => tab.classList.toggle('hidden', mode !== 'dock' || target.classList.contains('hidden'));
  new MutationObserver(refreshTab).observe(target, { attributes: true, attributeFilter: ['class'] });

  function enterFloat() {
    mode = 'float'; dock = null;
    refreshTab();
    target.classList.remove('docked');
    target.classList.add('floating');
    target.style.right = 'auto'; target.style.bottom = 'auto';
  }
  function floatAt(x, y) {
    enterFloat();
    setPos(clamp(x, 0, Math.max(0, vw() - size.w)), clamp(y, 0, Math.max(0, vh() - size.h)));
  }
  function placeTab() {
    if (!dock) return;
    const { edge, center } = dock;
    if (edge === 'left' || edge === 'right') {
      tab.style.width = `${TAB_SHORT}px`; tab.style.height = `${TAB_LONG}px`;
      tab.style.left = edge === 'left' ? '0px' : `${vw() - TAB_SHORT}px`;
      tab.style.top = `${clamp(center - TAB_LONG / 2, 0, vh() - TAB_LONG)}px`;
    } else {
      tab.style.width = `${TAB_LONG}px`; tab.style.height = `${TAB_SHORT}px`;
      tab.style.top = edge === 'top' ? '0px' : `${vh() - TAB_SHORT}px`;
      tab.style.left = `${clamp(center - TAB_LONG / 2, 0, vw() - TAB_LONG)}px`;
    }
  }
  function dockAt(edge, center) {
    mode = 'dock'; dock = { edge, center };
    target.classList.add('docked');
    target.classList.remove('floating');
    refreshTab();
    tab.dataset.edge = edge;
    placeTab();
  }
  function expand() {
    if (!dock) return;
    const { edge, center } = dock;
    const { w, h } = size;
    let x, y;
    if (edge === 'left') { x = MARGIN; y = clamp(center - h / 2, MARGIN, Math.max(MARGIN, vh() - h - MARGIN)); }
    else if (edge === 'right') { x = vw() - w - MARGIN; y = clamp(center - h / 2, MARGIN, Math.max(MARGIN, vh() - h - MARGIN)); }
    else if (edge === 'top') { y = Math.max(MARGIN, topbarBottom() + 8); x = clamp(center - w / 2, MARGIN, Math.max(MARGIN, vw() - w - MARGIN)); }
    else { y = vh() - h - MARGIN; x = clamp(center - w / 2, MARGIN, Math.max(MARGIN, vw() - w - MARGIN)); }
    floatAt(x, y);
  }

  grip.addEventListener('pointerdown', e => {
    e.preventDefault();
    const r = rect();
    size = { w: r.width, h: r.height };
    enterFloat();
    setPos(r.left, r.top);
    drag = { x: e.clientX, y: e.clientY, left: r.left, top: r.top };
    grip.setPointerCapture(e.pointerId);
    document.body.classList.add(opts.bodyClass);
  });
  grip.addEventListener('pointermove', e => {
    if (!drag) return;
    const r = rect();
    setPos(clamp(drag.left + e.clientX - drag.x, 0, Math.max(0, vw() - r.width)), clamp(drag.top + e.clientY - drag.y, 0, Math.max(0, vh() - r.height)));
  });
  const endDrag = () => {
    if (!drag) return;
    drag = null;
    document.body.classList.remove(opts.bodyClass);
    const r = rect();
    size = { w: r.width, h: r.height };
    let edge = null, center = 0;
    if (r.left <= DOCK) { edge = 'left'; center = r.top + r.height / 2; }
    else if (r.left >= vw() - r.width - DOCK) { edge = 'right'; center = r.top + r.height / 2; }
    else if (r.top <= DOCK) { edge = 'top'; center = r.left + r.width / 2; }
    else if (r.top >= vh() - r.height - DOCK) { edge = 'bottom'; center = r.left + r.width / 2; }
    if (edge) dockAt(edge, center);
  };
  grip.addEventListener('pointerup', endDrag);
  grip.addEventListener('pointercancel', () => { drag = null; document.body.classList.remove(opts.bodyClass); });
  tab.addEventListener('click', expand);
  window.addEventListener('resize', () => {
    if (mode === 'float') { const r = rect(); setPos(clamp(r.left, 0, Math.max(0, vw() - r.width)), clamp(r.top, 0, Math.max(0, vh() - r.height))); }
    else if (mode === 'dock') placeTab();
  });
}

export function initToolsDrag() {
  initDockDrag(document.querySelector('.tools'), {
    gripClass: 'tool-grip', tabClass: 'tools-tab', bodyClass: 'tools-dragging',
    gripTitle: '拖动工具栏（拖到边缘收起）'
  });
}

export function initCompareDrag() {
  initDockDrag(document.getElementById('compare-controls'), {
    gripClass: 'compare-grip', tabClass: 'compare-tab', bodyClass: 'compare-dragging',
    gripTitle: '拖动对比栏（拖到边缘收起）', gripBetween: true
  });
}