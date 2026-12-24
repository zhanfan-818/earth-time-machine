// Public evidence search uses only fixed, free public API endpoints; result
// URLs are returned as links and are never used as proxy targets.
const WIKIPEDIA_API = 'https://zh.wikipedia.org/w/api.php';
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const GDELT_API = 'https://api.gdeltproject.org/api/v2/doc/doc';
const OPENALEX_API = 'https://api.openalex.org/works';
// DOAJ and Crossref are only used by the browser-direct stage: the mainland
// edge runtime cannot reach them either, but a browser inside China can, and
// OpenAlex alone now frequently answers 429 to anonymous full-text search.
const DOAJ_SEARCH_API = 'https://doaj.org/api/search/articles/';
const CROSSREF_API = 'https://api.crossref.org/works';
const RECENT_WINDOW_DAYS = 92;
const GDELT_MIN_DAY = '2017-01-01';
const MAX_ITEMS = 18;
const MAX_UPSTREAM_BYTES = 512 * 1024;
const SEARCH_DEADLINE_MS = 12_000;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 100;
const MAX_REDIRECTS = 5;
const MAX_CLEAN_TEXT_INPUT = 16 * 1024;
const OPENALEX_ABSTRACT_MAX_POSITIONS = 4096;
const OPENALEX_ABSTRACT_MAX_OPERATIONS = 16_384;
const OPENALEX_ABSTRACT_MAX_WORD = 80;
const CLIENT_EVIDENCE_MAX = 6;
const CLIENT_EVIDENCE_DESCRIPTION_MAX = 400;

const UPSTREAMS = Object.freeze([
  Object.freeze({ protocol: 'https:', hostname: 'zh.wikipedia.org', port: '', pathname: '/w/api.php' }),
  Object.freeze({ protocol: 'https:', hostname: 'commons.wikimedia.org', port: '', pathname: '/w/api.php' }),
  Object.freeze({ protocol: 'https:', hostname: 'api.gdeltproject.org', port: '', pathname: '/api/v2/doc/doc' }),
  Object.freeze({ protocol: 'https:', hostname: 'api.openalex.org', port: '', pathname: '/works' }),
  // DOAJ carries the query in the path, so it is the one prefix-matched entry.
  Object.freeze({ protocol: 'https:', hostname: 'doaj.org', port: '', pathnamePrefix: '/api/search/articles/' }),
  Object.freeze({ protocol: 'https:', hostname: 'api.crossref.org', port: '', pathname: '/works' }),
]);

class BodyLimitError extends Error {}
const cache = new Map();

function validDay(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function normalizeText(value) {
  return typeof value === 'string' ? value.normalize('NFKC').replace(/\s+/g, ' ').trim() : '';
}

export function normalizeSearchInput(body) {
  const place = normalizeText(body?.place);
  const keyword = normalizeText(body?.keyword);
  if (!place || place.length > 80 || /[\x00-\x1f\x7f]/.test(place)) throw new Error('invalid_place');
  if (keyword.length > 80 || /[\x00-\x1f\x7f]/.test(keyword)) throw new Error('invalid_keyword');
  let start = typeof body?.start === 'string' && body.start ? body.start : '';
  let end = typeof body?.end === 'string' && body.end ? body.end : '';
  if ((start && !validDay(start)) || (end && !validDay(end))) throw new Error('invalid_date');
  if (start && end && start > end) [start, end] = [end, start];
  return { place, keyword, start, end };
}

function stripTags(value) {
  const parts = [];
  let cursor = 0;
  for (;;) {
    const start = value.indexOf('<', cursor);
    if (start === -1) {
      parts.push(value.slice(cursor));
      break;
    }
    parts.push(value.slice(cursor, start), ' ');
    const end = value.indexOf('>', start + 1);
    if (end === -1) {
      // Match the old complete-tag-only behavior for an unmatched final '<'.
      parts.push(value.slice(start));
      break;
    }
    cursor = end + 1;
  }
  return parts.join('');
}

function cleanText(value, max = 500) {
  if (typeof value !== 'string') return '';
  // Bound work before entity decoding or tag scanning, independently of the
  // smaller output cap. indexOf makes runs of '<' linear rather than quadratic.
  return stripTags(value.slice(0, MAX_CLEAN_TEXT_INPUT))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function canonicalLink(value, max = 2048) {
  if (typeof value !== 'string' || !value || value.length > max) return '';
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    url.hash = '';
    url.hostname = url.hostname.toLowerCase();
    if ((url.protocol === 'http:' && url.port === '80') || (url.protocol === 'https:' && url.port === '443')) url.port = '';
    return url.href.length <= max ? url.href : '';
  } catch { return ''; }
}

function assertAllowedUpstream(value) {
  let url;
  try { url = value instanceof URL ? value : new URL(value); } catch { throw new Error('invalid_upstream'); }
  const allowed = UPSTREAMS.some(entry => url.protocol === entry.protocol
    && url.hostname === entry.hostname
    && url.port === entry.port
    && (entry.pathnamePrefix
      ? url.pathname.startsWith(entry.pathnamePrefix) && url.pathname.length > entry.pathnamePrefix.length
      : url.pathname === entry.pathname)
    && !url.username
    && !url.password);
  if (!allowed) throw new Error('blocked_upstream');
  return url;
}

async function cancelBody(body) {
  try { await body?.cancel(); } catch { /* already cancelled or locked */ }
}

async function readLimitedJson(response, signal) {
  const declared = response.headers.get('Content-Length');
  if (declared && /^\d+$/.test(declared) && Number(declared) > MAX_UPSTREAM_BYTES) {
    await cancelBody(response.body);
    throw new BodyLimitError();
  }
  signal.throwIfAborted();
  if (!response.body) return JSON.parse('');
  const reader = response.body.getReader();
  const onAbort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', onAbort, { once: true });
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_UPSTREAM_BYTES) {
        await reader.cancel().catch(() => {});
        throw new BodyLimitError();
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } finally {
    signal.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }
}

async function fetchPublicJson(start, fetchImpl, signal, redirect = 'manual') {
  let url = assertAllowedUpstream(start);
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    signal.throwIfAborted();
    const response = await fetchImpl(url.href, {
      // 'manual' is only safe where the caller can read the Location header and
      // re-check the allowlist (the edge runtime). In a browser it yields an
      // opaque redirect with ok:false, so the browser-direct stage follows
      // redirects instead; the request URL itself is always a module constant.
      redirect,
      signal,
      headers: { Accept: 'application/json', 'User-Agent': 'EarthTimeMachine/1.0 (educational evidence search)' },
    });
    if (redirect !== 'manual') {
      if (!response.ok) {
        await cancelBody(response.body);
        throw new Error('upstream_error');
      }
      return readLimitedJson(response, signal);
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('Location');
      await cancelBody(response.body);
      if (!location) throw new Error('invalid_redirect');
      let next;
      try { next = new URL(location, url); } catch { throw new Error('invalid_redirect'); }
      assertAllowedUpstream(next);
      url = next;
      continue;
    }
    if (!response.ok) {
      await cancelBody(response.body);
      throw new Error('upstream_error');
    }
    return readLimitedJson(response, signal);
  }
  throw new Error('too_many_redirects');
}

function abortable(promise, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason || new Error('aborted'));
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

function dayFromInstant(time) {
  return new Date(time).toISOString().slice(0, 10);
}

function addUtcDays(day, amount) {
  return dayFromInstant(Date.parse(`${day}T00:00:00.000Z`) + amount * 86_400_000);
}

function maxDay(a, b) { return a > b ? a : b; }
function minDay(a, b) { return a < b ? a : b; }

function inClosedInterval(day, start, end) {
  return (!start || day >= start) && (!end || day <= end);
}

function parseCommonsDate(value) {
  const text = cleanText(value, 80);
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(text);
  if (!match || !validDay(match[1])) return '';
  const [, day, hour = '00', minute = '00', second = '00', zone = 'Z'] = match;
  if (Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return '';
  const normalizedZone = zone === 'Z' ? 'Z' : zone.length === 5
    ? `${zone.slice(0, 3)}:${zone.slice(3)}`
    : zone;
  const time = Date.parse(`${day}T${hour}:${minute}:${second}${normalizedZone}`);
  return Number.isFinite(time) ? dayFromInstant(time) : '';
}

function parseGdeltDay(value) {
  if (typeof value !== 'string' || !/^\d{14}$/.test(value)) return '';
  const day = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
  if (!validDay(day) || Number(value.slice(8, 10)) > 23 || Number(value.slice(10, 12)) > 59 || Number(value.slice(12, 14)) > 59) return '';
  return day;
}

function escapeGdeltPhrase(value) {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

async function searchWikipedia(query, options) {
  const params = new URLSearchParams({
    action: 'query', generator: 'search', gsrsearch: query, gsrlimit: '8',
    prop: 'extracts|info', exintro: '1', explaintext: '1', inprop: 'url',
    format: 'json', origin: '*',
  });
  const data = await fetchPublicJson(`${WIKIPEDIA_API}?${params}`, options.fetchImpl, options.signal);
  const items = Object.values(data?.query?.pages || {}).flatMap(page => {
    if (!page || typeof page !== 'object') return [];
    return [{
      id: `wiki:${String(page.pageid || page.title || '').slice(0, 120)}`,
      type: 'history',
      title: cleanText(page.title, 180),
      description: cleanText(page.extract, 700),
      date: '',
      datePrecision: 'unknown',
      dateNote: '维基条目标注时间未核验',
      url: canonicalLink(page.fullurl),
      source: '维基百科',
    }];
  }).filter(item => item.id.length > 5 && item.title && item.url);
  return {
    items,
    warnings: items.length ? ['维基百科结果未提供可核验的完整日期，已标注为“时间未核验”。'] : [],
  };
}

async function searchCommonsType(query, type, options) {
  const params = new URLSearchParams({
    action: 'query', generator: 'search', gsrsearch: `${query} filetype:${type}`,
    gsrnamespace: '6', gsrlimit: '16', prop: 'imageinfo',
    iiprop: 'url|extmetadata|mime', iiurlwidth: '480', format: 'json', origin: '*',
  });
  const data = await fetchPublicJson(`${COMMONS_API}?${params}`, options.fetchImpl, options.signal);
  const candidates = Object.values(data?.query?.pages || {}).flatMap(page => {
    if (!page || typeof page !== 'object') return [];
    const info = page.imageinfo?.[0];
    if (!info || typeof info !== 'object') return [];
    const metadata = info.extmetadata || {};
    // DateTimeOriginal is deliberately post-filtered: partial/invalid values and
    // dates outside the user's closed UTC interval never become evidence.
    const date = parseCommonsDate(metadata.DateTimeOriginal?.value);
    if (!date || !inClosedInterval(date, options.input.start, options.input.end)) return [];
    const mediaUrl = typeof info.url === 'string' ? info.url : '';
    const video = (typeof info.mime === 'string' && info.mime.startsWith('video/'))
      || /\.(webm|ogv|mp4|mpg|mpeg)(?:$|[?#])/i.test(mediaUrl);
    const image = (typeof info.mime === 'string' && info.mime.startsWith('image/'))
      || /\.(png|jpe?g|gif|webp|tiff?)(?:$|[?#])/i.test(mediaUrl);
    if (type === 'video' ? !video : !image) return [];
    return [{
      id: `commons:${String(page.pageid || page.title || '').slice(0, 120)}`,
      type: video ? 'video' : 'image',
      title: cleanText(String(page.title || '').replace(/^File:/, ''), 180),
      description: cleanText(metadata.ImageDescription?.value, 400),
      date,
      datePrecision: 'day',
      dateNote: 'Commons DateTimeOriginal（按 UTC 日期过滤）',
      url: canonicalLink(info.descriptionurl),
      thumbnail: canonicalLink(info.thumburl || info.url),
      source: 'Wikimedia Commons',
      license: cleanText(metadata.LicenseShortName?.value, 80),
    }];
  }).filter(item => item.id.length > 8 && item.title && item.url);
  return { items: candidates, warnings: [] };
}

async function searchCommons(input, options) {
  const query = [input.place, input.keyword].filter(Boolean).join(' ');
  const settled = await Promise.allSettled([
    searchCommonsType(query, 'bitmap', options),
    searchCommonsType(query, 'video', options),
  ]);
  const items = [];
  const warnings = [];
  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') items.push(...result.value.items);
    else warnings.push(`Wikimedia Commons ${index === 0 ? '图片' : '视频'}暂不可用，已保留其他来源结果。`);
  });
  const hasSuccessfulRequest = settled.some(result => result.status === 'fulfilled');
  return { items, warnings, hasSuccessfulRequest };
}

function rebuildOpenAlexAbstract(index) {
  if (!index || typeof index !== 'object' || Array.isArray(index)) return '';
  const words = new Array(OPENALEX_ABSTRACT_MAX_POSITIONS);
  let positions = 0;
  let operations = 0;
  for (const word in index) {
    if (++operations > OPENALEX_ABSTRACT_MAX_OPERATIONS) break;
    if (!Object.prototype.hasOwnProperty.call(index, word)) continue;
    const locations = index[word];
    if (!Array.isArray(locations)) continue;
    const token = cleanText(word, OPENALEX_ABSTRACT_MAX_WORD);
    if (!token) continue;
    for (const position of locations) {
      if (++operations > OPENALEX_ABSTRACT_MAX_OPERATIONS || positions >= OPENALEX_ABSTRACT_MAX_POSITIONS) break;
      if (!Number.isSafeInteger(position) || position < 0 || position >= OPENALEX_ABSTRACT_MAX_POSITIONS) continue;
      words[position] = token;
      positions++;
    }
    if (positions >= OPENALEX_ABSTRACT_MAX_POSITIONS || operations >= OPENALEX_ABSTRACT_MAX_OPERATIONS) break;
  }
  return words.filter(Boolean).join(' ');
}

export async function searchOpenAlex(input, options) {
  const query = [input.place, input.keyword].filter(Boolean).join(' ');
  const params = new URLSearchParams({
    search: query,
    'per-page': '6',
    select: 'id,title,publication_date,doi,primary_location,authorships,cited_by_count,abstract_inverted_index',
  });
  const filters = [];
  if (input.start) filters.push(`from_publication_date:${input.start}`);
  if (input.end) filters.push(`to_publication_date:${input.end}`);
  if (filters.length) params.set('filter', filters.join(','));
  const data = await fetchPublicJson(`${OPENALEX_API}?${params}`, options.fetchImpl, options.signal, options.redirect);
  const items = (Array.isArray(data?.results) ? data.results : []).slice(0, 6).flatMap(work => {
    if (!work || typeof work !== 'object' || Array.isArray(work)) return [];
    const date = work.publication_date;
    if (!validDay(date) || !inClosedInterval(date, input.start, input.end)) return [];
    const title = cleanText(work.title, 180);
    const url = canonicalLink(work.primary_location?.landing_page_url)
      || canonicalLink(work.doi)
      || canonicalLink(work.id);
    if (!title || !url) return [];
    const identity = cleanText(work.id, 120) || cleanText(work.doi, 120) || url.slice(0, 120);
    const abstract = rebuildOpenAlexAbstract(work.abstract_inverted_index);
    const authors = Array.isArray(work.authorships) ? work.authorships.slice(0, 3)
      .map(entry => cleanText(entry?.author?.display_name, 80)).filter(Boolean) : [];
    const metadata = [
      authors.length ? `作者：${authors.join('、')}` : '',
      Number.isSafeInteger(work.cited_by_count) && work.cited_by_count >= 0 ? `被引 ${work.cited_by_count} 次` : '',
    ].filter(Boolean);
    return [{
      id: `openalex:${identity}`,
      type: 'history',
      title,
      description: cleanText([abstract, ...metadata].filter(Boolean).join('；'), 700),
      date,
      datePrecision: 'day',
      dateNote: 'OpenAlex publication_date',
      url,
      source: cleanText('OpenAlex', 80),
    }];
  }).filter(item => item.id.length > 8);
  return { items, warnings: [] };
}

function yearOnlyDay(value) {
  const year = typeof value === 'number' ? value : Number(typeof value === 'string' ? value : NaN);
  return Number.isSafeInteger(year) && year >= 1000 && year <= 2100 ? year : 0;
}

export async function searchDoaj(input, options) {
  const query = [input.place, input.keyword].filter(Boolean).join(' ');
  const openYear = yearOnlyDay(input.start?.slice(0, 4)) || 1900;
  const closeYear = yearOnlyDay(input.end?.slice(0, 4)) || 2100;
  // normalizeSearchInput already swaps a reversed range, and both callers route
  // through it — but an empty Lucene range is silent, not loud: [2025 TO 2020]
  // answers 200 with zero hits, which is indistinguishable from "no sources".
  const fromYear = Math.min(openYear, closeYear);
  const toYear = Math.max(openYear, closeYear);
  // DOAJ feeds this path segment straight to a Lucene parser, so the visitor's own
  // words are stripped of query syntax and only the fixed year clause keeps operators.
  const terms = query.replace(/[["'(){}[\]^~*?:&|/\\+-]/g, ' ').replace(/\s+/g, ' ').trim();
  const clause = `bibjson.year:[${fromYear} TO ${toYear}]`;
  const statement = terms ? `${terms} AND ${clause}` : clause;
  const data = await fetchPublicJson(
    `${DOAJ_SEARCH_API}${encodeURIComponent(statement)}?pageSize=6`,
    options.fetchImpl, options.signal, options.redirect,
  );
  const items = (Array.isArray(data?.results) ? data.results : []).slice(0, 6).flatMap(record => {
    const bib = record && typeof record.bibjson === 'object' && !Array.isArray(record.bibjson) ? record.bibjson : null;
    if (!bib) return [];
    const title = cleanText(bib.title, 180);
    const links = Array.isArray(bib.link) ? bib.link : [];
    const url = canonicalLink(links.find(entry => entry?.type === 'fulltext')?.url)
      || canonicalLink(links.find(entry => canonicalLink(entry?.url))?.url);
    const id = cleanText(record.id, 120);
    if (!title || !url || !id) return [];
    const authors = Array.isArray(bib.author) ? bib.author.slice(0, 3)
      .map(entry => cleanText(entry?.name, 80)).filter(Boolean) : [];
    const journal = cleanText(bib.journal?.title, 120);
    const year = yearOnlyDay(bib.year);
    // DOAJ only publishes a year, so no day is invented: the date slot stays
    // empty and the year is stated in words inside the description instead.
    const metadata = [
      year ? `发表于 ${year} 年（DOAJ 仅提供年份）` : '',
      authors.length ? `作者：${authors.join('、')}` : '',
      journal ? `期刊：${journal}` : '',
    ].filter(Boolean);
    return [{
      id: `doaj:${id}`,
      type: 'history',
      title,
      description: cleanText([cleanText(bib.abstract, 500), ...metadata].filter(Boolean).join('；'), 700),
      date: '',
      datePrecision: 'unknown',
      dateNote: 'DOAJ bibjson.year 仅有年份，不标注具体日期',
      url,
      source: 'DOAJ',
    }];
  }).filter(item => item.id.length > 6);
  return { items, warnings: [] };
}

export async function searchCrossref(input, options) {
  const query = [input.place, input.keyword].filter(Boolean).join(' ');
  const params = new URLSearchParams({
    'query.bibliographic': query,
    rows: '6',
    select: 'DOI,title,author,issued,container-title,URL,is-referenced-by-count,type',
  });
  const filters = [];
  if (input.start) filters.push(`from-pub-date:${input.start}`);
  if (input.end) filters.push(`until-pub-date:${input.end}`);
  if (filters.length) params.set('filter', filters.join(','));
  const data = await fetchPublicJson(
    `${CROSSREF_API}?${params}`, options.fetchImpl, options.signal, options.redirect,
  );
  const records = Array.isArray(data?.message?.items) ? data.message.items : [];
  const items = records.slice(0, 6).flatMap(record => {
    if (!record || typeof record !== 'object' || Array.isArray(record)) return [];
    const title = cleanText(Array.isArray(record.title) ? record.title[0] : '', 180);
    const doi = cleanText(record.DOI, 120);
    const url = canonicalLink(record.URL) || (doi ? canonicalLink(`https://doi.org/${doi}`) : '');
    if (!title || !url || !doi) return [];
    const parts = Array.isArray(record.issued?.['date-parts']?.[0]) ? record.issued['date-parts'][0] : [];
    const [year = 0, month = 0, day = 0] = parts.map(Number);
    const candidate = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    // validDay, not a range check: Crossref does publish impossible days, and a
    // fabricated calendar date is exactly what the date fields promise never to do.
    const exact = yearOnlyDay(year) !== 0 && validDay(candidate);
    const date = exact ? candidate : '';
    const authors = Array.isArray(record.author) ? record.author.slice(0, 3)
      .map(entry => cleanText([entry?.given, entry?.family].filter(Boolean).join(' '), 80)).filter(Boolean) : [];
    const container = cleanText(Array.isArray(record['container-title']) ? record['container-title'][0] : '', 120);
    const citations = Number.isSafeInteger(record['is-referenced-by-count']) && record['is-referenced-by-count'] >= 0
      ? `被引 ${record['is-referenced-by-count']} 次` : '';
    const metadata = [
      yearOnlyDay(year) && !exact ? `发表于 ${yearOnlyDay(year)} 年（Crossref 未给出完整日期）` : '',
      authors.length ? `作者：${authors.join('、')}` : '',
      container ? `出处：${container}` : '',
      citations,
    ].filter(Boolean);
    return [{
      id: `crossref:${doi.toLowerCase()}`,
      type: 'history',
      title,
      description: cleanText(metadata.join('；'), 700),
      date,
      datePrecision: exact ? 'day' : 'unknown',
      dateNote: exact ? 'Crossref issued date-parts（完整年月日）' : 'Crossref 仅提供年份，不标注具体日期',
      url,
      source: 'Crossref',
    }];
  }).filter(item => item.id.length > 9);
  return { items, warnings: [] };
}

const BROWSER_EVIDENCE_SOURCES = Object.freeze([
  Object.freeze({ name: 'OpenAlex', timeoutMs: 3500, run: (input, options) => searchOpenAlex(input, options) }),
  Object.freeze({ name: 'DOAJ', timeoutMs: 3000, run: (input, options) => searchDoaj(input, options) }),
  Object.freeze({ name: 'Crossref', timeoutMs: 3000, run: (input, options) => searchCrossref(input, options) }),
]);

function withSourceTimeout(signal, timeoutMs) {
  const controller = new AbortController();
  const fail = reason => { if (!controller.signal.aborted) controller.abort(reason); };
  const timer = setTimeout(() => fail(new Error('source_timeout')), Math.max(1, timeoutMs));
  const relay = () => fail(signal.reason || new Error('aborted'));
  if (signal && typeof signal.addEventListener === 'function') {
    if (signal.aborted) fail(signal.reason || new Error('aborted'));
    else signal.addEventListener('abort', relay, { once: true });
  }
  // A source that answers early must not leave its timer and its relay listener
  // behind until the stage deadline, three per search.
  const cancel = () => {
    clearTimeout(timer);
    if (signal && typeof signal.removeEventListener === 'function') signal.removeEventListener('abort', relay);
  };
  return { signal: controller.signal, cancel };
}

// The same article is posted behind both schemes, with and without a trailing
// slash, and with campaign parameters appended. canonicalLink deliberately keeps
// those differences because they are different URLs to fetch; as a duplicate
// marker for six evidence slots they would waste three of them.
const TRACKING_PARAM = /^(utm_|ref$|referrer$|spm|share|igshid|cx|scene|gclid|fbclid)/i;
function evidenceKey(value) {
  const link = canonicalLink(value);
  if (!link) return '';
  try {
    const url = new URL(link);
    url.protocol = 'https:';
    url.pathname = url.pathname.replace(/\/+$/, '/');
    for (const key of [...url.searchParams.keys()]) if (TRACKING_PARAM.test(key)) url.searchParams.delete(key);
    if (!url.searchParams.size) url.search = '';
    return url.href.toLowerCase();
  } catch { return link.toLowerCase(); }
}

// 浏览器直连取证：OpenAlex 匿名全文检索已被上游限流，单押一个源会让整条扩展
// 搜索直接退化，所以这里并行问三个境内浏览器可达的公开源，任一命中即有证据。
export async function collectBrowserEvidence(input, {
  fetchImpl = globalThis.fetch,
  signal = new AbortController().signal,
  maxItems = CLIENT_EVIDENCE_MAX,
  sources = BROWSER_EVIDENCE_SOURCES,
} = {}) {
  const timers = [];
  const pooled = await Promise.allSettled(sources.map(source => {
    const armed = withSourceTimeout(signal, source.timeoutMs);
    timers.push(armed.cancel);
    const run = source.run(input, {
      fetchImpl,
      signal: armed.signal,
      now: new Date(),
      input,
      redirect: 'follow',
    });
    return Promise.resolve(run).then(value => ({ name: source.name, items: Array.isArray(value?.items) ? value.items : [] }));
  }));
  timers.forEach(cancel => cancel());
  const collected = [];
  const failed = [];
  const buckets = [];
  pooled.forEach((result, index) => {
    // A source that answered with nothing relevant is not 不可用: the copy that
    // lists these names tells the visitor which sources actually returned items.
    if (result.status !== 'fulfilled') failed.push(sources[index].name);
    else if (result.value.items.length) {
      collected.push(result.value.name);
      buckets.push(result.value.items);
    }
  });
  // Round-robin across the sources that answered, so one source cannot crowd
  // the six evidence slots out of the others.
  const seen = new Set();
  const items = [];
  const cursors = buckets.map(() => 0);
  while (items.length < maxItems) {
    let took = false;
    for (const [index, bucket] of buckets.entries()) {
      let cursor = cursors[index];
      let candidate = null;
      while (cursor < bucket.length) {
        const link = evidenceKey(bucket[cursor]?.url);
        if (link && !seen.has(link)) { candidate = bucket[cursor]; cursors[index] = cursor + 1; break; }
        cursor += 1;
      }
      if (!candidate) continue;
      seen.add(evidenceKey(candidate.url));
      items.push(candidate);
      took = true;
      if (items.length >= maxItems) break;
    }
    if (!took) break;
  }
  return { items, collected, failed };
}

async function searchNews(input, options) {
  const nowDay = dayFromInstant(options.now.getTime());
  const recentFloor = addUtcDays(nowDay, -RECENT_WINDOW_DAYS);
  const coverageFloor = maxDay(GDELT_MIN_DAY, recentFloor);
  const requestedEnd = input.end || nowDay;
  const end = minDay(requestedEnd, nowDay);
  const from = maxDay(input.start || coverageFloor, coverageFloor);
  const skipped = from > end || end < coverageFloor;
  const warnings = [];
  if (skipped) {
    warnings.push(input.start && input.start < coverageFloor
      ? `GDELT 覆盖边界：可检索起点为 ${coverageFloor}（不早于 2017-01-01，且受最近 ${RECENT_WINDOW_DAYS} 天窗口限制）；本次日期范围未发起新闻检索。`
      : 'GDELT 覆盖边界：所选时间范围没有可检索日期，本次未发起新闻检索。');
    return { items: [], warnings, status: 'skipped' };
  }
  if (input.start && input.start < coverageFloor) {
    warnings.push(`GDELT 覆盖边界：仅检索 ${coverageFloor} 至 ${end}；2017 年以前及默认最近 ${RECENT_WINDOW_DAYS} 天窗口之外已跳过。`);
  } else if (!input.start) {
    warnings.push(`GDELT DOC 覆盖边界：未指定起始日期时仅检索最近 ${RECENT_WINDOW_DAYS} 天（${coverageFloor} 起）。`);
  }
  if (requestedEnd > nowDay) warnings.push(`GDELT 结束日期晚于当前 UTC 日期，已截断至 ${nowDay}。`);

  const phrase = value => `"${escapeGdeltPhrase(value)}"`;
  const query = [phrase(input.place), input.keyword ? phrase(input.keyword) : ''].filter(Boolean).join(' ');
  const params = new URLSearchParams({
    query,
    mode: 'artlist', format: 'json', maxrecords: '16', sort: 'datedesc',
    startdatetime: `${from.replaceAll('-', '')}000000`,
    enddatetime: `${end.replaceAll('-', '')}235959`,
  });
  const data = await fetchPublicJson(`${GDELT_API}?${params}`, options.fetchImpl, options.signal);
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.articles)) {
    throw new Error('upstream_error');
  }
  const items = data.articles.flatMap(article => {
    if (!article || typeof article !== 'object') return [];
    const date = parseGdeltDay(article.seendate);
    if (!date || !inClosedInterval(date, from, end)) return [];
    return [{
      id: `gdelt:${canonicalLink(article.url, 2048).slice(0, 240)}`,
      type: 'news',
      title: cleanText(article.title, 180),
      description: '',
      date,
      datePrecision: 'day',
      dateNote: 'GDELT 抓取日期（UTC）',
      url: canonicalLink(article.url),
      thumbnail: canonicalLink(article.socialimage),
      source: cleanText(article.domain, 80),
    }];
  }).filter(item => item.id.length > 7 && item.title && item.url);
  return { items, warnings };
}

function compareItems(a, b) {
  const aExact = a.datePrecision === 'day' && validDay(a.date);
  const bExact = b.datePrecision === 'day' && validDay(b.date);
  if (aExact && bExact && a.date !== b.date) return a.date < b.date ? 1 : -1;
  if (aExact !== bExact) return aExact ? -1 : 1;
  return 0;
}

function selectWithQuotas(items) {
  const sorted = [...items].sort(compareItems);
  const selected = [];
  const used = new Set();
  const counts = { history: 0, image: 0, video: 0, news: 0 };
  const take = (predicate, limit) => {
    for (const item of sorted) {
      if (used.has(item) || !predicate(item) || counts[item.type] >= limit) continue;
      selected.push(item);
      used.add(item);
      counts[item.type]++;
    }
  };
  // Reserve six history slots across Wikipedia/OpenAlex; Commons reserves three
  // images and three videos. Any unused slot is backfilled by the globally sorted list.
  take(item => item.type === 'history', 6);
  take(item => item.type === 'image', 3);
  take(item => item.type === 'video', 3);
  take(item => item.type === 'news', 6);
  for (const item of sorted) {
    if (selected.length >= MAX_ITEMS) break;
    if (!used.has(item)) { selected.push(item); used.add(item); }
  }
  return selected.sort(compareItems).slice(0, MAX_ITEMS);
}

export function searchCacheKey(input) {
  return JSON.stringify([
    input.place.normalize('NFKC').toLowerCase(),
    input.keyword.normalize('NFKC').toLowerCase(),
    input.start,
    input.end,
  ]);
}

export async function searchPublic(body, {
  fetchImpl = globalThis.fetch,
  signal = new AbortController().signal,
  now = new Date(),
  deadlineAt = Date.now() + SEARCH_DEADLINE_MS,
} = {}) {
  signal.throwIfAborted();
  const input = normalizeSearchInput(body);
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new Error('search_deadline')), Math.max(1, deadlineAt - Date.now()));
  // Upstream work is shared and owned only by its deadline. A caller can stop
  // waiting, but can never abort providers used by that caller's coalesced peers.
  const sharedSignal = deadline.signal;
  const query = [input.place, input.keyword].filter(Boolean).join(' ');
  const providers = [
    { name: '维基百科', run: options => searchWikipedia(query, options) },
    { name: 'Wikimedia Commons', run: options => searchCommons(input, options) },
    { name: 'GDELT 新闻', run: options => searchNews(input, options) },
    { name: 'OpenAlex', run: options => searchOpenAlex(input, options) },
  ];
  const work = (async () => {
    const warnings = [];
    const items = [];
    const providerStatuses = [];
    const results = await Promise.allSettled(providers.map(provider => abortable(
      provider.run({ fetchImpl, signal: sharedSignal, now, input }), sharedSignal,
    )));
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        items.push(...result.value.items);
        warnings.push(...result.value.warnings);
        const status = result.value.status || (result.value.items.length ? 'ok'
          : result.value.hasSuccessfulRequest === false ? 'error' : 'empty');
        providerStatuses.push({ name: providers[index].name, status });
      } else {
        warnings.push(`${providers[index].name} 暂不可用或已超时，已保留其他来源证据。`);
        providerStatuses.push({ name: providers[index].name, status: 'error' });
      }
    });

    const seen = new Set();
    const unique = items.filter(item => {
      const key = canonicalLink(item.url);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const ok = providerStatuses.some(provider => provider.status === 'ok' || provider.status === 'empty');
    return {
      ok,
      query: input,
      items: selectWithQuotas(unique),
      warnings: [...new Set(warnings)],
      providerStatuses,
      ...(ok ? {} : { error: 'public_sources_unavailable' }),
    };
  })();
  // Keep the deadline alive if the first caller stops waiting. Completed partial
  // evidence remains cacheable; only the shared deadline may degrade it.
  void work.then(() => clearTimeout(timer), () => clearTimeout(timer));
  return abortable(work, signal);
}

export function searchPublicCached(body, options = {}) {
  if (options.signal?.aborted) return Promise.reject(options.signal.reason || new Error('aborted'));
  const input = normalizeSearchInput(body);
  const key = searchCacheKey(input);
  const existing = cache.get(key);
  if (existing && existing.expiresAt > Date.now()) {
    return options.signal ? abortable(existing.promise, options.signal) : existing.promise;
  }
  if (existing) cache.delete(key);
  if (cache.size >= CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value);

  const { signal, ...sharedOptions } = options;
  const entry = { expiresAt: Infinity, promise: null };
  entry.promise = searchPublic(input, sharedOptions).then(value => {
    if (value.ok === true) {
      entry.expiresAt = Date.now() + CACHE_TTL_MS;
    } else if (cache.get(key) === entry) {
      cache.delete(key);
    }
    return value;
  }, error => {
    if (cache.get(key) === entry) cache.delete(key);
    throw error;
  });
  cache.set(key, entry);
  return signal ? abortable(entry.promise, signal) : entry.promise;
}

export function clearSearchCache() {
  cache.clear();
}

// The edge runtime sits in mainland China and cannot reliably reach the
// overseas fan-out, so the browser may pre-fetch OpenAlex evidence locally and
// hand it back. These links render in the source card, so they go through the
// SAME private validators the upstream OpenAlex parser uses: real OpenAlex
// records point at publisher domains (arxiv.org, doi.org, springer), so a host
// allowlist would reject legitimate evidence. canonicalLink already rejects
// non-http(s), userinfo and over-long urls; a crafted link can only ever reach
// the attacker's own card, because browser-evidence responses are never cached.
// Never throws and never echoes the raw value back.
export function normalizeClientEvidence(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const items = [];
  for (const value of raw) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const url = canonicalLink(value.url);
    if (!url) continue;
    let host = '';
    try { host = new URL(url).hostname.toLowerCase(); } catch { continue; }
    const title = cleanText(value.title, 180);
    if (!title) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    items.push({
      title,
      url,
      date: validDay(value.date) ? value.date : '',
      description: cleanText(value.description, CLIENT_EVIDENCE_DESCRIPTION_MAX),
      source: cleanText(value.source, 80) || host,
      type: 'history',
    });
    if (items.length >= CLIENT_EVIDENCE_MAX) break;
  }
  return items;
}
