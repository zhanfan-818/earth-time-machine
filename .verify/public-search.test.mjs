import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeSearchInput,
  normalizeClientEvidence,
  searchOpenAlex,
  searchDoaj,
  searchCrossref,
  collectBrowserEvidence,
  searchPublic,
  searchPublicCached,
  clearSearchCache,
} from '../functions/search.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const now = new Date('2026-11-27T12:00:00Z');
const PROVIDER_NAMES = ['维基百科', 'Wikimedia Commons', 'GDELT 新闻', 'OpenAlex'];
const expectedProviderStatuses = (...statuses) => PROVIDER_NAMES.map((name, index) => ({ name, status: statuses[index] }));
const emptyFetch = async url => {
  if (url.includes('wikipedia') || url.includes('commons')) return json({ query: { pages: {} } });
  if (url.includes('api.openalex.org')) return json({ results: [] });
  return json({ articles: [] });
};

function openAlexWork(overrides = {}) {
  return {
    id: 'https://openalex.org/W1',
    title: 'OpenAlex 文献',
    publication_date: '2026-11-20',
    primary_location: { landing_page_url: 'https://example.com/openalex/1' },
    authorships: [{ author: { display_name: '张三' } }],
    cited_by_count: 2,
    ...overrides,
  };
}

function wikiPage(id, title = `历史${id}`, extract = `证据${id}`) {
  return { pageid: id, title, extract, fullurl: `https://zh.wikipedia.org/wiki/${encodeURIComponent(title)}` };
}

function commonsPage(id, date, type = 'image', overrides = {}) {
  const video = type === 'video';
  return {
    pageid: id,
    title: `File:${type}-${id}.${video ? 'webm' : 'jpg'}`,
    imageinfo: [{
      mime: video ? 'video/webm' : 'image/jpeg',
      url: `https://upload.wikimedia.org/${id}.${video ? 'webm' : 'jpg'}`,
      thumburl: `https://upload.wikimedia.org/${id}-480px.jpg`,
      descriptionurl: `https://commons.wikimedia.org/wiki/File:${type}-${id}`,
      extmetadata: {
        ImageDescription: { value: `媒体证据${id}` },
        DateTimeOriginal: { value: date },
        LicenseShortName: { value: 'CC BY 4.0' },
      },
      ...overrides,
    }],
  };
}

function pages(values) {
  return { query: { pages: Object.fromEntries(values.map((page, index) => [index, page])) } };
}

test.beforeEach(() => clearSearchCache());

test('normalizeSearchInput normalizes text and validates/swaps closed UTC dates', () => {
  assert.deepEqual(normalizeSearchInput({
    place: ' 深圳　前海 ', keyword: ' 港口  建设 ', start: '2026-11-20', end: '2026-11-01',
  }), { place: '深圳 前海', keyword: '港口 建设', start: '2026-11-01', end: '2026-11-20' });
  assert.throws(() => normalizeSearchInput({ place: '' }), /place/);
  assert.throws(() => normalizeSearchInput({ place: 'x'.repeat(81) }), /place/);
  assert.throws(() => normalizeSearchInput({ place: '深圳', start: '2026-02-29' }), /date/);
  assert.throws(() => normalizeSearchInput({ place: '深圳', start: '0000-01-01' }), /date/);
  assert.equal(normalizeSearchInput({ place: '深圳', start: '2024-02-29' }).start, '2024-02-29');
});

test('searchPublic aggregates all providers and marks unverified wiki dates', async () => {
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    if (url.includes('zh.wikipedia.org')) return json(pages([wikiPage(1, '深圳历史', '深圳从小渔村发展为港口城市。')]));
    if (url.includes('commons.wikimedia.org')) {
      const type = new URL(url).searchParams.get('gsrsearch').includes('filetype:video') ? 'video' : 'image';
      return json(pages([commonsPage(2, '2026-11-03 10:20:30', type)]));
    }
    if (url.includes('api.openalex.org')) return json({ results: [] });
    if (url.includes('api.gdeltproject.org')) return json({ articles: [
      { title: '深圳新闻', url: 'https://example.com/news', seendate: '20261127090000', domain: 'example.com' },
    ] });
    throw new Error(`unexpected ${url}`);
  };
  const result = await searchPublic({ place: '深圳', keyword: '前海', start: '2026-11-01', end: '2026-11-27' }, { fetchImpl, now });
  assert.equal(result.ok, true);
  assert.deepEqual(result.providerStatuses, expectedProviderStatuses('ok', 'ok', 'ok', 'empty'));
  assert.deepEqual(result.items.map(item => item.type), ['news', 'image', 'video', 'history']);
  assert.equal(result.items.find(item => item.type === 'history').datePrecision, 'unknown');
  assert.match(result.items.find(item => item.type === 'history').dateNote, /未核验/);
  assert.ok(result.warnings.some(warning => warning.includes('未核验')));
  assert.equal(calls.length, 5);
  assert.ok(calls.every(url => ['zh.wikipedia.org', 'commons.wikimedia.org', 'api.openalex.org', 'api.gdeltproject.org'].some(host => new URL(url).hostname === host)));
});

test('Commons post-filters only complete valid DateTimeOriginal values using closed UTC days', async () => {
  const fetchImpl = async url => {
    if (url.includes('wikipedia')) return json({ query: { pages: {} } });
    if (url.includes('commons')) return json(pages([
      commonsPage(1, '2026-10-31T23:30:00-01:00'), // UTC 2026-11-01, included
      commonsPage(2, '2026-11-01T00:30:00+01:00'), // UTC 2026-10-31, excluded
      commonsPage(3, '2026-11-01T23:30:00-01:00'), // UTC 2026-11-02, excluded
      commonsPage(4, '2026-11'),
      commonsPage(5, '2026-02-30 10:00:00'),
      commonsPage(6, ''),
    ]));
    if (url.includes('api.openalex.org')) return json({ results: [] });
    return json({ articles: [] });
  };
  const result = await searchPublic({ place: '深圳', start: '2026-11-01', end: '2026-11-01' }, { fetchImpl, now });
  assert.deepEqual(result.providerStatuses, expectedProviderStatuses('empty', 'ok', 'empty', 'empty'));
  assert.deepEqual(result.items.map(item => item.id), ['commons:1']);
  assert.equal(result.items[0].date, '2026-11-01');
  assert.equal(result.items[0].datePrecision, 'day');
});

test('OpenAlex uses the fixed works endpoint, six results, selected fields, date filter and Chinese search', async () => {
  const calls = [];
  const fetchImpl = async url => {
    calls.push(new URL(url));
    if (url.includes('api.openalex.org')) return json({ results: [openAlexWork({ title: '深圳前海研究' })] });
    return emptyFetch(url);
  };
  const result = await searchPublic({
    place: ' 深圳 ', keyword: ' 前海　港口 ', start: '2026-11-01', end: '2026-11-27',
  }, { fetchImpl, now });
  const requests = calls.filter(url => url.hostname === 'api.openalex.org');
  assert.equal(requests.length, 1);
  assert.equal(calls.length, 5);
  const request = requests[0];
  assert.equal(request.origin, 'https://api.openalex.org');
  assert.equal(request.pathname, '/works');
  assert.equal(request.searchParams.get('search'), '深圳 前海 港口');
  assert.equal(request.searchParams.get('per-page'), '6');
  assert.equal(request.searchParams.get('select'), 'id,title,publication_date,doi,primary_location,authorships,cited_by_count,abstract_inverted_index');
  assert.equal(request.searchParams.get('filter'), 'from_publication_date:2026-11-01,to_publication_date:2026-11-27');
  assert.deepEqual(result.providerStatuses, expectedProviderStatuses('empty', 'empty', 'empty', 'ok'));
  assert.deepEqual(result.items.map(item => [item.type, item.source, item.title]), [
    ['history', 'OpenAlex', '深圳前海研究'],
  ]);
});

test('searchOpenAlex directly uses the fixed works request and propagates caller cancellation without a result', async () => {
  const controller = new AbortController();
  const reason = new Error('openalex_caller_cancelled');
  const calls = [];
  const fetchImpl = (url, { signal }) => {
    calls.push({ url: new URL(url), signal });
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  };
  const pending = searchOpenAlex({
    place: '深圳', keyword: '前海 港口', start: '2026-11-01', end: '2026-11-27',
  }, { fetchImpl, signal: controller.signal });
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(calls.length, 1);
  const [request] = calls;
  assert.equal(request.url.origin, 'https://api.openalex.org');
  assert.equal(request.url.pathname, '/works');
  assert.equal(request.url.searchParams.get('search'), '深圳 前海 港口');
  assert.equal(request.url.searchParams.get('filter'), 'from_publication_date:2026-11-01,to_publication_date:2026-11-27');

  controller.abort(reason);
  await assert.rejects(pending, error => error === reason);
  assert.equal(request.signal.aborted, true);
  assert.equal(calls.length, 1);
});

test('OpenAlex strictly keeps valid publication_date values inside the closed UTC interval', async () => {
  const work = (title, publication_date) => openAlexWork({
    title, publication_date, primary_location: { landing_page_url: `https://example.com/${encodeURIComponent(title)}` },
  });
  const fetchImpl = async url => url.includes('api.openalex.org') ? json({ results: [
    work('起点', '2026-11-01'),
    work('终点', '2026-11-27'),
    work('早于区间', '2026-10-31'),
    work('晚于区间', '2026-11-28'),
    work('坏日期', '2026-11-31'),
    work('不完整日期', '2026-11'),
    work('日期时间', '2026-11-01T00:00:00Z'),
    work('空日期', null),
  ] }) : emptyFetch(url);
  const result = await searchPublic({ place: '深圳', start: '2026-11-01', end: '2026-11-27' }, { fetchImpl, now });
  assert.deepEqual(result.items.map(item => [item.title, item.date, item.datePrecision]), [
    ['终点', '2026-11-27', 'day'],
    ['起点', '2026-11-01', 'day'],
  ]);
  assert.deepEqual(result.providerStatuses, expectedProviderStatuses('empty', 'empty', 'empty', 'ok'));
  assert.deepEqual(result.warnings, []);
});

test('OpenAlex cleans and bounds title, URL, abstract, author and citation fields', async () => {
  const works = [
    openAlexWork({
      title: ' <b>深圳&nbsp;研究</b> ',
      primary_location: { landing_page_url: 'https://EXAMPLE.com:443/paper?a=1&b=2#abstract' },
      doi: 'https://doi.org/fallback',
      abstract_inverted_index: {
        '建设': [2], '<b>深圳</b>': [0], '历史': [1], '坏位置': [-1, 99_999, '3'],
      },
      authorships: [
        { author: { display_name: ' <b>张三</b> ' } },
        { author: { display_name: '李&nbsp;四' } },
        null,
        { author: { display_name: '<script>bad-author</script>' } },
      ],
      cited_by_count: 987654321,
    }),
    openAlexWork({
      id: 'https://openalex.org/W2',
      title: '长'.repeat(1000),
      primary_location: { landing_page_url: `https://example.com/${'x'.repeat(2100)}` },
      doi: 'https://doi.org/10.1/fallback',
      abstract_inverted_index: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`<i>词${i}</i>`, [i]])),
      authorships: Array.from({ length: 100 }, (_, i) => ({ author: { display_name: `<b>作者${i}</b>${'名'.repeat(500)}` } })),
      cited_by_count: '<script>citation-untrusted</script>',
    }),
  ];
  const result = await searchPublic({ place: '深圳', start: '2026-11-01', end: '2026-11-27' }, {
    now, fetchImpl: async url => url.includes('api.openalex.org') ? json({ results: works }) : emptyFetch(url),
  });
  assert.equal(result.items.length, 2);
  const cleaned = result.items.find(item => item.title === '深圳 研究');
  assert.ok(cleaned);
  assert.equal(cleaned.url, 'https://example.com/paper?a=1&b=2');
  assert.match(cleaned.description, /深圳 历史 建设/);
  const rendered = JSON.stringify(cleaned);
  assert.match(rendered, /张三/);
  assert.match(rendered, /李 四/);
  assert.match(rendered, /987654321/);
  assert.doesNotMatch(rendered, /<b>|&nbsp;|坏位置/);
  assert.ok(Object.values(cleaned).filter(value => typeof value === 'string').every(value => value.length <= 2048));
  const bounded = result.items.find(item => item.id.endsWith('W2'));
  assert.ok(bounded);
  assert.equal(bounded.title.length, 180);
  assert.equal(bounded.url, 'https://doi.org/10.1/fallback');
  assert.ok(bounded.description.length <= 700);
  assert.ok(Object.values(bounded).filter(value => typeof value === 'string').every(value => value.length <= 2048));
  assert.doesNotMatch(JSON.stringify(bounded), /<i>|citation-untrusted/);
});

test('OpenAlex bad URLs and empty results produce neither evidence nor warnings', async () => {
  for (const data of [
    { results: [openAlexWork({
      id: 'not a URL', doi: 'javascript:alert(1)',
      primary_location: { landing_page_url: 'https://user:pass@example.com/paper' },
    })] },
    { results: [] },
  ]) {
    const result = await searchPublic({ place: '深圳', start: '2026-11-01', end: '2026-11-27' }, {
      now, fetchImpl: async url => url.includes('api.openalex.org') ? json(data) : emptyFetch(url),
    });
    assert.deepEqual(result.items, []);
    assert.deepEqual(result.providerStatuses, expectedProviderStatuses('empty', 'empty', 'empty', 'empty'));
    assert.deepEqual(result.warnings, []);
  }
});

test('OpenAlex non-200 and malformed JSON degrade while other evidence survives', async () => {
  for (const failure of [
    () => json({ error: 'unavailable' }, 503),
    () => new Response('{not-json', { status: 200, headers: { 'Content-Type': 'application/json' } }),
  ]) {
    let openAlexCalls = 0;
    const fetchImpl = async url => {
      if (url.includes('api.openalex.org')) { openAlexCalls++; return failure(); }
      if (url.includes('wikipedia')) return json(pages([wikiPage(1)]));
      if (url.includes('api.gdeltproject.org')) return json({ articles: [
        { title: '保留新闻', url: 'https://example.com/news', seendate: '20261120090000', domain: 'example.com' },
      ] });
      return emptyFetch(url);
    };
    const result = await searchPublic({ place: '深圳', start: '2026-11-01', end: '2026-11-27' }, { fetchImpl, now });
    assert.equal(result.ok, true);
    assert.deepEqual(result.providerStatuses, expectedProviderStatuses('ok', 'empty', 'ok', 'error'));
    assert.equal(openAlexCalls, 1);
    assert.deepEqual(result.items.map(item => item.type), ['news', 'history']);
    assert.ok(result.warnings.some(warning => warning.includes('OpenAlex') && /不可用|超时/.test(warning)));
  }
});

test('all provider failures return public_sources_unavailable and only the documented fields', async () => {
  let calls = 0;
  const result = await searchPublic({ place: '深圳' }, {
    now,
    fetchImpl: async () => { calls++; return json({ error: 'unavailable' }, 503); },
  });
  assert.equal(calls, 5);
  assert.equal(result.ok, false);
  assert.equal(result.error, 'public_sources_unavailable');
  assert.deepEqual(result.query, { place: '深圳', keyword: '', start: '', end: '' });
  assert.deepEqual(result.items, []);
  assert.deepEqual(result.providerStatuses, expectedProviderStatuses('error', 'error', 'error', 'error'));
  assert.ok(PROVIDER_NAMES.every(name => result.warnings.some(warning => warning.includes(name))));
  assert.ok(result.warnings.every(warning => /暂不可用|超时/.test(warning)));
  assert.deepEqual(Object.keys(result).sort(), ['error', 'items', 'ok', 'providerStatuses', 'query', 'warnings']);
});

test('all provider timeouts return public_sources_unavailable instead of an empty success', async () => {
  const started = Date.now();
  let calls = 0;
  const result = await searchPublic({ place: '深圳' }, {
    now,
    deadlineAt: started + 30,
    fetchImpl: async (url, { signal }) => {
      calls++;
      return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    },
  });
  assert.ok(Date.now() - started < 1000);
  assert.equal(calls, 5);
  assert.equal(result.ok, false);
  assert.equal(result.error, 'public_sources_unavailable');
  assert.deepEqual(result.items, []);
  assert.deepEqual(result.providerStatuses, expectedProviderStatuses('error', 'error', 'error', 'error'));
  assert.ok(result.warnings.every(warning => warning.includes('超时')));
});

test('partial provider failure keeps successful evidence and marks only failed sources as errors', async () => {
  const calls = [];
  const result = await searchPublic({ place: '深圳', start: '2026-11-01', end: '2026-11-27' }, {
    now,
    fetchImpl: async url => {
      calls.push(url);
      return url.includes('api.openalex.org') ? json({ results: [openAlexWork()] }) : json({ error: 'unavailable' }, 503);
    },
  });
  assert.equal(calls.length, 5);
  assert.equal(result.ok, true);
  assert.equal(Object.hasOwn(result, 'error'), false);
  assert.deepEqual(result.items.map(item => item.source), ['OpenAlex']);
  assert.deepEqual(result.providerStatuses, expectedProviderStatuses('error', 'error', 'error', 'ok'));
  assert.equal(result.warnings.filter(warning => warning.includes('Wikimedia Commons')).length, 2);
  assert.equal(result.warnings.length, 4);
  assert.deepEqual(Object.keys(result).sort(), ['items', 'ok', 'providerStatuses', 'query', 'warnings']);
});

test('providerStatuses distinguishes ok, empty and error sources in provider order', async () => {
  const result = await searchPublic({ place: '深圳' }, {
    now,
    fetchImpl: async url => {
      if (url.includes('zh.wikipedia.org')) return json(pages([wikiPage(1)]));
      if (url.includes('commons.wikimedia.org') || url.includes('api.openalex.org')) return emptyFetch(url);
      if (url.includes('api.gdeltproject.org')) return json({ error: 'unavailable' }, 503);
      throw new Error(`unexpected ${url}`);
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.items.map(item => item.source), ['维基百科']);
  assert.deepEqual(result.providerStatuses, expectedProviderStatuses('ok', 'empty', 'error', 'empty'));
  assert.ok(result.providerStatuses.every(provider => Object.keys(provider).length === 2));
});

test('Commons reports ok or empty when one media request succeeds and the other fails', async () => {
  for (const hasImage of [true, false]) {
    const result = await searchPublic({ place: '深圳' }, {
      now,
      fetchImpl: async url => {
        if (url.includes('commons.wikimedia.org')) {
          const video = new URL(url).searchParams.get('gsrsearch').includes('filetype:video');
          return video ? json({ error: 'unavailable' }, 503)
            : json(pages(hasImage ? [commonsPage(1, '2026-11-01 12:00:00')] : []));
        }
        return emptyFetch(url);
      },
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.providerStatuses, expectedProviderStatuses('empty', hasImage ? 'ok' : 'empty', 'empty', 'empty'));
    assert.equal(result.items.length, hasImage ? 1 : 0);
    assert.ok(result.warnings.some(warning => warning.includes('Wikimedia Commons 视频')));
  }
});

test('OpenAlex blocks a redirect to a malicious host without requesting it again', async () => {
  let openAlexCalls = 0;
  let maliciousCalls = 0;
  const result = await searchPublic({ place: '深圳', start: '2026-11-01', end: '2026-11-27' }, {
    now,
    fetchImpl: async url => {
      if (url.includes('api.openalex.org')) {
        openAlexCalls++;
        return new Response(null, { status: 302, headers: { Location: 'https://evil.example/works' } });
      }
      if (url.includes('evil.example')) maliciousCalls++;
      return emptyFetch(url);
    },
  });
  assert.equal(openAlexCalls, 1);
  assert.equal(maliciousCalls, 0);
  assert.deepEqual(result.providerStatuses, expectedProviderStatuses('empty', 'empty', 'empty', 'error'));
  assert.deepEqual(result.items, []);
  assert.ok(result.warnings.some(warning => warning.includes('OpenAlex') && /不可用|超时/.test(warning)));
});

test('GDELT skips pre-2017 ranges and reports its coverage boundary without a request', async () => {
  const calls = [];
  const result = await searchPublic({ place: '深圳', start: '2014-01-01', end: '2016-12-31' }, {
    fetchImpl: async url => { calls.push(url); return emptyFetch(url); }, now,
  });
  assert.deepEqual(result.items, []);
  assert.deepEqual(result.providerStatuses, expectedProviderStatuses('empty', 'empty', 'skipped', 'empty'));
  assert.equal(calls.length, 4);
  assert.ok(result.warnings.some(warning => warning.includes('GDELT 覆盖边界') && warning.includes('2017')));
});

test('GDELT skipped for an old range does not make three failed sources successful or cache the failure', async () => {
  const body = { place: '深圳', start: '2014-01-01', end: '2016-12-31' };
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return json({ error: 'unavailable' }, 503);
  };

  for (const expectedCalls of [4, 8]) {
    const result = await searchPublicCached(body, { fetchImpl, now });
    assert.equal(calls, expectedCalls, 'failed searches must retry with two Commons requests per attempt');
    assert.equal(result.ok, false);
    assert.equal(result.error, 'public_sources_unavailable');
    assert.deepEqual(result.items, []);
    assert.deepEqual(result.providerStatuses, expectedProviderStatuses('error', 'error', 'skipped', 'error'));
    assert.ok(result.warnings.some(warning => warning.includes('GDELT 覆盖边界') && warning.includes('2017')));
    assert.ok(PROVIDER_NAMES.filter(name => name !== 'GDELT 新闻')
      .every(name => result.warnings.some(warning => warning.includes(name))));
  }
});

test('GDELT HTTP 200 error envelope is an error while other empty sources keep the overall search successful', async () => {
  const result = await searchPublic({ place: '深圳' }, {
    now,
    fetchImpl: async url => url.includes('api.gdeltproject.org')
      ? json({ error: 'upstream envelope without articles' })
      : emptyFetch(url),
  });
  assert.equal(result.ok, true);
  assert.equal(Object.hasOwn(result, 'error'), false);
  assert.deepEqual(result.items, []);
  assert.deepEqual(result.providerStatuses, expectedProviderStatuses('empty', 'empty', 'error', 'empty'));
  assert.ok(result.warnings.some(warning => warning.includes('GDELT 新闻') && /不可用|超时/.test(warning)));
});

test('all provider error envelopes fail even when GDELT returns HTTP 200 without an articles array', async () => {
  const result = await searchPublic({ place: '深圳' }, {
    now,
    fetchImpl: async url => url.includes('api.gdeltproject.org')
      ? json({ error: 'upstream envelope without articles' })
      : json({ error: 'unavailable' }, 503),
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'public_sources_unavailable');
  assert.deepEqual(result.items, []);
  assert.deepEqual(result.providerStatuses, expectedProviderStatuses('error', 'error', 'error', 'error'));
  assert.ok(result.warnings.every(warning => /暂不可用|超时/.test(warning)));
});

test('GDELT clamps old ranges to the coverage floor and escapes quotes/backslashes', async () => {
  let newsUrl;
  const fetchImpl = async url => {
    if (url.includes('wikipedia') || url.includes('commons')) return json({ query: { pages: {} } });
    if (url.includes('api.openalex.org')) return json({ results: [] });
    newsUrl = new URL(url);
    return json({ articles: [] });
  };
  const result = await searchPublic({ place: 'A\\B "C"', start: '2010-01-01', end: '2026-11-27' }, { fetchImpl, now });
  assert.equal(newsUrl.searchParams.get('query'), '"A\\\\B \\"C\\""');
  assert.ok(newsUrl.searchParams.get('startdatetime') >= '20170101000000');
  assert.equal(newsUrl.searchParams.get('enddatetime'), '20261127235959');
  assert.ok(result.warnings.some(warning => warning.includes('覆盖边界')));
});

test('manual redirects reject protocol, host, port and credential changes', async () => {
  const blockedLocations = [
    'http://zh.wikipedia.org/w/api.php',
    'https://evil.example/w/api.php',
    'https://zh.wikipedia.org:444/w/api.php',
    'https://user:pass@zh.wikipedia.org/w/api.php',
  ];
  for (const location of blockedLocations) {
    let redirects = 0;
    const result = await searchPublic({ place: '深圳' }, {
      now,
      fetchImpl: async url => {
        if (url.includes('wikipedia')) {
          redirects++;
          return new Response(null, { status: 302, headers: { Location: location } });
        }
        return emptyFetch(url);
      },
    });
    assert.equal(redirects, 1, location);
    assert.deepEqual(result.providerStatuses, expectedProviderStatuses('error', 'empty', 'empty', 'empty'));
    assert.ok(result.warnings.some(warning => warning.includes('维基百科') && warning.includes('不可用')));
  }
});

test('an allowed same-endpoint redirect is followed manually', async () => {
  let wikiCalls = 0;
  const result = await searchPublic({ place: '深圳', url: 'https://evil.example/proxy' }, {
    now,
    fetchImpl: async url => {
      if (url.includes('wikipedia')) {
        wikiCalls++;
        return wikiCalls === 1
          ? new Response(null, { status: 302, headers: { Location: 'https://zh.wikipedia.org:443/w/api.php?format=json' } })
          : json(pages([wikiPage(1)]));
      }
      return emptyFetch(url);
    },
  });
  assert.equal(wikiCalls, 2);
  assert.deepEqual(result.providerStatuses, expectedProviderStatuses('ok', 'empty', 'empty', 'empty'));
  assert.equal(result.items.length, 1);
});

test('public upstream streams cancel immediately above 512 KiB', async () => {
  let cancelled = false;
  const result = await searchPublic({ place: '深圳' }, {
    now,
    fetchImpl: async url => {
      if (url.includes('wikipedia')) return new Response(new ReadableStream({
        start(controller) { controller.enqueue(new Uint8Array(512 * 1024 + 1)); },
        cancel() { cancelled = true; },
      }));
      return emptyFetch(url);
    },
  });
  assert.equal(cancelled, true);
  assert.deepEqual(result.providerStatuses, expectedProviderStatuses('error', 'empty', 'empty', 'empty'));
  assert.deepEqual(result.items, []);
  assert.ok(result.warnings.some(warning => warning.includes('维基百科')));
});

test(' eighteen results reserve Wiki/Commons/GDELT 6/6/6 with Commons 3 images and 3 videos', async () => {
  const fetchImpl = async url => {
    if (url.includes('wikipedia')) return json(pages(Array.from({ length: 8 }, (_, i) => wikiPage(i + 1))));
    if (url.includes('commons')) {
      const type = new URL(url).searchParams.get('gsrsearch').includes('filetype:video') ? 'video' : 'image';
      return json(pages(Array.from({ length: 8 }, (_, i) => commonsPage(i + 1, `2026-11-${String(i + 1).padStart(2, '0')} 12:00:00`, type))));
    }
    if (url.includes('api.openalex.org')) return json({ results: [] });
    return json({ articles: Array.from({ length: 8 }, (_, i) => ({
      title: `新闻${i}`, url: `https://example.com/${i}`, seendate: `202611${String(i + 1).padStart(2, '0')}120000`, domain: 'example.com',
    })) });
  };
  const result = await searchPublic({ place: '深圳' }, { fetchImpl, now });
  assert.equal(result.items.length, 18);
  const counts = Object.fromEntries(['history', 'image', 'video', 'news'].map(type => [type, result.items.filter(item => item.type === type).length]));
  assert.deepEqual(counts, { history: 6, image: 3, video: 3, news: 6 });
});

test('unused reserved slots are backfilled and URLs are deduplicated', async () => {
  const fetchImpl = async url => {
    if (url.includes('wikipedia')) return json(pages([wikiPage(1)]));
    if (url.includes('commons')) {
      const video = new URL(url).searchParams.get('gsrsearch').includes('filetype:video');
      const values = video
        ? [commonsPage(20, '2026-11-20 12:00:00', 'video'), commonsPage(21, '2026-11-21 12:00:00', 'video')]
        : Array.from({ length: 8 }, (_, i) => commonsPage(i + 1, `2026-11-${String(i + 1).padStart(2, '0')} 12:00:00`, 'image'));
      if (!video) values[1].imageinfo[0].descriptionurl = 'https://commons.wikimedia.org/wiki/File:shared';
      return json(pages(values));
    }
    if (url.includes('api.openalex.org')) return json({ results: [] });
    return json({ articles: [{ title: '共享链接', url: 'https://commons.wikimedia.org/wiki/File:shared', seendate: '20261125120000', domain: 'example.com' }] });
  };
  const result = await searchPublic({ place: '深圳' }, { fetchImpl, now });
  assert.equal(result.items.length, 11);
  assert.equal(result.items.filter(item => item.type === 'image').length, 8);
  assert.equal(result.items.filter(item => item.type === 'video').length, 2);
  assert.equal(result.items.filter(item => item.type === 'news').length, 0);
  assert.equal(new Set(result.items.map(item => item.url)).size, result.items.length);
});

test('complete dates sort descending, imprecise dates follow and carry a warning label', async () => {
  const fetchImpl = async url => {
    if (url.includes('wikipedia')) return json(pages([wikiPage(1)]));
    if (url.includes('commons')) return json(pages([
      commonsPage(1, '2026-11-01 12:00:00'),
      commonsPage(2, '2026-11-20 12:00:00'),
      commonsPage(3, '2026-11-10 12:00:00'),
    ]));
    if (url.includes('api.openalex.org')) return json({ results: [] });
    return json({ articles: [
      { title: '旧新闻', url: 'https://example.com/old', seendate: '20261105090000', domain: 'example.com' },
      { title: '新新闻', url: 'https://example.com/new', seendate: '20261125090000', domain: 'example.com' },
    ] });
  };
  const result = await searchPublic({ place: '深圳' }, { fetchImpl, now });
  assert.deepEqual(result.items.map(item => item.date), ['2026-11-25', '2026-11-20', '2026-11-10', '2026-11-05', '2026-11-01', '']);
  assert.match(result.items.at(-1).dateNote, /未核验/);
});

test('result text and link fields are bounded', async () => {
  const fetchImpl = async url => {
    if (url.includes('wikipedia')) return json(pages([wikiPage(1, 'x'.repeat(1000), 'y'.repeat(3000))]));
    if (url.includes('commons')) return json(pages([commonsPage(2, '2026-11-02 12:00:00')]));
    if (url.includes('api.openalex.org')) return json({ results: [] });
    return json({ articles: [] });
  };
  const result = await searchPublic({ place: '深圳' }, { fetchImpl, now });
  for (const item of result.items) {
    assert.ok(item.title.length <= 180);
    assert.ok(item.description.length <= 700);
    assert.ok(item.url.length <= 2048);
    assert.ok(item.source.length <= 80);
    assert.ok(!item.thumbnail || item.thumbnail.length <= 2048);
  }
});

test('256 KiB malicious unmatched tags are bounded before linear cleanup', async () => {
  const malicious = '<'.repeat(256 * 1024);
  const fetchImpl = async url => {
    if (url.includes('wikipedia')) return json(pages([wikiPage(1, '深圳历史', malicious)]));
    return emptyFetch(url);
  };
  const started = performance.now();
  const result = await searchPublic({ place: '深圳' }, { fetchImpl, now });
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 1000, `cleanup took ${elapsed.toFixed(1)} ms`);
  assert.equal(result.items[0].description, '<'.repeat(700));
});

test('shared 12-second-style deadline keeps already completed evidence and warns on hangs', async () => {
  const started = Date.now();
  const result = await searchPublic({ place: '深圳' }, {
    now,
    deadlineAt: started + 40,
    fetchImpl: async (url, { signal }) => {
      if (url.includes('wikipedia')) return json(pages([wikiPage(1)]));
      if (url.includes('commons')) return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      if (url.includes('api.openalex.org')) return json({ results: [] });
      return json({ articles: [] });
    },
  });
  assert.ok(Date.now() - started < 1000);
  assert.deepEqual(result.providerStatuses, expectedProviderStatuses('ok', 'error', 'empty', 'empty'));
  assert.deepEqual(result.items.map(item => item.type), ['history']);
  assert.ok(result.warnings.some(warning => warning.includes('Wikimedia Commons') && warning.includes('超时')));
});

test('normalized cache key coalesces single-flight and cache hits make zero upstream requests', async () => {
  let calls = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const fetchImpl = async url => {
    calls++;
    await gate;
    return url.includes('wikipedia') ? json(pages([wikiPage(1)])) : emptyFetch(url);
  };
  const first = searchPublicCached({ place: ' 深圳 ', keyword: '' }, { fetchImpl, now });
  const second = searchPublicCached({ place: '深圳', keyword: '  ' }, { fetchImpl, now });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 5);
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.items.length, 1);
  assert.equal(b.items.length, 1);
  await searchPublicCached({ place: '深圳', start: '', end: '' }, { fetchImpl, now });
  assert.equal(calls, 5);
});

test('failed searches retry without a failure cache and cache only after recovery', async () => {
  const body = { place: '深圳' };
  let calls = 0;
  let recovered = false;
  const fetchImpl = async url => {
    calls++;
    if (recovered && url.includes('api.openalex.org')) return json({ results: [openAlexWork()] });
    return json({ error: 'unavailable' }, 503);
  };

  const [failed, coalesced] = await Promise.all([
    searchPublicCached(body, { fetchImpl, now }),
    searchPublicCached(body, { fetchImpl, now }),
  ]);
  assert.strictEqual(failed, coalesced);
  assert.equal(failed.ok, false);
  assert.equal(failed.error, 'public_sources_unavailable');
  assert.equal(calls, 5, 'pending failures still coalesce');

  const retried = await searchPublicCached(body, { fetchImpl, now });
  assert.equal(retried.ok, false);
  assert.equal(retried.error, 'public_sources_unavailable');
  assert.equal(calls, 10, 'the next request must retry every upstream');

  recovered = true;
  const success = await searchPublicCached(body, { fetchImpl, now });
  assert.equal(success.ok, true);
  assert.deepEqual(success.items.map(item => item.source), ['OpenAlex']);
  assert.deepEqual(success.providerStatuses, expectedProviderStatuses('error', 'error', 'error', 'ok'));
  assert.equal(calls, 15);

  const cached = await searchPublicCached(body, { fetchImpl: async () => { throw new Error('unexpected_cache_miss'); }, now });
  assert.strictEqual(cached, success);
  assert.equal(calls, 15, 'only the recovered successful result is cached');
});

test('a caller cancelled while alone leaves the shared promise available to later callers', async () => {
  let calls = 0;
  let release;
  const upstreamSignals = [];
  const gate = new Promise(resolve => { release = resolve; });
  const fetchImpl = async (url, { signal }) => {
    calls++;
    upstreamSignals.push(signal);
    await gate;
    return url.includes('wikipedia') ? json(pages([wikiPage(1)])) : emptyFetch(url);
  };
  const controller = new AbortController();
  const reason = new Error('sole_caller_left');
  const first = searchPublicCached({ place: ' 深圳 ', keyword: '' }, {
    fetchImpl, now, signal: controller.signal,
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 5);

  controller.abort(reason);
  await assert.rejects(first, error => error === reason);
  assert.equal(calls, 5);
  assert.ok(upstreamSignals.every(signal => !signal.aborted));

  const second = searchPublicCached({ place: '深圳', keyword: '  ' }, { fetchImpl, now });
  const third = searchPublicCached({ place: '深圳', start: '', end: '' }, { fetchImpl, now });
  assert.strictEqual(second, third, 'later callers must receive the same in-flight promise');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 5, 'joining after cancellation must not start another upstream');
  assert.equal(upstreamSignals.length, 5);

  release();
  const [secondResult, thirdResult] = await Promise.all([second, third]);
  assert.strictEqual(secondResult, thirdResult);
  assert.equal(secondResult.ok, true);
  assert.deepEqual(secondResult.items.map(item => item.type), ['history']);
  assert.equal(calls, 5);

  const cached = await searchPublicCached({ place: '深圳' }, { fetchImpl, now });
  assert.strictEqual(cached, secondResult);
  assert.equal(calls, 5);
});

test('cancelling one coalesced caller does not abort shared upstream or its peer', async () => {
  let calls = 0;
  let release;
  const upstreamSignals = [];
  const gate = new Promise(resolve => { release = resolve; });
  const fetchImpl = async (url, { signal }) => {
    calls++;
    upstreamSignals.push(signal);
    await gate;
    return url.includes('wikipedia') ? json(pages([wikiPage(1)])) : emptyFetch(url);
  };
  const firstController = new AbortController();
  const first = searchPublicCached({ place: '深圳' }, { fetchImpl, now, signal: firstController.signal });
  const second = searchPublicCached({ place: '深圳' }, { fetchImpl, now });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 5);
  firstController.abort(new Error('caller_left'));
  await assert.rejects(first, /caller_left/);
  assert.ok(upstreamSignals.every(signal => !signal.aborted));
  release();
  const result = await second;
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].type, 'history');
  assert.equal(calls, 5);
  const cached = await searchPublicCached({ place: '深圳' }, { fetchImpl, now });
  assert.equal(cached.items.length, 1);
  assert.equal(calls, 5);
});

test('cache expires after ten minutes and evicts beyond 100 normalized keys', async () => {
  const realNow = Date.now;
  let clock = 1_000;
  Date.now = () => clock;
  let calls = 0;
  const fetchImpl = async url => { calls++; return emptyFetch(url); };
  try {
    await searchPublicCached({ place: '深圳' }, { fetchImpl, now });
    assert.equal(calls, 5);
    clock += 10 * 60 * 1000 + 1;
    await searchPublicCached({ place: '深圳' }, { fetchImpl, now });
    assert.equal(calls, 10);
  } finally { Date.now = realNow; }

  clearSearchCache();
  calls = 0;
  const immediateFetch = async url => { calls++; return emptyFetch(url); };
  for (let i = 0; i < 101; i++) await searchPublicCached({ place: `地点${i}` }, { fetchImpl: immediateFetch, now });
  assert.equal(calls, 505);
  await searchPublicCached({ place: '地点0' }, { fetchImpl: immediateFetch, now });
  assert.equal(calls, 510, 'oldest key was evicted');
  await searchPublicCached({ place: '地点100' }, { fetchImpl: immediateFetch, now });
  assert.equal(calls, 510, 'newest key remains cached');
});

// ---- normalizeClientEvidence: the browser-fed OpenAlex channel ----
// The edge runtime is mainland-hosted and cannot reach api.openalex.org, so the
// browser pre-fetches OpenAlex works and hands them back through `evidence`.
// Real OpenAlex records point at publisher domains, so sanitization must be the
// shared canonicalLink/cleanText/validDay validators, NOT a host allowlist.

test('normalizeClientEvidence accepts real publisher-domain urls with the shared validators', () => {
  const items = normalizeClientEvidence([
    { title: '深圳前海城市扩张遥感监测', url: 'https://arxiv.org/abs/2401.00001', date: '2026-11-05', description: '基于 2015 至 2025 年影像的建成区扩张分析。' },
    { title: 'Pearl River Delta megacity dynamics', url: 'https://doi.org/10.1000/shenzhen', date: '2026-10-20', source: 'Springer' },
    { title: '粤港澳大湾区城市群演变', url: 'https://LINK.Springer.com:443/article?b=2&a=1#fig' },
  ]);
  assert.equal(items.length, 3, 'arxiv/doi/springer links must never be rejected by a host allowlist');
  assert.deepEqual(items.map(item => item.url), [
    'https://arxiv.org/abs/2401.00001',
    'https://doi.org/10.1000/shenzhen',
    'https://link.springer.com/article?b=2&a=1',
  ]);
  assert.deepEqual(items.map(item => item.date), ['2026-11-05', '2026-10-20', '']);
  assert.deepEqual(items.map(item => item.source), ['arxiv.org', 'Springer', 'link.springer.com']);
  for (const item of items) assert.equal(item.type, 'history');
  // Titles go through the same cleanText as upstream records: tags/entities stripped.
  const [cleaned] = normalizeClientEvidence([{ title: ' <b>深圳&nbsp;研究</b> ', url: 'https://arxiv.org/abs/x' }]);
  assert.equal(cleaned.title, '深圳 研究');
});

test('normalizeClientEvidence rejects garbage, unsafe urls, invalid dates and dedupes or caps entries', () => {
  // Non-arrays and every non-object element degrade to nothing, never throw.
  for (const garbage of [undefined, null, 'evidence', 42, { 0: { title: 'T', url: 'https://a.test/' } }]) {
    assert.deepEqual(normalizeClientEvidence(garbage), [], `garbage input ${String(garbage)}`);
  }
  assert.deepEqual(normalizeClientEvidence([null, 42, 'x', [], true, () => {}]), []);
  // Missing or blank title is rejected.
  assert.deepEqual(normalizeClientEvidence([{}, { title: '', url: 'https://a.test/1' }, { title: '   ', url: 'https://a.test/2' }]), []);
  // Non-http(s) schemes and malformed urls are rejected.
  for (const url of ['javascript:alert(1)', 'ftp://a.test/x', 'data:text/html,x', '/relative/path', 'not a url', '']) {
    assert.deepEqual(normalizeClientEvidence([{ title: 'T', url }]), [], `url ${url}`);
  }
  // An uppercase https url is still real evidence: it canonicalizes instead of vanishing.
  const [upper] = normalizeClientEvidence([{ title: 'T', url: 'HTTPS://ArXiv.ORG/abs/X' }]);
  assert.equal(upper.url, 'https://arxiv.org/abs/X');
  // Userinfo is rejected: neither an embedded-allowlist-host nor a credential form passes.
  assert.deepEqual(normalizeClientEvidence([{ title: 'T', url: 'https://api.openalex.org@evil.test/works' }]), []);
  assert.deepEqual(normalizeClientEvidence([{ title: 'T', url: 'https://user:pass@evil.test/x' }]), []);
  // A path-style embed survives only as the attacker's own host — it can never
  // be rendered as api.openalex.org (the historical link-spoofing vector).
  const [embedded] = normalizeClientEvidence([{ title: 'T', url: 'https://evil.com/https://api.openalex.org/works' }]);
  assert.ok(embedded);
  assert.equal(new URL(embedded.url).hostname, 'evil.com');
  // Over-long urls (> 2048) are rejected.
  assert.deepEqual(normalizeClientEvidence([{ title: 'T', url: `https://a.test/${'x'.repeat(2100)}` }]), []);
  // Dates must pass validDay, otherwise they degrade to '' rather than disappear.
  const dated = normalizeClientEvidence([
    { title: '月份', url: 'https://a.test/1', date: '2026-11' },
    { title: '非闰年', url: 'https://a.test/2', date: '2025-02-29' },
    { title: '越界日', url: 'https://a.test/3', date: '2026-11-31' },
    { title: '非字符串', url: 'https://a.test/4', date: 20260101 },
  ]);
  assert.equal(dated.length, 4);
  assert.deepEqual(dated.map(item => item.date), ['', '', '', '']);
  // Duplicate canonical urls: hash stripping and case/port canonicalization count as the same link.
  const deduped = normalizeClientEvidence([
    { title: '第一', url: 'https://a.test/1' },
    { title: '第二', url: 'https://a.test/1#extra' },
    { title: '第三', url: 'https://A.TEST:443/1' },
  ]);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].title, '第一');
  // More than six valid entries are capped to the first six.
  const many = normalizeClientEvidence(Array.from({ length: 9 }, (_, i) => ({ title: `T${i}`, url: `https://h${i}.test/` })));
  assert.equal(many.length, 6);
  assert.deepEqual(many.map(item => item.title), ['T0', 'T1', 'T2', 'T3', 'T4', 'T5']);
  // Field caps: title 180, description 400, source 80.
  const [bounded] = normalizeClientEvidence([{
    title: '标'.repeat(300),
    url: 'https://a.test/long',
    description: '描'.repeat(900),
    source: 's'.repeat(120),
  }]);
  assert.equal(bounded.title.length, 180);
  assert.equal(bounded.description.length, 400);
  assert.equal(bounded.source.length, 80);
});

// ---- DOAJ / Crossref / browser-direct stage ----
// The mainland browser-direct evidence stage now fans out to three CORS-open,
// China-reachable sources (OpenAlex, DOAJ, Crossref) instead of betting only on
// the now-throttled OpenAlex `?search=`. Every literal below is copied from
// functions/search.js.

const liveSignal = () => new AbortController().signal;

function doajRecord(overrides = {}) {
  const { bibjson = {}, ...record } = overrides;
  return {
    id: 'S000000001',
    ...record,
    bibjson: {
      title: 'DOAJ 深圳前海研究',
      abstract: '基于遥感影像的前海扩张分析。',
      year: 2021,
      journal: { title: '遥感学报' },
      author: [{ name: '张三' }, { name: '李四' }],
      link: [{ url: 'https://example.com/landing' }, { type: 'fulltext', url: 'https://example.com/fulltext' }],
      ...bibjson,
    },
  };
}

function crossrefWork(overrides = {}) {
  return {
    DOI: '10.1000/CREF.1',
    title: ['Crossref 深圳研究'],
    URL: 'https://example.com/crossref/1',
    issued: { 'date-parts': [[2021, 5, 12]] },
    author: [{ given: 'San', family: 'Zhang' }],
    'container-title': ['Journal of Testing'],
    'is-referenced-by-count': 7,
    type: 'journal-article',
    ...overrides,
  };
}

async function redirectOutcome(build, location) {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    if (calls === 1) {
      return location === undefined
        ? new Response(null, { status: 302 })
        : new Response(null, { status: 302, headers: { Location: location } });
    }
    return json({ results: [], message: { items: [] } });
  };
  let rejected = null;
  try { await build(fetchImpl); } catch (error) { rejected = error.message; }
  return { calls, rejected };
}

test('searchDoaj builds the exact bibjson.year path query with pageSize=6', async () => {
  const calls = [];
  const fetchImpl = async url => { calls.push(url); return json({ results: [] }); };
  await searchDoaj({ place: '深圳', keyword: '前海', start: '2020-01-01', end: '2023-12-31' }, { fetchImpl, signal: liveSignal() });
  const statement = '深圳 前海 AND bibjson.year:[2020 TO 2023]';
  assert.equal(calls.length, 1);
  assert.equal(calls[0], `https://doaj.org/api/search/articles/${encodeURIComponent(statement)}?pageSize=6`);
  const url = new URL(calls[0]);
  assert.equal(url.origin, 'https://doaj.org');
  assert.equal(decodeURIComponent(url.pathname.slice('/api/search/articles/'.length)), statement);
  assert.equal(url.searchParams.get('pageSize'), '6');
});

// 区间顺序由 normalizeSearchInput 负责（它把 start>end 换好序），searchDoaj 里也留
// 了同一条 min/max：反转的 Lucene 区间不会报错，而是 200 空结果，和「源不可用」
// 长得一模一样——这正是要消灭的静默失败。
test('searchDoaj defaults the 1900-2100 window and orders any range it is handed', async () => {
  const calls = [];
  const fetchImpl = async url => { calls.push(url); return json({ results: [] }); };
  const decoded = index => decodeURIComponent(new URL(calls[index]).pathname.slice('/api/search/articles/'.length));
  await searchDoaj({ place: '深圳' }, { fetchImpl, signal: liveSignal() });
  await searchDoaj(normalizeSearchInput({ place: '深圳', start: '2025-06-01', end: '2020-01-01' }), { fetchImpl, signal: liveSignal() });
  await searchDoaj({ place: '深圳', start: '2025-06-01', end: '2020-01-01' }, { fetchImpl, signal: liveSignal() });
  assert.equal(decoded(0), '深圳 AND bibjson.year:[1900 TO 2100]');
  assert.equal(decoded(1), '深圳 AND bibjson.year:[2020 TO 2025]');
  // normalizeSearchInput already swaps, so this branch is unreachable through the
  // app today. It stays because the failure it prevents is silent: [2025 TO 2020]
  // is a 200 with zero hits, indistinguishable from a source that is down.
  assert.equal(decoded(2), '深圳 AND bibjson.year:[2020 TO 2025]');
});

// DOAJ 把这段路径原样交给 Lucene 解析，所以访客自己写的词必须先脱掉查询语法，
// 只有固定的年份子句保留运算符；一个构造出来的地点绝不能变成字段通配查询。
test('searchDoaj strips Lucene query syntax from the visitor words and keeps only the fixed year clause', async () => {
  const ask = async input => {
    const calls = [];
    await searchDoaj(input, { fetchImpl: async url => { calls.push(url); return json({ results: [] }); }, signal: liveSignal() });
    assert.equal(calls.length, 1);
    const url = new URL(calls[0]);
    assert.equal(url.origin, 'https://doaj.org');
    assert.equal(url.searchParams.get('pageSize'), '6');
    return { statement: decodeURIComponent(url.pathname.slice('/api/search/articles/'.length)), href: url.href };
  };
  // 整串都是语法字符 ⇒ 什么都不剩 ⇒ 只发固定子句，不留悬空 AND。
  const crafted = await ask({ place: '"]*:*' });
  assert.equal(crafted.statement, 'bibjson.year:[1900 TO 2100]');
  assert.equal(crafted.href, 'https://doaj.org/api/search/articles/bibjson.year%3A%5B1900%20TO%202100%5D?pageSize=6');
  assert.equal(crafted.statement.includes('AND'), false);
  // 去掉固定子句后，一个查询语法字符都不剩——访客的词只能是不被解析的文本。
  const inert = crafted.statement.replace('bibjson.year:[1900 TO 2100]', '');
  for (const char of '[]{}()^~*?:&|/\\+-"\'') assert.equal(inert.includes(char), false, char);
  // 语法字符变成空格（并折叠），存活下来的词仍然只是文本，运算符全部消失。
  const mixed = await ask({ place: '深圳 ]]*:* 前海', keyword: 'a:b && c || d', start: '2020-01-01', end: '2023-12-31' });
  assert.equal(mixed.statement, '深圳 前海 a b c d AND bibjson.year:[2020 TO 2023]');
  assert.equal(mixed.href, 'https://doaj.org/api/search/articles/%E6%B7%B1%E5%9C%B3%20%E5%89%8D%E6%B5%B7%20a%20b%20c%20d%20AND%20bibjson.year%3A%5B2020%20TO%202023%5D?pageSize=6');
  // 词面本身（哪怕长得像运算符）不再是语法攻击面：scheme:// 与 + - 都被拆成词。
  const scheme = await ask({ place: 'titanic://host', keyword: 'a+b OR c-d' });
  assert.equal(scheme.statement, 'titanic host a b OR c d AND bibjson.year:[1900 TO 2100]');
});

test('searchDoaj forces an empty date, notes the year-only source and prefers fulltext links', async () => {
  const { items } = await searchDoaj({ place: '深圳' }, { fetchImpl: async () => json({ results: [doajRecord()] }), signal: liveSignal() });
  assert.equal(items.length, 1);
  const [item] = items;
  assert.equal(item.id, 'doaj:S000000001');
  assert.equal(item.type, 'history');
  assert.equal(item.source, 'DOAJ');
  assert.equal(item.date, '');
  assert.equal(item.datePrecision, 'unknown');
  assert.equal(item.dateNote, 'DOAJ bibjson.year 仅有年份，不标注具体日期');
  assert.equal(item.url, 'https://example.com/fulltext');
  assert.ok(item.description.startsWith('基于遥感影像的前海扩张分析。；'));
  assert.ok(item.description.includes('发表于 2021 年（DOAJ 仅提供年份）'));
  assert.ok(item.description.includes('作者：张三、李四'));
  assert.ok(item.description.includes('期刊：遥感学报'));
});

test('searchDoaj accepts a string year, omits missing metadata and drops records without a usable link', async () => {
  const { items } = await searchDoaj({ place: '深圳' }, { fetchImpl: async () => json({ results: [
    doajRecord({ bibjson: { title: '仅有年份', abstract: '', year: '2019', author: [], journal: { title: '' }, link: [{ url: 'https://example.com/a' }] } }),
    { id: 'no-bib' },
    doajRecord({ bibjson: { title: '', year: 2020, link: [{ url: 'https://example.com/b' }] } }),
    doajRecord({ id: '', bibjson: { title: '无 id', year: 2020, link: [{ url: 'https://example.com/c' }] } }),
    doajRecord({ bibjson: { title: '无链接', year: 2020, link: [] } }),
  ] }), signal: liveSignal() });
  assert.deepEqual(items.map(item => item.id), ['doaj:S000000001']);
  assert.equal(items[0].url, 'https://example.com/a');
  assert.equal(items[0].description, '发表于 2019 年（DOAJ 仅提供年份）');
});

test('searchCrossref uses the works endpoint with bibliographic query, rows, select and date filters', async () => {
  const calls = [];
  const fetchImpl = async url => { calls.push(new URL(url)); return json({ message: { items: [crossrefWork()] } }); };
  const { items } = await searchCrossref({ place: '深圳', keyword: '前海', start: '2020-01-01', end: '2023-12-31' }, { fetchImpl, signal: liveSignal() });
  assert.equal(calls.length, 1);
  const url = calls[0];
  assert.equal(url.origin, 'https://api.crossref.org');
  assert.equal(url.pathname, '/works');
  assert.equal(url.searchParams.get('query.bibliographic'), '深圳 前海');
  assert.equal(url.searchParams.get('rows'), '6');
  assert.equal(url.searchParams.get('select'), 'DOI,title,author,issued,container-title,URL,is-referenced-by-count,type');
  assert.equal(url.searchParams.get('filter'), 'from-pub-date:2020-01-01,until-pub-date:2023-12-31');
  const [item] = items;
  assert.equal(item.id, 'crossref:10.1000/cref.1');
  assert.equal(item.source, 'Crossref');
  assert.equal(item.type, 'history');
  assert.equal(item.date, '2021-05-12');
  assert.equal(item.datePrecision, 'day');
  assert.equal(item.dateNote, 'Crossref issued date-parts（完整年月日）');
  assert.equal(item.url, 'https://example.com/crossref/1');
  assert.equal(item.description.includes('发表于'), false);
  assert.equal(item.description, '作者：San Zhang；出处：Journal of Testing；被引 7 次');
});

test('searchCrossref emits only the supplied pub-date filter edges', async () => {
  const calls = [];
  const fetchImpl = async url => { calls.push(new URL(url)); return json({ message: { items: [] } }); };
  await searchCrossref({ place: '深圳', start: '2020-01-01' }, { fetchImpl, signal: liveSignal() });
  await searchCrossref({ place: '深圳', end: '2023-12-31' }, { fetchImpl, signal: liveSignal() });
  await searchCrossref({ place: '深圳' }, { fetchImpl, signal: liveSignal() });
  assert.equal(calls[0].searchParams.get('filter'), 'from-pub-date:2020-01-01');
  assert.equal(calls[1].searchParams.get('filter'), 'until-pub-date:2023-12-31');
  assert.equal(calls[2].searchParams.get('filter'), null);
});

test('searchCrossref keeps an empty date and a year note unless issued gives a complete year-month-day', async () => {
  const { items } = await searchCrossref({ place: '深圳' }, { fetchImpl: async () => json({ message: { items: [
    crossrefWork({ DOI: '10.1/Y', issued: { 'date-parts': [[2019]] } }),
    crossrefWork({ DOI: '10.1/YM', issued: { 'date-parts': [[2019, 7]] } }),
    crossrefWork({ DOI: '10.1/YMD', issued: { 'date-parts': [[2019, 7, 4]] } }),
  ] } }), signal: liveSignal() });
  assert.deepEqual(items.map(item => item.date), ['', '', '2019-07-04']);
  assert.deepEqual(items.map(item => item.datePrecision), ['unknown', 'unknown', 'day']);
  assert.deepEqual(items.map(item => item.dateNote), [
    'Crossref 仅提供年份，不标注具体日期',
    'Crossref 仅提供年份，不标注具体日期',
    'Crossref issued date-parts（完整年月日）',
  ]);
  assert.ok(items[0].description.includes('发表于 2019 年（Crossref 未给出完整日期）'));
  assert.ok(items[1].description.includes('发表于 2019 年（Crossref 未给出完整日期）'));
  assert.equal(items[2].description.includes('发表于'), false);
  assert.deepEqual(items.map(item => item.id), ['crossref:10.1/y', 'crossref:10.1/ym', 'crossref:10.1/ymd']);
});

test('searchCrossref drops records without a title, doi or link and falls back to the doi.org url', async () => {
  const { items } = await searchCrossref({ place: '深圳' }, { fetchImpl: async () => json({ message: { items: [
    { DOI: '10.1/NOTITLE', issued: { 'date-parts': [[2020, 1, 1]] }, URL: 'https://example.com/x' },
    { title: ['无 DOI'], issued: { 'date-parts': [[2020, 1, 1]] }, URL: 'https://example.com/y' },
    crossrefWork({ DOI: '10.5/NOURL', title: ['DOI 兜底'], URL: '' }),
  ] } }), signal: liveSignal() });
  assert.equal(items.length, 1);
  assert.equal(items[0].url, 'https://doi.org/10.5/NOURL');
});

// ---- assertAllowedUpstream: the new pathnamePrefix form + preserved rejections ----

test('assertAllowedUpstream accepts any DOAJ path strictly under the articles prefix', async () => {
  const build = fetchImpl => searchDoaj({ place: '深圳' }, { fetchImpl, signal: liveSignal() });
  const allowed = await redirectOutcome(build, 'https://doaj.org/api/search/articles/deeper/path');
  assert.equal(allowed.rejected, null);
  assert.equal(allowed.calls, 2, 'a strictly-longer prefix target must be re-requested');
  const boundary = await redirectOutcome(build, 'https://doaj.org/api/search/articles/');
  assert.equal(boundary.rejected, 'blocked_upstream');
  assert.equal(boundary.calls, 1, 'a path equal to the prefix is not strictly longer');
  const outside = await redirectOutcome(build, 'https://doaj.org/api/search');
  assert.equal(outside.rejected, 'blocked_upstream');
});

test('assertAllowedUpstream still requires an exact pathname for the crossref works entry', async () => {
  const build = fetchImpl => searchCrossref({ place: '深圳' }, { fetchImpl, signal: liveSignal() });
  const exact = await redirectOutcome(build, 'https://api.crossref.org/works');
  assert.equal(exact.rejected, null);
  assert.equal(exact.calls, 2);
  for (const location of ['https://api.crossref.org/works/extra', 'https://api.crossref.org/other', 'https://token@api.crossref.org/works']) {
    const { calls, rejected } = await redirectOutcome(build, location);
    assert.equal(rejected, 'blocked_upstream', location);
    assert.equal(calls, 1, location);
  }
});

test('the new allowlist entries still reject scheme, port, credential and host-spoof changes', async () => {
  const build = fetchImpl => searchDoaj({ place: '深圳' }, { fetchImpl, signal: liveSignal() });
  for (const location of [
    'http://doaj.org/api/search/articles/x',
    'https://doaj.org:8443/api/search/articles/x',
    'https://user:pass@doaj.org/api/search/articles/x',
    'https://doaj.org.evil.example/api/search/articles/x',
    'https://evil.example/api/search/articles/x',
  ]) {
    const { calls, rejected } = await redirectOutcome(build, location);
    assert.equal(rejected, 'blocked_upstream', location);
    assert.equal(calls, 1, location);
  }
});

// ---- fetchPublicJson redirect policy ----

test('fetchPublicJson in follow mode reads an ok body directly without any 3xx handling', async () => {
  const seen = [];
  const fetchImpl = async (url, options) => { seen.push(options.redirect); return json({ results: [doajRecord()] }); };
  const { items } = await searchDoaj({ place: '深圳' }, { fetchImpl, signal: liveSignal(), redirect: 'follow' });
  assert.deepEqual(seen, ['follow']);
  assert.equal(items.length, 1);
});

test('fetchPublicJson in follow mode throws upstream_error and never chases a Location', async () => {
  let evil = 0;
  const fetchImpl = async url => {
    if (url.includes('evil.example')) evil++;
    return new Response(null, { status: 302, headers: { Location: 'https://evil.example/x' } });
  };
  await assert.rejects(searchDoaj({ place: '深圳' }, { fetchImpl, signal: liveSignal(), redirect: 'follow' }), /upstream_error/);
  assert.equal(evil, 0, 'follow mode must not re-request the Location the way manual mode does');
});

test('fetchPublicJson in follow mode turns a server error into upstream_error', async () => {
  await assert.rejects(
    searchCrossref({ place: '深圳' }, { fetchImpl: async () => json({ message: {} }, 503), signal: liveSignal(), redirect: 'follow' }),
    /upstream_error/,
  );
});

test('fetchPublicJson defaults to manual mode where a missing Location is refused', async () => {
  const build = fetchImpl => searchDoaj({ place: '深圳' }, { fetchImpl, signal: liveSignal() });
  const { calls, rejected } = await redirectOutcome(build, undefined);
  assert.equal(rejected, 'invalid_redirect');
  assert.equal(calls, 1);
});

// ---- collectBrowserEvidence ----

test('collectBrowserEvidence queries OpenAlex, DOAJ and Crossref in parallel with follow redirects', async () => {
  const seen = [];
  const fetchImpl = async (url, options) => {
    seen.push({ host: new URL(url).hostname, redirect: options.redirect });
    if (url.includes('api.openalex.org')) return json({ results: [openAlexWork({ title: 'OA 深圳' })] });
    if (url.includes('doaj.org')) return json({ results: [doajRecord({ bibjson: { title: 'DOAJ 深圳' } })] });
    if (url.includes('api.crossref.org')) return json({ message: { items: [crossrefWork({ title: ['CR 深圳'] })] } });
    throw new Error(`unexpected ${url}`);
  };
  const result = await collectBrowserEvidence({ place: '深圳', start: '2026-11-01', end: '2026-11-27' }, { fetchImpl, signal: liveSignal() });
  assert.deepEqual(seen.map(entry => entry.host).sort(), ['api.crossref.org', 'api.openalex.org', 'doaj.org']);
  assert.ok(seen.every(entry => entry.redirect === 'follow'));
  assert.deepEqual(result.collected, ['OpenAlex', 'DOAJ', 'Crossref']);
  assert.deepEqual(result.failed, []);
  assert.deepEqual(result.items.map(item => item.source), ['OpenAlex', 'DOAJ', 'Crossref']);
});

test('collectBrowserEvidence pins the documented per-source timeouts 3500/3000/3000', async () => {
  const delays = [];
  const realSetTimeout = globalThis.setTimeout;
  // Record the arm without disabling it: a stub that never fires the callback
  // would fail every source through the backstop and prove nothing about
  // labelling. The timers must stay live so healthy-empty answers resolve.
  globalThis.setTimeout = (fn, ms) => { delays.push(ms); return realSetTimeout(fn, ms); };
  let promise;
  try {
    promise = collectBrowserEvidence({ place: '深圳' }, {
      fetchImpl: async url => (url.includes('api.openalex.org') ? json({ results: [] }) : json({ results: [], message: { items: [] } })),
      signal: liveSignal(),
    });
  } finally { globalThis.setTimeout = realSetTimeout; }
  const result = await promise;
  assert.deepEqual(delays, [3500, 3000, 3000]);
  // Three sources that answered with nothing relevant are healthy, not 不可用:
  // `failed` feeds the copy that names unreachable sources to the visitor.
  assert.deepEqual(result.collected, []);
  assert.deepEqual(result.failed, []);
  assert.deepEqual(result.items, []);
});

test('collectBrowserEvidence cuts a hanging source at its own timeout without losing siblings', async () => {
  const started = Date.now();
  const hang = (input, { signal: sourceSignal }) => new Promise((_, reject) => {
    sourceSignal.addEventListener('abort', () => reject(sourceSignal.reason), { once: true });
  });
  const sources = [
    { name: 'Slow', timeoutMs: 40, run: hang },
    { name: 'Fast', timeoutMs: 5000, run: async () => ({ items: [{ url: 'https://fast.test/1', source: 'Fast' }] }) },
    { name: 'Empty', timeoutMs: 5000, run: async () => ({ items: [] }) },
  ];
  const result = await collectBrowserEvidence({ place: '深圳' }, { fetchImpl: async () => { throw new Error('unused'); }, signal: liveSignal(), sources });
  assert.ok(Date.now() - started < 2000, 'must resolve on the Slow timeout, not the Fast timeout');
  // Only the timed-out source is a failure. A source that answered with nothing
  // relevant belongs to neither list, so the copy never calls it 不可用.
  assert.deepEqual(result.collected, ['Fast']);
  assert.deepEqual(result.failed, ['Slow']);
  assert.deepEqual(result.items.map(item => item.url), ['https://fast.test/1']);
});

test('collectBrowserEvidence merges round-robin across buckets, dedupes canonical links and caps at maxItems', async () => {
  const sources = [
    { name: 'A', timeoutMs: 1000, run: async () => ({ items: [
      { url: 'https://dup.test/x' }, { url: 'https://a.test/2' }, { url: 'https://a.test/3' },
    ] }) },
    { name: 'B', timeoutMs: 1000, run: async () => ({ items: [
      { url: 'https://DUP.test/x#same' }, { url: 'https://b.test/2' },
    ] }) },
  ];
  const merged = await collectBrowserEvidence({ place: '深圳' }, { fetchImpl: async () => { throw new Error('unused'); }, signal: liveSignal(), sources });
  assert.deepEqual(merged.items.map(item => item.url), [
    'https://dup.test/x', 'https://b.test/2', 'https://a.test/2', 'https://a.test/3',
  ]);
  assert.deepEqual(merged.collected, ['A', 'B']);
  const capped = await collectBrowserEvidence({ place: '深圳' }, { fetchImpl: async () => { throw new Error('unused'); }, signal: liveSignal(), sources, maxItems: 2 });
  assert.deepEqual(capped.items.map(item => item.url), ['https://dup.test/x', 'https://b.test/2']);
});

test('collectBrowserEvidence propagates a caller abort by failing every source with no items', async () => {
  const controller = new AbortController();
  const captured = [];
  const fetchImpl = (url, { signal: sourceSignal }) => new Promise((_, reject) => {
    captured.push(sourceSignal);
    sourceSignal.addEventListener('abort', () => reject(sourceSignal.reason), { once: true });
  });
  const promise = collectBrowserEvidence({ place: '深圳' }, { fetchImpl, signal: controller.signal });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(captured.length, 3);
  assert.ok(captured.every(sourceSignal => !sourceSignal.aborted));
  controller.abort(new Error('caller_cancelled'));
  const result = await promise;
  assert.deepEqual(result.items, []);
  assert.deepEqual(result.collected, []);
  assert.deepEqual(result.failed, ['OpenAlex', 'DOAJ', 'Crossref']);
  assert.ok(captured.every(sourceSignal => sourceSignal.aborted));
});
