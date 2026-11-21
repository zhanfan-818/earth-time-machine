import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import * as deep from '../src/deeptime-data.js';
import * as textures from '../src/deeptime-textures.js';
const root = new URL('../', import.meta.url);
const json = async p => JSON.parse(await readFile(new URL(p, root), 'utf8'));
const before = await json('.verify/content-baseline.json');
const current = { ...deep, ...textures };
for (const name of ['releases', 'theaters', 'routes', 'gazetteer']) current[name] = await json(`src/data/${name}.json`);
const textChanges = [];
function retained(a, b, path = '') {
  assert.notEqual(b, undefined, `missing ${path}`);
  if (Array.isArray(a)) {
    assert.ok(Array.isArray(b), path); assert.equal(b.length, a.length, path);
    a.forEach((v, i) => retained(v, b[i], `${path}[${i}]`));
  } else if (a && typeof a === 'object') {
    for (const [k, v] of Object.entries(a)) retained(v, b[k], `${path}.${k}`);
  } else if (typeof a !== 'string' || /\.(id|n|d|name|nameEn|en|era|period|kind|img|credit|url|art|verifiedAt|color|grade)$/.test(path)) {
    assert.deepEqual(b, a, path);
  } else {
    assert.equal(typeof b, 'string', path); assert.ok(b.length >= Math.min(1, a.length), path);
    if (a !== b) textChanges.push(path);
  }
}
test('原条目顺序、字段、ID、数值、坐标、图片与署名全部保留', () => {
  for (const [name, data] of Object.entries(before)) retained(data, current[name], name);
  console.log('审慎改写原文本字段', textChanges.length, textChanges.join(', '));
});
test('198发布版本与89地名及别名内容逐字保留', () => {
  assert.deepEqual(current.releases, before.releases);
  assert.deepEqual(current.gazetteer, before.gazetteer);
});
test('31个原始公开资产完整且SHA256未改变', async () => {
  const manifest = await json('.verify/baseline-manifest.json');
  const assets = manifest.files.filter(f => f.path.startsWith('public/'));
  assert.equal(assets.length, 31);
  for (const asset of assets) {
    const data = await readFile(new URL(asset.path, root));
    assert.equal(createHash('sha256').update(data).digest('hex'), asset.sha256, asset.path);
  }
});
test('105组学习层与90个提问完整且无同字段重复模板', () => {
  const routes = current.routes.routes, stops = routes.flatMap(r => r.stops), chapters = stops.flatMap(s => s.chapters || []);
  const units = [...current.theaters.theaters, ...routes, ...stops, ...chapters, ...deep.PERIODS];
  assert.equal(units.length, 105);
  for (const key of ['observe', 'evidence', 'caution', 'question']) {
    const values = units.map(u => u.learning?.[key]);
    for (const value of values) assert.ok(typeof value === 'string' && value.trim().length > 12);
    assert.equal(new Set(values).size, values.length, key);
  }
  const questioned = [...deep.PERIODS.flatMap(p => p.life), ...deep.PERIODS.flatMap(p => p.events), ...deep.LIFE_EVENTS];
  assert.equal(questioned.length, 90);
  questioned.forEach(q => assert.ok(q.question?.length > 12, q.name || q.title));
  assert.equal(stops.length, 45); assert.equal(chapters.length, 27);
});
test('8条公开来源具有查阅日期与明确支持范围', async () => {
  const sources = await json('src/data/sources.json');
  const entries = ['imagery', 'chronology', 'evolution', 'paleogeography'].flatMap(k => sources[k]);
  assert.equal(entries.length, 8);
  assert.equal(new Set(entries.map(s => s.url)).size, 8);
  entries.forEach(s => { assert.equal(new URL(s.url).protocol, 'https:'); assert.equal(s.accessedAt, '2026-11-20'); assert.ok(s.scope.length > 30); });
  assert.match(textures.TEXTURES.find(t => t.ma === 0).note, /非|不是/);
  assert.match(deep.LIFE_EVENTS.find(e => e.id === 'birds').desc, /翼龙/);
});
