import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

import { matchInternalSources, internalEvidenceFor } from '../functions/internal-evidence.js';
import { INTERNAL_SOURCES } from '../functions/internal-evidence-data.js';

// functions/internal-evidence.js exposes MAX_ITEMS = 3 and ALIAS_MIN = 2; the
// generator derives 12 theater entries + 6 传奇航线 route entries. Every
// expected literal below is copied from the source files.

test('internal-evidence-data exposes 18 curated entries (12 theaters + 6 routes)', () => {
  assert.equal(INTERNAL_SOURCES.length, 18);
  const routes = INTERNAL_SOURCES.filter(entry => entry.topic === '传奇航线');
  const theaters = INTERNAL_SOURCES.filter(entry => entry.topic !== '传奇航线');
  assert.equal(routes.length, 6);
  assert.equal(theaters.length, 12);
  assert.deepEqual(INTERNAL_SOURCES.map(entry => entry.id), [
    'aral', 'hkzm', 'shenzhen', 'pudong', 'palm', 'amazon', 'upsala', 'vegas',
    'tengger', 'daxing', 'coal', 'antakya', 'long-march', 'zheng-he', 'silk-road',
    'magellan', 'titanic', 'columbus',
  ]);
  for (const entry of INTERNAL_SOURCES) {
    assert.ok(typeof entry.id === 'string' && entry.id);
    assert.ok(typeof entry.title === 'string' && entry.title);
    assert.ok(typeof entry.narrative === 'string' && entry.narrative);
    assert.ok(typeof entry.topic === 'string' && entry.topic);
    assert.ok(Array.isArray(entry.aliases) && entry.aliases.length >= 1);
    // Every stored alias survives the ALIAS_MIN = 2 normalization gate.
    assert.ok(entry.aliases.every(alias => alias.normalize('NFKC').toLowerCase().replace(/\s+/g, '').length >= 2));
  }
});

test('matchInternalSources normalizes case/width/space and matches aliases in both directions', () => {
  assert.deepEqual(matchInternalSources('深圳').map(entry => entry.id), ['shenzhen']);
  assert.deepEqual(matchInternalSources('  ARAL　Sea ').map(entry => entry.id), ['aral']);
  assert.deepEqual(matchInternalSources('咸海干涸').map(entry => entry.id), ['aral']);
  // value.includes(needle): the 4-char alias 前海扩张 contains the 2-char needle 前海.
  assert.deepEqual(matchInternalSources('前海').map(entry => entry.id), ['shenzhen']);
  assert.deepEqual(matchInternalSources('Long March 长征').map(entry => entry.id), ['long-march']);
});

test('matchInternalSources requires the two-character minimum and returns nothing otherwise', () => {
  for (const place of ['', '   ', '深', 'a', undefined, null]) {
    assert.deepEqual(matchInternalSources(place), [], `place ${String(place)}`);
  }
  assert.deepEqual(matchInternalSources('不存在的冷门地点'), []);
});

test('matchInternalSources caps results at three entries in data order', () => {
  const matches = matchInternalSources('咸海干涸港珠澳大桥深圳上海浦东');
  assert.equal(matches.length, 3);
  assert.deepEqual(matches.map(entry => entry.id), ['aral', 'hkzm', 'shenzhen']);
});

test('internalEvidenceFor yields history items with the fixed in-app fields', () => {
  const items = internalEvidenceFor('深圳');
  assert.equal(items.length, 1);
  const [item] = items;
  const source = INTERNAL_SOURCES.find(entry => entry.id === 'shenzhen');
  assert.equal(item.id, 'internal:shenzhen');
  assert.equal(item.type, 'history');
  assert.equal(item.title, source.title);
  assert.equal(item.description, `${source.topic}：${source.narrative}`.slice(0, 700));
  assert.equal(item.date, '');
  assert.equal(item.datePrecision, 'unknown');
  assert.equal(item.dateNote, '站内精选资料不提供发表日期');
  assert.equal(item.url, '');
  assert.equal(item.source, '站内精选资料');
});

test('internalEvidenceFor is an anti-fabrication gate: an unmatched place returns zero items', () => {
  assert.deepEqual(internalEvidenceFor(''), []);
  assert.deepEqual(internalEvidenceFor('没有站内资料的火星'), []);
  assert.equal(internalEvidenceFor('火星基地').length, 0);
});

test('the committed internal-evidence data file matches its generator (drift guard)', () => {
  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  const dataFile = join(repoRoot, 'functions', 'internal-evidence-data.js');
  const generator = join(repoRoot, 'scripts', 'build-internal-evidence.mjs');
  const original = readFileSync(dataFile);
  try {
    const run = spawnSync(process.execPath, [generator], { cwd: repoRoot, encoding: 'utf8' });
    assert.equal(run.status, 0, `generator exited ${run.status}: ${run.stderr || run.error}`);
    const regenerated = readFileSync(dataFile);
    if (!original.equals(regenerated)) {
      writeFileSync(dataFile, original);
      assert.fail(
        'functions/internal-evidence-data.js drifted from its generator. '
        + 'Re-run `node scripts/build-internal-evidence.mjs` and commit the regenerated file.',
      );
    }
  } catch (error) {
    writeFileSync(dataFile, original);
    throw error;
  }
  assert.equal(readFileSync(dataFile).equals(original), true, 'the working tree must be left untouched');
});
