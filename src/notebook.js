import { el, toast } from './ui.js';

export const NOTEBOOK_KEY = 'earth-timemachine.notebook.v1';
const LIMIT = { records: 100, title: 80, text: 2000, raw: 4_000_000 };
const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const check = (condition, message) => { if (!condition) throw new Error(message); };
const integer = value => Number.isSafeInteger(value) && value >= 0;
const finite = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]*(?:#c\d+)?$/.test(value) && value.length <= 160;
const nullableId = value => value === null || identifier(value);
const copy = value => JSON.parse(JSON.stringify(value));
function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
function text(value, max, required = false) {
  return typeof value === 'string' && value.length <= max && (!required || value.trim().length > 0);
}
function release(value) {
  check(isObject(value) && integer(value.n) && typeof value.d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.d)
    && new Date(value.d).toISOString().slice(0, 10) === value.d, '影像版本格式无效');
  return { n: value.n, d: value.d };
}
function position(value) {
  check(isObject(value) && identifier(value.routeId) && integer(value.idx), '航线站点格式无效');
  return { routeId: value.routeId, idx: value.idx };
}
function validateSnapshot(value) {
  check(isObject(value) && ['explore', 'compare', 'deeptime'].includes(value.mode), '观察模式无效');
  const v = value.view;
  check(isObject(v) && Array.isArray(v.center) && v.center.length === 2
    && finite(v.center[0], -1e6, 1e6) && finite(v.center[1], -90, 90)
    && finite(v.zoom, -2, 24) && finite(v.pitch, 0, 85) && finite(v.bearing, -1e6, 1e6), '观察相机格式无效');
  const deep = value.mode === 'deeptime';
  for (const key of ['deepPeriod', 'deepLifeEvent', 'activeTheater', 'activeRoute']) check(nullableId(value[key]), '观察上下文格式无效');
  check(!(value.activeTheater && value.activeRoute), '剧场与航线上下文冲突');
  check(deep ? value.deepPeriod && !value.activeTheater && !value.activeRoute && !value.follow && !value.detailParent
    : value.deepPeriod === null && value.deepLifeEvent === null, '深时与现代上下文冲突');
  const follow = value.follow === null ? null : position(value.follow);
  const detailParent = value.detailParent === null ? null : position(value.detailParent);
  check(!follow || follow.routeId === value.activeRoute, '跟随状态与航线不一致');
  check(!detailParent || (follow && value.activeRoute === `${detailParent.routeId}#c${detailParent.idx}`), '细读父站与航线不一致');
  let compare = null;
  if (value.mode === 'compare') {
    check(isObject(value.compare) && finite(value.compare.split, 0.02, 0.98), '双期分割比例无效');
    compare = { early: release(value.compare.early), late: release(value.compare.late), split: value.compare.split };
  } else check(value.compare === null, '非对比模式不能携带双期状态');
  if (deep) check(value.release === null, '深时记录不能携带现代影像版本');
  return {
    mode: value.mode, view: { center: [...v.center], zoom: v.zoom, pitch: v.pitch, bearing: v.bearing },
    release: deep ? null : release(value.release), compare,
    deepPeriod: value.deepPeriod, deepLifeEvent: value.deepLifeEvent,
    activeTheater: value.activeTheater, activeRoute: value.activeRoute, follow, detailParent,
  };
}

export function observationNotice(snapshot) {
  return snapshot.mode === 'deeptime'
    ? '深时古地理底图为 AI 生成科学或理论复原示意；生命配图保留原作者与许可署名。预置 AI 讲解不是实拍或直接证据。年代为约值，来源与不确定性以原观察卡说明为准。个人笔记不构成学术结论。'
    : '现代影像版本日期是发布日期，不是拍摄日期；同一底图可能拼接不同时刻的影像。历史航线为公开史料复原示意，并非精确轨迹，叙事年代不代表底图年代。个人笔记不构成变化检测或学术结论。';
}

// Whitelist both storage reads and writes. Never render stored markup or accept executable source URLs.
export function validateNotebook(value) {
  check(isObject(value) && value.version === 1 && Array.isArray(value.records), '笔记版本或结构无法识别');
  check(value.records.length <= LIMIT.records, '最多保存 100 条记录；请先导出并自行删除，不会自动淘汰');
  const ids = new Set();
  const records = value.records.map(note => {
    check(isObject(note) && identifier(note.id) && !ids.has(note.id), '记录 ID 无效或重复');
    ids.add(note.id);
    check(text(note.title, LIMIT.title, true), '标题不能为空，且最多 80 字');
    check(text(note.text, LIMIT.text, true), '正文不能为空，且最多 2000 字');
    check(typeof note.createdAt === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(note.createdAt)
      && Number.isFinite(Date.parse(note.createdAt)) && new Date(note.createdAt).toISOString() === note.createdAt, '记录时间无效');
    const snapshot = validateSnapshot(note.snapshot);
    const p = note.provenance;
    check(isObject(p) && text(p.contextTitle, 500) && p.notice === observationNotice(snapshot)
      && Array.isArray(p.notes) && p.notes.length <= 24 && p.notes.every(n => text(n, 4000))
      && Array.isArray(p.sources) && p.sources.length <= 32, '记录的来源或说明无效');
    const sources = p.sources.map(source => {
      check(isObject(source) && text(source.label, 500, true) && text(source.url, 2048, true), '来源格式无效');
      let url;
      try { url = new URL(source.url); } catch { throw new Error('来源链接无效'); }
      check(['https:', 'http:'].includes(url.protocol) && !url.username && !url.password, '来源只允许公开 HTTP(S) 链接');
      return { label: source.label, url: source.url };
    });
    return {
      id: note.id, title: note.title, text: note.text, createdAt: note.createdAt, snapshot,
      provenance: { contextTitle: p.contextTitle, notice: p.notice, notes: [...p.notes], sources },
    };
  });
  return freeze({ version: 1, records });
}

export function captureSnapshot(app) {
  const s = app.state, deep = s.mode === 'deeptime';
  const center = app.map.getCenter();
  const activeTheater = deep ? null : s.activeTheater || null;
  const activeRoute = deep || activeTheater ? null : s.activeRoute || null;
  const follow = activeRoute && s.follow?.routeId === activeRoute ? { ...s.follow } : null;
  const detailParent = follow && s.detailParent && activeRoute === `${s.detailParent.routeId}#c${s.detailParent.idx}`
    ? { ...s.detailParent } : null;
  return freeze(validateSnapshot({
    mode: s.mode, view: { center: [center.lng, center.lat], zoom: app.map.getZoom(), pitch: app.map.getPitch(), bearing: app.map.getBearing() },
    release: deep ? null : app.releases[s.releaseIdx],
    compare: s.mode === 'compare' ? { early: app.releases[s.compare.earlyIdx], late: app.releases[s.compare.lateIdx], split: s.compare.split } : null,
    deepPeriod: deep ? s.deepPeriod || null : null, deepLifeEvent: deep ? s.deepLifeEvent || null : null,
    activeTheater, activeRoute, follow, detailParent,
  }));
}

// No initialization writes, migrations, silent eviction or automatic reset of damaged storage.
export function createNotebookStore(getStorage = () => globalThis.localStorage) {
  let state = freeze({ status: 'empty', records: [], raw: null, locked: false, error: '' });
  function update(patch) { state = freeze({ ...state, ...patch }); return state; }
  function reload() {
    let raw;
    try { raw = getStorage().getItem(NOTEBOOK_KEY); }
    catch { return update({ status: 'unavailable', locked: true, error: '浏览器拒绝读取本地存储。尚未写入任何数据；请允许站点存储后重新读取。' }); }
    try {
      check(raw === null || (typeof raw === 'string' && raw.length <= LIMIT.raw), '本地笔记体积超出安全读取限制');
      const records = raw === null ? [] : validateNotebook(JSON.parse(raw)).records;
      return update({ status: records.length ? 'ready' : 'empty', records, raw, locked: false, error: '' });
    } catch {
      return update({ status: 'corrupt', raw, locked: true, error: '本地笔记损坏、超限或版本不兼容，已只读锁定，绝不会覆盖。请先下载原始数据救援；本功能不提供自动重置。' });
    }
  }
  function save(records) {
    if (state.locked) return { ok: false, error: state.error };
    let serialized, validated;
    try {
      validated = validateNotebook({ version: 1, records });
      serialized = JSON.stringify(validated);
      check(serialized.length <= LIMIT.raw, '笔记总量过大，请先导出并自行删除部分记录');
    } catch (error) { return { ok: false, error: error.message }; }
    let storage, current;
    try { storage = getStorage(); current = storage.getItem(NOTEBOOK_KEY); }
    catch {
      update({ status: 'unavailable', locked: true, error: '无法确认现有本地数据，已停止写入。草稿仍保留；请允许站点存储后重新读取。' });
      return { ok: false, error: state.error };
    }
    if (current !== state.raw) {
      update({ status: 'conflict', locked: true, error: '其它标签页或外部操作已更改笔记，未覆盖。请重新读取，再确认保存；当前草稿仍保留。' });
      return { ok: false, error: state.error };
    }
    try { storage.setItem(NOTEBOOK_KEY, serialized); }
    catch {
      update({ status: 'write-error', error: '保存失败：浏览器禁止写入或空间不足。原记录及当前草稿均保留；可导出草稿，或释放空间后重新尝试。' });
      return { ok: false, error: state.error };
    }
    update({ status: validated.records.length ? 'ready' : 'empty', records: validated.records, raw: serialized, locked: false, error: '' });
    return { ok: true };
  }
  reload();
  return { get state() { return state; }, reload, save };
}

function stopDeepPlayback() {
  if (typeof document === 'undefined') return;
  const play = document.getElementById('deep-play');
  if (play?.classList.contains('playing')) play.click();
  const rotate = document.getElementById('deep-rotate');
  if (rotate?.getAttribute('aria-pressed') === 'true' && !rotate.disabled) rotate.click();
}
const restoreSessions = new WeakMap();

// Context entries schedule their own flyTo/compare frames. Let them run before applying the saved view.
export async function restoreSnapshot(app, input, frame = nextFrame) {
  const s = validateSnapshot(input);
  const indexOf = r => {
    const idx = app.releases.findIndex(item => item.n === r.n && item.d === r.d);
    check(idx >= 0, `此记录的影像版本 ${r.d}（${r.n}）已不可用，未跳转`);
    return idx;
  };
  const releaseIdx = s.release ? indexOf(s.release) : null;
  const earlyIdx = s.compare ? indexOf(s.compare.early) : null;
  const lateIdx = s.compare ? indexOf(s.compare.late) : null;
  if (s.activeTheater) check(app.theaters?.some(t => t.id === s.activeTheater), '原剧场已不可用，未跳转');
  if (s.activeRoute) {
    const parent = s.detailParent;
    const route = app.routes?.find(r => r.id === (parent?.routeId || s.activeRoute));
    const stops = parent ? route?.stops?.[parent.idx]?.chapters : route?.stops;
    check(stops?.length && (!s.follow || s.follow.idx < stops.length), '原航线、细读或站点已不可用，未跳转');
    if (parent) check(typeof app.enterDetail === 'function', '细读入口不可用，未跳转');
  }
  if (s.mode === 'deeptime') {
    check(typeof app.gotoPeriod === 'function' && (!s.deepLifeEvent || typeof app.gotoLifeEvent === 'function'), '深时入口尚未就绪');
    if (typeof document !== 'undefined') {
      const periods = [...document.querySelectorAll('#deeptime-list [data-id]')];
      if (periods.length) check(periods.some(n => n.dataset.id === s.deepPeriod), '原深时时期已不可用，未跳转');
    }
  }
  const token = {};
  restoreSessions.set(app, token);
  const current = () => {
    const st = app.state;
    check(restoreSessions.get(app) === token, '已取消先前的观察恢复');
    const sameContext = s.mode === 'deeptime'
      ? st.mode === 'deeptime' && st.deepPeriod === s.deepPeriod && st.deepLifeEvent === s.deepLifeEvent
      : st.mode !== 'deeptime' && st.activeTheater === s.activeTheater && st.activeRoute === s.activeRoute
        && (s.follow ? st.follow?.routeId === s.follow.routeId && st.follow.idx === s.follow.idx : !st.follow);
    check(sameContext, '观察上下文已改变，已取消旧记录的恢复');
  };
  app.timeline?.stopPlay?.();
  app.pauseRoute?.();
  stopDeepPlayback();
  if (app.state.mode === 'deeptime') app.exitDeepTime();
  app.clearRouteState?.();
  app.exitCompare();
  app.clearContext();
  app.setMeasure?.(false);
  app.invalidateAnalysis?.();
  app.cancelAI?.();
  Object.assign(app.state, { activeTheater: null, activeRoute: null, follow: null, detailParent: null, deepPeriod: null, deepLifeEvent: null });
  if (s.mode === 'deeptime') {
    app.gotoPeriod(s.deepPeriod);
    if (s.deepLifeEvent) app.gotoLifeEvent(s.deepLifeEvent);
    stopDeepPlayback();
    check(app.state.mode === 'deeptime' && app.state.deepPeriod === s.deepPeriod
      && (!s.deepLifeEvent || app.state.deepLifeEvent === s.deepLifeEvent), '原深时上下文未能恢复，请在原目录核对');
  } else if (s.activeTheater) app.showTheater(s.activeTheater);
  else if (s.follow) {
    if (s.detailParent) app.enterDetail(s.detailParent.routeId, s.detailParent.idx);
    app.state.detailParent = s.detailParent ? { ...s.detailParent } : null;
    app.startFollow(s.follow.routeId, s.follow.idx);
  } else if (s.activeRoute) app.showRoute(s.activeRoute);
  else app.gotoPlace({ name: '笔记中的观察位置', coords: [((s.view.center[0] + 180) % 360 + 360) % 360 - 180, s.view.center[1]] });
  await frame();
  current();
  if (s.mode === 'compare') {
    // Preserve the single-period release too; entering compare does not update releaseIdx.
    app.setRelease(releaseIdx);
    app.enterCompare({ earlyIdx, lateIdx });
  } else if (s.mode !== 'deeptime') {
    app.exitCompare();
    app.setRelease(releaseIdx);
  }
  await frame();
  current();
  if (s.compare) {
    app.setCompareEarly(earlyIdx);
    app.setCompareLate(lateIdx);
    app.state.compare.split = s.compare.split;
    app.state.compare.angle = 0; // 笔记记录的是竖直分割比例，恢复时回到竖直
    app.compare.applySplit();
  }
  app.map.stop();
  app.mapB?.stop();
  app.map.jumpTo(copy(s.view));
}

function rangeText(s) {
  const scope = s.mode === 'deeptime'
    ? `深时：${s.deepPeriod}${s.deepLifeEvent ? ` · 生命事件 ${s.deepLifeEvent}` : ''}`
    : s.compare ? `现代双期：${s.compare.early.d} / ${s.compare.late.d} · 分割 ${Math.round(s.compare.split * 100)}%`
      : `现代单期：${s.release.d}`;
  const context = s.activeTheater ? ` · 剧场 ${s.activeTheater}` : s.activeRoute
    ? ` · 航线 ${s.activeRoute}${s.follow ? ` · 第 ${s.follow.idx + 1} 站/段` : ''}${s.detailParent ? ` · 父站 ${s.detailParent.idx + 1}` : ''}` : '';
  return `${scope}${context}；中心 ${s.view.center.map(n => n.toFixed(4)).join(', ')}，缩放 ${s.view.zoom.toFixed(2)}，俯仰 ${s.view.pitch.toFixed(1)}°，方位 ${s.view.bearing.toFixed(1)}°`;
}
function collectProvenance(snapshot) {
  // Deep time currently shares context-card. Also accept a separately mounted deep-card, if supplied.
  const cards = snapshot.mode === 'deeptime' ? ['deep-card', 'context-card'] : ['context-card'];
  const card = cards.map(id => document.getElementById(id)).find(n => n && !n.classList.contains('hidden'));
  const sources = [], seen = new Set();
  card?.querySelectorAll('a[href]').forEach(a => {
    try {
      const url = new URL(a.href);
      if (!['http:', 'https:'].includes(url.protocol) || url.origin === location.origin || url.username || url.password || seen.has(url.href)) return;
      seen.add(url.href);
      sources.push({ label: a.textContent.trim() || url.href, url: url.href });
    } catch { /* An invalid card link is not evidence and is not copied. */ }
  });
  return freeze({
    contextTitle: card?.querySelector('.card-title')?.textContent.trim() || '当前视角',
    notice: observationNotice(snapshot),
    notes: [...(card?.querySelectorAll('.card-note, .deep-credit, .deep-card-texture-status') || [])].map(n => n.textContent.trim()).filter(Boolean),
    sources,
  });
}
function setHidden(node, hidden) {
  node.hidden = hidden;
  // Existing .btn display rules override the native hidden attribute without this shared utility.
  node.classList.toggle('hidden', hidden);
}
function download(content, filename, type = 'application/json;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = el('a', { href: url, download: filename });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function initNotebook(app) {
  if (app.notebook) return app.notebook;
  const panel = document.getElementById('panel-notebook');
  if (!panel) throw new Error('缺少 panel-notebook 容器');
  const store = createNotebookStore();
  let draft = null, editingId = null, busy = false, failedSave = false;
  const button = (label, className, handler, id) => el('button', { type: 'button', class: `btn ${className}`, text: label, id, onclick: handler });
  const status = el('p', { id: 'notebook-status', class: 'notebook-status', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  const storageStatus = el('p', { id: 'notebook-storage', class: 'notebook-storage card-note', role: 'alert' });
  const count = el('p', { class: 'notebook-count' });
  const list = el('div', { id: 'notebook-list', class: 'notebook-list', 'aria-label': '已保存的本地观测笔记' });
  const title = el('input', { id: 'notebook-title', name: 'title', type: 'text', maxlength: LIMIT.title, required: '', autocomplete: 'off' });
  const body = el('textarea', { id: 'notebook-text', name: 'text', maxlength: LIMIT.text, required: '', rows: 6 });
  const lengths = el('p', { id: 'notebook-lengths', class: 'notebook-lengths card-note' });
  const scope = el('p', { id: 'notebook-scope', class: 'notebook-scope card-note' });
  title.setAttribute('aria-describedby', 'notebook-lengths notebook-scope');
  body.setAttribute('aria-describedby', 'notebook-lengths notebook-scope');
  function message(value, error = false) {
    status.textContent = value;
    status.classList.toggle('notebook-error', error);
  }
  function openPanel() {
    document.querySelector('.sidebar-tab[data-panel="panel-notebook"]')?.click();
    const sidebar = document.getElementById('sidebar');
    if (sidebar?.classList.contains('collapsed')) document.getElementById('sidebar-toggle')?.click();
    sidebar?.classList.remove('collapsed');
  }
  function discardDraft() {
    return !draft || window.confirm('放弃当前尚未保存的草稿？已保存的记录不会删除。');
  }
  function renderLengths() { lengths.textContent = `标题 ${title.value.length}/80 · 正文 ${body.value.length}/2000`; }
  title.addEventListener('input', renderLengths);
  body.addEventListener('input', renderLengths);
  function showDraft(note, id = null) {
    draft = freeze(copy(note)); editingId = id; failedSave = false;
    title.value = note.title; body.value = note.text;
    scope.textContent = `已冻结范围（${new Date(note.createdAt).toLocaleString()}）：${rangeText(note.snapshot)}。此后浏览地图不会改变这条记录的范围。${note.provenance.notice}`;
    setHidden(form, false);
    renderLengths(); refresh(); title.focus();
  }
  function begin() {
    openPanel();
    if (busy || !discardDraft()) return false;
    try {
      const snapshot = captureSnapshot(app);
      const provenance = collectProvenance(snapshot);
      const id = globalThis.crypto?.randomUUID?.() || `note-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      showDraft({ id, title: provenance.contextTitle.slice(0, LIMIT.title), text: '', createdAt: new Date().toISOString(), snapshot, provenance });
      message('观察范围已冻结，请填写标题和正文后保存。草稿尚未持久化，关闭页面会丢失。');
      return true;
    } catch (error) { message(`无法记录当前观察：${error.message}`, true); return false; }
  }
  function draftRecord() {
    check(draft, '没有可保存的草稿');
    return validateNotebook({ version: 1, records: [{ ...draft, title: title.value, text: body.value }] }).records[0];
  }
  function setBusy(value) {
    busy = value; panel.setAttribute('aria-busy', String(value));
    title.readOnly = value; body.readOnly = value;
    refresh();
  }
  async function saveDraft(event) {
    event.preventDefault();
    if (busy || !draft || !form.reportValidity()) return;
    let note;
    try { note = draftRecord(); }
    catch (error) { message(error.message, true); return; }
    setBusy(true); message('正在保存到本浏览器…');
    await nextFrame();
    const original = editingId && store.state.records.find(n => n.id === editingId);
    const records = editingId ? store.state.records.map(n => n.id === editingId ? note : n) : [note, ...store.state.records];
    const result = editingId && (!original || JSON.stringify(original) !== JSON.stringify(draft))
      ? { ok: false, error: '原记录已在其它标签页更新或删除。请先导出此草稿，再取消并重新打开记录编辑，避免覆盖新内容。' }
      : store.save(records);
    if (result.ok) {
      draft = null; editingId = null; setHidden(form, true); failedSave = false;
      renderList(); message('保存成功，仅保存在本浏览器；建议下载 JSON 备份。');
    } else { failedSave = true; message(result.error, true); }
    setBusy(false);
    if (result.ok) recordButton.focus();
  }
  async function returnToObservation(note) {
    if (busy) return;
    setBusy(true); message('正在恢复观察范围…');
    try {
      await restoreSnapshot(app, note.snapshot);
      app.enterFocus?.();
      message('已返回记录时的观察范围；自动播放已暂停，测距已清除。');
      if (document.getElementById('toast')) toast('已恢复笔记的观察范围；个人文字不改变原始资料');
    } catch (error) { openPanel(); message(`恢复失败：${error.message}。笔记仍完整保留。`, true); }
    finally { setBusy(false); }
  }
  async function remove(note) {
    if (busy || !window.confirm(`只从本浏览器删除「${note.title}」？此操作不可撤销，建议先下载 JSON 备份。${draft?.id === note.id ? '此条正在编辑的草稿也会关闭。' : ''}`)) return;
    setBusy(true); message('正在删除本地记录…');
    await nextFrame();
    const result = store.save(store.state.records.filter(n => n.id !== note.id));
    if (result.ok) {
      if (draft?.id === note.id) { draft = null; editingId = null; setHidden(form, true); }
      renderList(); message('已从本浏览器删除此记录。');
    } else message(`删除失败，记录未移除。${result.error} 可重新点击删除重试。`, true);
    setBusy(false);
  }
  function exportJSON(draftOnly = false) {
    try {
      const records = draftOnly ? [draftRecord()] : store.state.records;
      const data = validateNotebook({ version: 1, records });
      download(JSON.stringify(data, null, 2), `earth-observations${draftOnly ? '-unsaved-draft' : ''}-${new Date().toISOString().slice(0, 10)}.json`);
      message(draftOnly ? '已发起未保存草稿 JSON 下载；这不代表本地保存成功。' : '已发起 JSON 下载，包含记录范围、原卡片说明和已记录的来源。');
    } catch (error) { message(`导出失败：${error.message}，请检查内容后重新尝试。`, true); }
  }
  const recordButton = button('记录当前视角', 'notebook-record btn-primary', begin, 'notebook-record');
  const exportButton = button('下载 JSON', 'notebook-export', () => exportJSON(), 'notebook-export');
  const rawButton = button('下载原始数据救援', 'notebook-export-raw', () => {
    try { download(store.state.raw, 'earth-notebook-raw-rescue.txt', 'text/plain;charset=utf-8'); message('已发起原始数据下载；内容未经修复或改写，本地数据未变更。'); }
    catch (error) { message(`原始数据导出失败：${error.message}，请重新尝试。`, true); }
  }, 'notebook-export-raw');
  const reloadButton = button('重新读取本地记录', 'notebook-reload', () => {
    if (busy) return;
    store.reload(); renderList(); refresh();
    message(store.state.error || '已重新读取本地记录，当前草稿和冻结范围不变。', store.state.locked);
  }, 'notebook-reload');
  const saveButton = el('button', { id: 'notebook-save', type: 'submit', class: 'btn btn-primary notebook-save', text: '保存笔记' });
  const cancelButton = button('取消', 'notebook-cancel', () => {
    if (busy || !discardDraft()) return;
    draft = null; editingId = null; failedSave = false; setHidden(form, true);
    message('已取消草稿，原有记录未更改。'); refresh(); recordButton.focus();
  }, 'notebook-cancel');
  const returnButton = button('返回观察', 'notebook-return', () => { if (draft) returnToObservation(draft); });
  const draftExport = button('导出草稿 JSON', 'notebook-export-draft', () => exportJSON(true), 'notebook-export-draft');
  const form = el('form', { id: 'notebook-editor', class: 'notebook-editor', 'aria-label': '编辑观测笔记' }, [
    scope, el('label', { for: 'notebook-title', text: '标题（必填，最多 80 字）' }), title,
    el('label', { for: 'notebook-text', text: '观察正文（必填，最多 2000 字）' }), body, lengths,
    el('div', { class: 'notebook-actions' }, [saveButton, cancelButton, returnButton, draftExport]),
  ]);
  setHidden(form, true);
  form.addEventListener('submit', saveDraft);
  // Global route shortcuts must not navigate the map while typing a note.
  form.addEventListener('keydown', event => event.stopPropagation());
  function refresh() {
    const state = store.state;
    storageStatus.textContent = state.error;
    setHidden(storageStatus, !state.error);
    count.textContent = `本地记录 ${state.records.length}/100${state.records.length >= LIMIT.records ? ' · 已达上限，请先导出并自行删除后再新增' : ''}`;
    setHidden(rawButton, !state.locked || state.raw === null);
    for (const b of panel.querySelectorAll('button')) b.disabled = busy;
    exportButton.disabled = busy || !state.records.length;
    saveButton.disabled = busy || state.locked;
    saveButton.textContent = busy ? '处理中…' : failedSave ? '重新尝试保存' : '保存笔记';
    panel.querySelectorAll('.notebook-delete').forEach(b => { b.disabled = busy || state.locked; });
    setHidden(draftExport, !draft);
  }
  function renderList() {
    list.replaceChildren();
    if (!store.state.records.length) list.appendChild(el('p', { class: 'notebook-empty card-note', text: store.state.locked
      ? '当前无法安全读取完整笔记，请查看存储提示；不会将损坏数据视为空库覆盖。'
      : '还没有观测笔记。选择一个地点、航线或深时时期，记录这次观察，也可直接记录当前视角。' }));
    for (const note of store.state.records) {
      const evidence = el('details', { class: 'notebook-provenance' }, [
        el('summary', { text: '记录范围、来源与说明' }),
        el('p', { class: 'notebook-scope card-note', text: rangeText(note.snapshot) }),
        el('p', { class: 'card-note', text: `原观察卡：${note.provenance.contextTitle}。以下内容记录于创建时，不替代原卡片。` }),
        ...note.provenance.notes.map(n => el('p', { class: 'card-note', text: n })),
        ...(note.provenance.sources.length ? note.provenance.sources.map(source => el('p', {}, [
          el('a', { href: source.url, target: '_blank', rel: 'noopener noreferrer', text: source.label }),
        ])) : [el('p', { class: 'card-note', text: '本次未记录到来源链接；请返回原观察卡核对，不自动生成来源。' })]),
      ]);
      list.appendChild(el('article', { class: 'notebook-entry', 'data-notebook-id': note.id }, [
        el('h3', { class: 'notebook-entry-title', text: note.title }),
        el('time', { class: 'notebook-date', datetime: note.createdAt, text: new Date(note.createdAt).toLocaleString() }),
        el('p', { class: 'notebook-body', text: note.text, style: 'white-space:pre-wrap;overflow-wrap:anywhere' }),
        el('p', { class: 'notebook-notice card-note', text: note.provenance.notice }), evidence,
        el('div', { class: 'notebook-actions' }, [
          button('返回观察', 'notebook-return', () => returnToObservation(note)),
          button('编辑', 'notebook-edit', () => { if (!busy && discardDraft()) { showDraft(note, note.id); message('编辑文字不会改变原记录的创建时间、观察范围和来源。'); } }),
          button('删除', 'notebook-delete', () => remove(note)),
        ]),
      ]));
    }
  }
  panel.replaceChildren(
    el('header', { class: 'notebook-header' }, [el('h2', { text: '观测笔记' }),
      el('p', { class: 'notebook-privacy card-note', text: '仅保存在当前浏览器与站点的 localStorage，不上传云端。清除站点数据、更换浏览器或设备后不会保留；请下载 JSON 自行备份。草稿关闭页面即丢失。' })]),
    recordButton, count, storageStatus,
    el('div', { class: 'notebook-actions' }, [exportButton, rawButton, reloadButton]), status, form, list,
  );
  renderList(); refresh();
  function addCardAction(card) {
    if (!card.querySelector('.card-title') || card.querySelector('.notebook-card-record')) return;
    card.appendChild(button('记录这次观察', 'notebook-card-record', begin));
  }
  const observers = [];
  for (const id of ['context-card', 'deep-card']) {
    const card = document.getElementById(id);
    if (!card) continue;
    addCardAction(card);
    // Only direct children: our own append causes one no-op callback, never a mutation loop.
    const observer = new MutationObserver(() => addCardAction(card));
    observer.observe(card, { childList: true }); observers.push(observer);
  }
  const onStorage = event => {
    if (event.key !== NOTEBOOK_KEY && event.key !== null) return;
    store.reload(); renderList(); refresh();
    message(store.state.error || '本地笔记已在其它标签页更改；列表已更新，当前草稿及冻结范围保留。', store.state.locked);
  };
  window.addEventListener('storage', onStorage);
  app.recordObservation = begin;
  app.notebook = { destroy() {
    observers.forEach(observer => observer.disconnect()); window.removeEventListener('storage', onStorage);
    document.querySelectorAll('.notebook-card-record').forEach(node => node.remove());
    restoreSessions.set(app, {});
    panel.replaceChildren();
    delete app.recordObservation; delete app.notebook;
  } };
  return app.notebook;
}
