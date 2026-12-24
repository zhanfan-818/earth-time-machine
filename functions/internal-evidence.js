import { INTERNAL_SOURCES } from './internal-evidence-data.js';

const MAX_ITEMS = 3;
const CJK_MIN = 2;
// A single Latin word shorter than this, or one of the geography words below,
// names nothing: 郑和下西洋 hands out the token "he", which sits inside
// "chengdu", and every second city has a "palm", "spring" or "glacier" in it.
const LATIN_MIN = 4;
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff]/;
const TOKEN_SPLIT = /[^a-z0-9]+/;

export const GENERIC_WORDS = new Set([
  'the', 'and', 'of', 'old', 'new', 'first', 'main', 'central', 'north', 'south', 'east', 'west',
  'long', 'short', 'great', 'grand', 'royal', 'imperial', 'ancient', 'modern', 'upper', 'lower',
  'sea', 'ocean', 'lake', 'river', 'bay', 'gulf', 'canal', 'strait', 'water', 'waterfall', 'falls',
  'spring', 'springs', 'island', 'islands', 'peninsula', 'coast', 'beach', 'shore', 'bank', 'side',
  'valley', 'hill', 'mount', 'mountain', 'peak', 'cliff', 'canyon', 'delta', 'basin', 'ridge',
  'desert', 'forest', 'woods', 'grassland', 'glacier', 'wetland', 'plain', 'plains', 'plateau',
  'city', 'town', 'village', 'county', 'district', 'province', 'state', 'port', 'harbour', 'haven',
  'bridge', 'road', 'street', 'avenue', 'square', 'park', 'garden', 'tower', 'hall', 'house',
  'court', 'station', 'airport', 'aerodrome', 'dam', 'mine', 'well', 'works', 'plant', 'site',
  'view', 'line', 'route', 'path', 'way', 'journey', 'travel', 'voyage', 'voyages', 'trip',
  'wind', 'solar', 'coal', 'oil', 'gas', 'stone', 'gold', 'silver', 'iron', 'salt', 'palm',
  'earthquake', 'flood', 'drought', 'deforestation', 'circumnavigation', 'expansion', 'reform',
  'march', 'trade', 'company', 'group', 'institute', 'university', 'college', 'school',
]);

function normalize(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, '').trim();
}

function tokensOf(value) {
  // Not normalize(): that helper glues words on purpose for CJK containment,
  // which would turn "Aral Sea" into a single unmatchable token.
  return String(value ?? '').normalize('NFKC').toLowerCase().split(TOKEN_SPLIT).filter(Boolean);
}

// A Latin alias is a name only when it is either a distinctive single word or a
// phrase; one generic word plus a length rule is not enough, because "long" and
// "march" are both ordinary English words even where "Long March" is a name.
function aliasTokens(alias) {
  const raw = tokensOf(alias);
  if (raw.length > 1) return raw;
  const only = raw.filter(token => !GENERIC_WORDS.has(token) && !/^\d+$/.test(token));
  return only.length === 1 && only[0].length >= LATIN_MIN ? only : [];
}

export function isMatchableAlias(alias) {
  const value = normalize(alias);
  if (CJK.test(value)) return value.length >= CJK_MIN;
  return aliasTokens(alias).length > 0;
}

function covers(needed, available) {
  if (!needed.length) return false;
  const rest = new Set(available);
  return needed.every(token => rest.has(token));
}

function matchesPlace(place, alias) {
  const needle = normalize(place);
  const value = normalize(alias);
  // Chinese carries no word boundaries, so a place that names the entry, or an
  // entry that names the place, is the whole test.
  if (CJK.test(needle) || CJK.test(value)) {
    return needle.length >= CJK_MIN && value.length >= CJK_MIN
      && (needle.includes(value) || value.includes(needle));
  }
  const needed = aliasTokens(alias);
  // One-way on purpose: the alias has to be contained in the queried name, never
  // the other way round, or the bare word "March" would claim 长征.
  return needed.length > 0 && covers(needed, tokensOf(place));
}

// Only a real name match counts. Deliberately no "always return something":
// a place the site has no editorial content about must fail honestly rather
// than get an AI summary of unrelated archive metadata.
export function matchInternalSources(place) {
  const needle = normalize(place);
  if (needle.length < CJK_MIN) return [];
  return INTERNAL_SOURCES.filter(entry => entry.aliases.some(
    alias => isMatchableAlias(alias) && matchesPlace(place, alias),
  )).slice(0, MAX_ITEMS);
}

export function internalEvidenceFor(place) {
  return matchInternalSources(place).map(entry => ({
    id: `internal:${entry.id}`,
    type: 'history',
    title: entry.title,
    description: `${entry.topic}：${entry.narrative}`.slice(0, 700),
    date: '',
    datePrecision: 'unknown',
    dateNote: '站内精选资料不提供发表日期',
    url: '',
    source: '站内精选资料',
  }));
}
