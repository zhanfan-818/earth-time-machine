import { el } from './ui.js';

const MARGIN = 12;
const DOCK = 2;
const SNAP = 28;     // 松手时距边缘 ≤28px 自动吸附贴边
const SNAP_GAP = 4;  // 吸附后与边缘保留的缝隙
const TAB_SHORT = 22;
const TAB_LONG = 44;

const ARROW_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
const RESET_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 10a8 8 0 1 1 2 8M4 4v6h6"/></svg>';
const clamp = (v, lo, hi) => Math.min(Math.max(lo, hi), Math.max(lo, v));

const DEFAULT_EXCLUDE = 'button, a, input, select, textarea, [role="button"]';

// 可拖动面板：按住空白区域即可拖动（不再设专门拖动按钮）；
// 松手时接近边缘（≤28px）自动吸附贴边；贴到边缘（≤2px）收起为小箭头，点箭头再展开。
function initDockDrag(target, opts) {
  const exclude = opts.exclude || DEFAULT_EXCLUDE;
  const noDock = !!opts.noDock;
  const keyboardHint = '；方向键移动，Shift 加速，Home 复位';
  let reset = null;
  if (!opts.noReset) {
    reset = el('button', { class: `${opts.gripClass || 'panel-grip'} panel-reset`, type: 'button', title: '复位布局', 'aria-label': '复位布局', html: RESET_ICON });
    target.appendChild(reset);
  }
  const anchoredStyle = Object.fromEntries(['left', 'top', 'right', 'bottom', 'transform'].map(prop => [prop, target.style[prop] || '']));
  const tab = noDock ? null : el('button', { class: `${opts.tabClass} hidden`, type: 'button', title: '展开面板', 'aria-label': '展开面板', html: ARROW_ICON });
  if (tab) document.getElementById('app').appendChild(tab);

  const vw = () => window.innerWidth, vh = () => window.innerHeight;
  let mode = 'anchor';
  let dock = null;
  let drag = null;
  let locked = false;
  let snapTimer = null;
  let size = { w: 0, h: 0 };

  const rect = () => target.getBoundingClientRect();
  const topbarBottom = () => { const tb = document.querySelector('.topbar'); return tb ? tb.getBoundingClientRect().bottom : 0; };
  const setPos = (x, y) => { target.style.left = `${x}px`; target.style.top = `${y}px`; };
  const refreshTab = () => { if (tab) tab.classList.toggle('hidden', mode !== 'dock' || target.classList.contains('hidden')); };
  new MutationObserver(refreshTab).observe(target, { attributes: true, attributeFilter: ['class'] });

  function enterFloat() {
    mode = 'float'; dock = null;
    refreshTab();
    target.classList.remove('docked', 'snapping');
    target.classList.add('floating');
    target.style.right = 'auto'; target.style.bottom = 'auto'; target.style.transform = 'none';
  }
  function floatAt(x, y) {
    enterFloat();
    setPos(clamp(x, 0, Math.max(0, vw() - size.w)), clamp(y, 0, Math.max(0, vh() - size.h)));
  }
  // 距四边的最近距离（用于吸附/收起判定）
  const edgeDists = r => [
    ['left', r.left], ['right', vw() - r.right], ['top', r.top], ['bottom', vh() - r.bottom]
  ].sort((a, b) => a[1] - b[1]);
  function snapTo(x, y) {
    target.classList.add('snapping');
    setPos(clamp(x, 0, Math.max(0, vw() - size.w)), clamp(y, 0, Math.max(0, vh() - size.h)));
    clearTimeout(snapTimer);
    snapTimer = setTimeout(() => target.classList.remove('snapping'), 260);
  }
  function placeTab() {
    if (!dock || !tab) return;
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

  // 程序化贴边（深时入场自动让位）：inset 为与边缘的缝隙，center 为另一轴的中心
  function placeEdge(edge, center, inset = SNAP_GAP) {
    if (mode === 'dock') expand();
    enterFloat();
    const r = rect();
    size = { w: r.width, h: r.height };
    if (edge === 'top' || edge === 'bottom') {
      const lo = 8;
      const x = clamp(center - size.w / 2, lo, Math.max(lo, vw() - size.w - lo));
      snapTo(x, edge === 'top' ? inset : vh() - size.h - inset);
      return;
    }
    const lo = topbarBottom() + 8;
    const y = clamp(center - size.h / 2, lo, Math.max(lo, vh() - size.h - 8));
    snapTo(edge === 'left' ? inset : vw() - size.w - inset, y);
  }
  function snapshot() {
    return {
      mode, dock: dock && { ...dock }, cls: target.className,
      style: Object.fromEntries(['left', 'top', 'right', 'bottom', 'transform'].map(p => [p, target.style[p]]))
    };
  }
  function restore(s) {
    drag = null; mode = s.mode; dock = s.dock;
    clearTimeout(snapTimer);
    target.className = s.cls;
    Object.assign(target.style, s.style);
    document.body.classList.remove(opts.bodyClass);
    refreshTab();
    if (mode === 'dock') placeTab();
  }

  function setLocked(v) {
    locked = v;
    target.classList.toggle('locked', v);
    target.title = v ? '演化模式：工具栏固定顶部' : (opts.gripTitle || '按住空白处拖动') + keyboardHint;
    if (v) {
      drag = null;
      document.body.classList.remove(opts.bodyClass);
      target.classList.remove('edge-hint');
    }
    refreshTab();
  }

  function resetLayout() {
    if (locked) return;
    drag = dock = null; mode = 'anchor';
    clearTimeout(snapTimer);
    document.body.classList.remove(opts.bodyClass);
    target.classList.remove('floating', 'docked', 'snapping', 'edge-hint');
    Object.assign(target.style, anchoredStyle);
    refreshTab();
  }
  if (reset) reset.addEventListener('click', resetLayout);
  function keyboardMove(e) {
    if (locked) return;
    if (e.target !== target && e.target !== tab) return;
    if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); resetLayout(); (reset || target).focus?.(); return; }
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!delta) return;
    e.preventDefault(); e.stopPropagation();
    if (mode === 'dock') expand();
    const r = rect(), step = e.shiftKey ? 40 : 10;
    size = { w: r.width, h: r.height };
    floatAt(r.left + delta[0] * step, r.top + delta[1] * step);
    target.focus?.();
  }
  target.addEventListener('keydown', keyboardMove);
  if (tab) tab.addEventListener('keydown', keyboardMove);

  // 空白区域按下即拖：排除按钮/链接/输入与正文，保留点击与文字选中
  target.addEventListener('pointerdown', e => {
    if (locked) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest(exclude)) return;
    if (target.classList.contains('docked')) return;
    e.preventDefault();
    const r = rect();
    size = { w: r.width, h: r.height };
    clearTimeout(snapTimer);
    enterFloat();
    setPos(r.left, r.top);
    drag = { x: e.clientX, y: e.clientY, left: r.left, top: r.top, id: e.pointerId };
    target.setPointerCapture(e.pointerId);
    document.body.classList.add(opts.bodyClass);
  });
  target.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const r = rect();
    setPos(clamp(drag.left + e.clientX - drag.x, 0, Math.max(0, vw() - r.width)), clamp(drag.top + e.clientY - drag.y, 0, Math.max(0, vh() - r.height)));
    // 接近边缘时给出磁吸提示（描边点亮），松手即吸附
    const [, dist] = edgeDists(rect())[0];
    target.classList.toggle('edge-hint', dist <= SNAP && dist > DOCK);
  });
  const endDrag = e => {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    drag = null;
    document.body.classList.remove(opts.bodyClass);
    target.classList.remove('edge-hint');
    const r = rect();
    size = { w: r.width, h: r.height };
    const [edge, dist] = edgeDists(r)[0];
    const vertical = edge === 'left' || edge === 'right';
    if (!noDock && dist <= DOCK) { dockAt(edge, vertical ? r.top + r.height / 2 : r.left + r.width / 2); return; }
    if (dist <= SNAP) {
      // 吸附贴边：只动最近的那条边，另一轴保持原位
      if (edge === 'left') snapTo(SNAP_GAP, r.top);
      else if (edge === 'right') snapTo(vw() - r.width - SNAP_GAP, r.top);
      else if (edge === 'top') snapTo(r.left, SNAP_GAP);
      else snapTo(r.left, vh() - r.height - SNAP_GAP);
    }
  };
  target.addEventListener('pointerup', endDrag);
  target.addEventListener('pointercancel', endDrag);
  if (tab) tab.addEventListener('click', expand);
  window.addEventListener('resize', () => {
    if (mode === 'float') { const r = rect(); setPos(clamp(r.left, 0, Math.max(0, vw() - r.width)), clamp(r.top, 0, Math.max(0, vh() - r.height))); }
    else if (mode === 'dock') placeTab();
  });
  target.setAttribute('tabindex', '0');
  target.title = (opts.gripTitle || '按住空白处拖动') + keyboardHint;
  return { placeEdge, snapshot, restore, setLocked };
}

let toolsCtl = null;
export function initToolsDrag() {
  toolsCtl = initDockDrag(document.querySelector('.tools'), {
    gripClass: 'tool-grip', tabClass: 'tools-tab', bodyClass: 'tools-dragging',
    gripTitle: '拖动工具栏（近边自动吸附，贴边收起）'
  });
}

// 深时模式入场/退场时自动贴边与还原现代布局
export const toolsDock = {
  place: (edge, center, inset) => toolsCtl?.placeEdge(edge, center, inset),
  save: () => toolsCtl?.snapshot() || null,
  restore: s => { if (s) toolsCtl?.restore(s); },
  lock: v => toolsCtl?.setLocked(v)
};

// 对比时间条固定于底部居中，不再拖动（方便随时查看当前对比的两期）
export function initCompareDrag() {}

// AI 解说面板：按住标题区/空白处可拖动，关闭后复位居中
export function initAiDrag() {
  const panel = document.getElementById('ai-panel');
  if (!panel) return;
  initDockDrag(panel, {
    tabClass: 'ai-tab', bodyClass: 'ai-dragging', noDock: true, noReset: true,
    exclude: 'button, a, input, select, textarea, p, .ai-body',
    gripTitle: '按住标题区拖动解说面板'
  });
  // 关闭时清掉内联定位，下次打开回到居中。
  // 仅在确有浮动类/内联定位时才写回：无变化的 classList.remove 也会产生突变记录，会自激循环。
  new MutationObserver(() => {
    if (!panel.classList.contains('hidden')) return;
    if (panel.classList.contains('floating') || panel.classList.contains('docked')) panel.classList.remove('floating', 'docked');
    for (const prop of ['left', 'top', 'right', 'bottom', 'transform']) if (panel.style[prop]) panel.style[prop] = '';
  }).observe(panel, { attributes: true, attributeFilter: ['class'] });
}