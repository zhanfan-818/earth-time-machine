import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NOTEBOOK_KEY, captureSnapshot, createNotebookStore, validateNotebook,
  restoreSnapshot, observationNotice,
} from '../src/notebook.js';

const releases = [{ n: 10, d: '2014-02-20' }, { n: 4230, d: '2014-03-26' }, { n: 43291, d: '2026-10-29' }];
function appFixture() {
  return {
    releases,
    state: { mode: 'explore', releaseIdx: 1, compare: { earlyIdx: 0, lateIdx: 2, split: 0.37 }, activeTheater: null, activeRoute: null, follow: null, detailParent: null, deepPeriod: null, deepLifeEvent: null },
    map: { getCenter: () => ({ lng: 121.5, lat: 31.2 }), getZoom: () => 7.5, getPitch: () => 30, getBearing: () => -25 },
  };
}
function record(id = 'note-1') {
  const snapshot = captureSnapshot(appFixture());
  return { id, title: '观察海岸', text: '沿岸出现了哪些变化？', createdAt: '2026-11-20T10:00:00.000Z', snapshot,
    provenance: { contextTitle: '当前视角', notice: observationNotice(snapshot), notes: [], sources: [] } };
}
function memoryStorage(raw = null) {
  return { raw, writes: 0, denyRead: false, denyWrite: false,
    getItem(key) { assert.equal(key, NOTEBOOK_KEY); if (this.denyRead) throw new Error('blocked'); return this.raw; },
    setItem(key, value) { assert.equal(key, NOTEBOOK_KEY); if (this.denyWrite) throw new Error('quota'); this.writes++; this.raw = value; },
  };
}
const envelope = records => JSON.stringify({ version: 1, records });

test('首次打开为空，读取不会自动写入或创建存储', () => {
  const storage = memoryStorage();
  const store = createNotebookStore(() => storage);
  assert.equal(store.state.status, 'empty');
  assert.deepEqual(store.state.records, []);
  assert.equal(storage.writes, 0);
});

test('版本 1 保存、重载和删除保留完整说明与来源', () => {
  const storage = memoryStorage();
  const store = createNotebookStore(() => storage);
  const note = record();
  note.provenance.sources = [{ label: '原卡片来源', url: 'https://example.org/existing-source' }];
  assert.equal(store.save([note]).ok, true);
  const reloaded = createNotebookStore(() => storage);
  assert.deepEqual(reloaded.state.records, [note]);
  assert.equal(JSON.parse(storage.raw).version, 1);
  assert.equal(reloaded.save([]).ok, true);
  assert.equal(createNotebookStore(() => storage).state.status, 'empty');
});

test('损坏、空字符串、未知版本和错误结构只读锁定并保留原始救援数据', () => {
  for (const raw of ['{broken', '', 'null', '{"version":2,"records":[]}', '{"version":1,"records":{}}', envelope([{ title: '缺少字段' }])]) {
    const storage = memoryStorage(raw);
    const store = createNotebookStore(() => storage);
    assert.equal(store.state.status, 'corrupt');
    assert.equal(store.state.raw, raw);
    assert.equal(store.save([record()]).ok, false);
    assert.equal(storage.raw, raw);
    assert.equal(storage.writes, 0);
  }
});

test('读取权限被拒绝不会当作空库，重新读取恢复后才允许写入', () => {
  const storage = memoryStorage(envelope([record()]));
  storage.denyRead = true;
  const store = createNotebookStore(() => storage);
  assert.equal(store.state.status, 'unavailable');
  assert.equal(store.save([]).ok, false);
  assert.equal(storage.writes, 0);
  storage.denyRead = false;
  store.reload();
  assert.equal(store.state.status, 'ready');
  assert.equal(store.state.records.length, 1);
  const getterDenied = createNotebookStore(() => { throw new Error('SecurityError'); });
  assert.equal(getterDenied.state.status, 'unavailable');
});

test('写入失败保留原记录与候选草稿，允许用户重试且不会伪报成功', () => {
  const first = record();
  const second = record('note-2');
  const storage = memoryStorage(envelope([first]));
  const store = createNotebookStore(() => storage);
  storage.denyWrite = true;
  assert.equal(store.save([second, first]).ok, false);
  assert.equal(store.state.status, 'write-error');
  assert.deepEqual(store.state.records, [first]);
  assert.deepEqual(JSON.parse(storage.raw).records, [first]);
  storage.denyWrite = false;
  assert.equal(store.save([second, first]).ok, true);
  assert.equal(store.state.records.length, 2);
});

test('其它标签页修改存储时拒绝覆盖，重读后显式重试', () => {
  const storage = memoryStorage(envelope([record()]));
  const store = createNotebookStore(() => storage);
  storage.raw = envelope([record('other-tab')]);
  assert.equal(store.save([record('new')]).ok, false);
  assert.equal(store.state.status, 'conflict');
  assert.equal(storage.writes, 0);
  store.reload();
  assert.equal(store.state.records[0].id, 'other-tab');
});

test('100 条、80 字标题和 2000 字正文允许边界，超限及空白拒绝而非截断淘汰', () => {
  const storage = memoryStorage();
  const store = createNotebookStore(() => storage);
  const notes = Array.from({ length: 100 }, (_, i) => ({ ...record(`n-${i}`), title: '观'.repeat(80), text: '察'.repeat(2000) }));
  assert.equal(store.save(notes).ok, true);
  const saved = storage.raw;
  for (const invalid of [[...notes, record('n-101')], [{ ...record(), title: '观'.repeat(81) }], [{ ...record(), text: '察'.repeat(2001) }], [{ ...record(), title: '  ' }], [{ ...record(), text: '\n ' }]]) {
    assert.equal(store.save(invalid).ok, false);
    assert.equal(storage.raw, saved);
    assert.equal(store.state.records.length, 100);
  }
});

test('XSS 字符串按纯文本无损存储；来源拒绝 javascript URL', () => {
  const storage = memoryStorage();
  const store = createNotebookStore(() => storage);
  const note = { ...record(), title: '<img src=x onerror=alert(1)>', text: '<script>alert(1)</script>\n& " \' <b>观察</b>' };
  assert.equal(store.save([note]).ok, true);
  assert.deepEqual(createNotebookStore(() => storage).state.records, [note]);
  note.provenance.sources = [{ label: '恶意链接', url: 'javascript:alert(1)' }];
  assert.equal(store.save([note]).ok, false);
});

test('存储边界拒绝非法相机、日期、重复 ID、时相和矛盾的跟随上下文', () => {
  const original = record();
  const badSnapshots = [
    { ...original.snapshot, view: { ...original.snapshot.view, zoom: Infinity } },
    { ...original.snapshot, view: { ...original.snapshot.view, center: [0, 91] } },
    { ...original.snapshot, mode: 'compare', compare: { early: releases[0], late: releases[2], split: 1.1 } },
    { ...original.snapshot, activeRoute: 'r', follow: { routeId: 'old', idx: 0 } },
    { ...original.snapshot, deepPeriod: 'jurassic' },
  ];
  for (const snapshot of badSnapshots) assert.throws(() => validateNotebook({ version: 1, records: [{ ...original, snapshot }] }));
  assert.throws(() => validateNotebook({ version: 1, records: [{ ...original, createdAt: 'not a date' }] }));
  assert.throws(() => validateNotebook({ version: 1, records: [original, original] }));
});

test('开始草稿即深拷贝冻结相机和准确两期，随后导航不会改变草稿', () => {
  const app = appFixture();
  app.state.mode = 'compare';
  app.state.activeRoute = 'route#c1';
  app.state.follow = { routeId: 'route#c1', idx: 2 };
  app.state.detailParent = { routeId: 'route', idx: 1 };
  const snapshot = captureSnapshot(app);
  assert.deepEqual(snapshot.compare, { early: releases[0], late: releases[2], split: 0.37 });
  assert.deepEqual(snapshot.detailParent, { routeId: 'route', idx: 1 });
  app.state.follow.idx = 0;
  app.state.detailParent.idx = 5;
  app.state.compare.split = 0.9;
  assert.equal(snapshot.follow.idx, 2);
  assert.equal(snapshot.compare.split, 0.37);
  assert.equal(snapshot.detailParent.idx, 1);
  assert.ok(Object.isFrozen(snapshot.view.center));
  assert.throws(() => { snapshot.follow.idx = 9; }, TypeError);
});

test('现代清除旧深时状态；孤立跟随和错误细读父站不会进入记录', () => {
  const app = appFixture();
  Object.assign(app.state, { deepPeriod: 'jurassic', deepLifeEvent: 'birds', activeRoute: 'route', follow: { routeId: 'old', idx: 3 }, detailParent: { routeId: 'old', idx: 1 } });
  const snapshot = captureSnapshot(app);
  assert.equal(snapshot.deepPeriod, null);
  assert.equal(snapshot.deepLifeEvent, null);
  assert.equal(snapshot.follow, null);
  assert.equal(snapshot.detailParent, null);
});

test('深时保留时期及生命事件，排除现代时相和旧剧场航线', () => {
  const app = appFixture();
  Object.assign(app.state, { mode: 'deeptime', deepPeriod: 'jurassic', deepLifeEvent: 'birds', activeTheater: 'old', activeRoute: 'route', follow: { routeId: 'route', idx: 1 } });
  const snapshot = captureSnapshot(app);
  assert.equal(snapshot.deepPeriod, 'jurassic');
  assert.equal(snapshot.deepLifeEvent, 'birds');
  assert.equal(snapshot.release, null);
  assert.equal(snapshot.compare, null);
  assert.equal(snapshot.activeTheater, null);
  assert.equal(snapshot.activeRoute, null);
  assert.equal(snapshot.follow, null);
  assert.match(observationNotice(snapshot), /AI.*复原示意/);
  assert.match(observationNotice(captureSnapshot(appFixture())), /发布日期.*不是拍摄/);
});

function restoreFixture() {
  const app = appFixture();
  const calls = [];
  const frame = async () => { calls.push('frame'); };
  app.map.stop = () => calls.push('stop');
  app.map.jumpTo = view => calls.push(['camera', view]);
  app.clearRouteState = () => { calls.push('clearRoute'); app.state.follow = app.state.activeRoute = app.state.detailParent = null; };
  app.clearContext = () => { calls.push('clearContext'); app.state.activeTheater = null; };
  app.setMeasure = on => calls.push(['measure', on]);
  app.timeline = { stopPlay: () => calls.push('stopTimeline') };
  app.exitDeepTime = () => { calls.push('exitDeep'); app.state.mode = 'explore'; };
  app.exitCompare = () => { calls.push('exitCompare'); app.state.mode = 'explore'; };
  app.enterCompare = pair => { calls.push(['compare', pair]); app.state.mode = 'compare'; Object.assign(app.state.compare, pair); };
  app.setRelease = idx => { calls.push(['release', idx]); app.state.releaseIdx = idx; };
  app.setCompareEarly = idx => { calls.push(['early', idx]); app.state.compare.earlyIdx = idx; };
  app.setCompareLate = idx => { calls.push(['late', idx]); app.state.compare.lateIdx = idx; };
  app.compare = { applySplit: () => calls.push(['split', app.state.compare.split]) };
  app.theaters = [{ id: 'coast' }];
  app.routes = [{ id: 'route', stops: [{}, { chapters: [{}, {}, {}] }] }];
  app.showTheater = id => { calls.push(['theater', id]); app.state.activeTheater = id; app.state.mode = 'compare'; };
  app.showRoute = id => { calls.push(['route', id]); app.state.activeRoute = id; app.state.detailParent = null; };
  app.startFollow = (id, idx) => { calls.push(['follow', id, idx, app.state.detailParent]); app.state.activeRoute = id; app.state.follow = { routeId: id, idx }; };
  app.enterDetail = (id, idx) => { calls.push(['detail', id, idx]); app.state.detailParent = { routeId: id, idx }; app.startFollow(`${id}#c${idx}`, 0); };
  app.gotoPlace = value => calls.push(['place', value]);
  app.gotoPeriod = id => { calls.push(['period', id]); app.state.mode = 'deeptime'; app.state.deepPeriod = id; };
  app.gotoLifeEvent = id => { calls.push(['life', id]); app.state.deepLifeEvent = id; };
  return { app, calls, frame };
}

test('恢复先退出深时和清旧上下文，再进原剧场，下一帧覆盖准确双期及相机', async () => {
  const source = appFixture();
  source.state.mode = 'compare'; source.state.activeTheater = 'coast';
  const snapshot = captureSnapshot(source);
  const { app, calls, frame } = restoreFixture();
  app.state.mode = 'deeptime'; app.state.deepPeriod = 'jurassic';
  await restoreSnapshot(app, snapshot, frame);
  assert.ok(calls.indexOf('exitDeep') < calls.findIndex(c => c[0] === 'theater'));
  assert.ok(calls.findIndex(c => c[0] === 'theater') < calls.indexOf('frame'));
  assert.ok(calls.indexOf('frame') < calls.findIndex(c => c[0] === 'early'));
  assert.equal(app.state.compare.earlyIdx, 0);
  assert.equal(app.state.compare.lateIdx, 2);
  assert.equal(app.state.compare.split, 0.37);
  assert.equal(app.state.deepPeriod, null);
  assert.deepEqual(calls.at(-1), ['camera', snapshot.view]);
});

test('恢复细读子路线保持父站和停靠索引，单期不会被入口默认双期覆盖', async () => {
  const source = appFixture();
  Object.assign(source.state, { activeRoute: 'route#c1', follow: { routeId: 'route#c1', idx: 2 }, detailParent: { routeId: 'route', idx: 1 } });
  const snapshot = captureSnapshot(source);
  const { app, calls, frame } = restoreFixture();
  await restoreSnapshot(app, snapshot, frame);
  assert.ok(calls.some(c => c[0] === 'detail' && c[1] === 'route' && c[2] === 1));
  assert.ok(calls.findIndex(c => c[0] === 'detail') < calls.findIndex(c => c[0] === 'follow' && c[2] === 2));
  assert.ok(calls.some(c => c[0] === 'follow' && c[1] === 'route#c1' && c[2] === 2 && c[3].routeId === 'route'));
  assert.equal(app.state.mode, 'explore');
  assert.equal(app.state.releaseIdx, 1);
  assert.deepEqual(app.state.detailParent, { routeId: 'route', idx: 1 });
  assert.deepEqual(calls.at(-1), ['camera', snapshot.view]);
});

test('恢复先走深时原入口和生命事件，现代状态不残留', async () => {
  const source = appFixture();
  Object.assign(source.state, { mode: 'deeptime', deepPeriod: 'jurassic', deepLifeEvent: 'birds' });
  const snapshot = captureSnapshot(source);
  const { app, calls, frame } = restoreFixture();
  app.state.activeTheater = 'coast';
  await restoreSnapshot(app, snapshot, frame);
  assert.ok(calls.findIndex(c => c[0] === 'period') < calls.findIndex(c => c[0] === 'life'));
  assert.equal(app.state.activeTheater, null);
  assert.equal(app.state.follow, null);
  assert.deepEqual(calls.at(-1), ['camera', snapshot.view]);
});

test('绕球经度恢复先归一化地名入口，再恢复原始相机', async () => {
  const snapshot = captureSnapshot(appFixture());
  const input = { ...snapshot, view: { ...snapshot.view, center: [730, 20] } };
  const { app, calls, frame } = restoreFixture();
  await restoreSnapshot(app, input, frame);
  assert.deepEqual(calls.find(c => c[0] === 'place')[1].coords, [10, 20]);
  assert.deepEqual(calls.at(-1), ['camera', input.view]);
});

test('恢复间隙用户转到另一上下文，不把旧记录的相机写回新场景', async () => {
  const snapshot = captureSnapshot(appFixture());
  const { app, calls } = restoreFixture();
  const frame = async () => { app.state.activeTheater = 'user-selected'; };
  await assert.rejects(() => restoreSnapshot(app, snapshot, frame), /取消|上下文/);
  assert.equal(calls.some(c => c[0] === 'camera'), false);
});

test('恢复按发布 ID 而不是易变数组位置定位；缺失版本或路线拒绝跳转', async () => {
  const snapshot = captureSnapshot(appFixture());
  const { app, calls, frame } = restoreFixture();
  app.releases = [...releases].reverse();
  await restoreSnapshot(app, snapshot, frame);
  assert.equal(app.releases[app.state.releaseIdx].n, snapshot.release.n);
  app.releases = [];
  calls.length = 0;
  await assert.rejects(() => restoreSnapshot(app, snapshot, frame));
  assert.equal(calls.length, 0);
  app.releases = releases;
  await assert.rejects(() => restoreSnapshot(app, { ...snapshot, activeRoute: 'missing' }, frame));
  assert.equal(calls.length, 0);
});
