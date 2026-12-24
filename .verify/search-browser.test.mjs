import { launch, gotoApp, sleep, reporter } from './harness.mjs';

const { browser, page, errs } = await launch();
const { check, finish } = reporter();
const openSearch = () => page.$eval('#agent-stack [data-agent-tool="search"]', button => button.click());
const advanceClock = ms => page.evaluate(async ms => {
  await window.__advanceControlledClock(ms);
  await window.__advanceControlledClock(0);
}, ms);
const submitSearchForm = async () => {
  await page.evaluate(() => window.__beginSearchAttempt());
  await page.$eval('#agent-search-form', form => form.requestSubmit());
};
const waitForSearchIdle = () => page.waitForFunction(() =>
  document.getElementById('agent-quick-form').getAttribute('aria-busy') === 'false',
{ timeout: 10000, polling: 'mutation' });
const waitForNewAssistant = text => page.waitForFunction(expected =>
  window.__searchDelta().newAssistantBubbles.some(message => message.includes(expected)),
{ timeout: 10000, polling: 'mutation' }, text);
const waitForAnyNewAssistant = () => page.waitForFunction(() =>
  window.__searchDelta().newAssistantBubbles.length > 0,
{ timeout: 10000, polling: 'mutation' });
const searchDelta = () => page.evaluate(() => window.__searchDelta());
const clickStop = () => page.evaluate(() => {
  const button = [...document.querySelectorAll('#agent-quick-form button')]
    .find(candidate => candidate.textContent.trim() === '停止');
  if (!button) throw new Error('停止按钮未显示');
  button.click();
});
const waitForLocalRound = () => page.waitForFunction(() => window.__searchDelta().newLocalCalls === 3,
  { timeout: 10000, polling: 'mutation' });
const waitForServerCall = () => page.waitForFunction(() => window.__searchDelta().newRequests.length === 1,
  { timeout: 10000, polling: 'mutation' });
// Place + mock knobs for one search-form case. Each case starts from a clean stage baseline so
// DOAJ/Crossref never leak from the previous case, then layers only the knobs the case declares.
// 每个用例从干净的三源基线开始，避免上一轮的 doaj/crossref 模式串味。
const searchForm = (place, fields) => page.evaluate(([place, fields]) => {
  document.getElementById('agent-search-place').value = place;
  window.__resetSearchStages();
  Object.assign(window.__searchMock, fields);
}, [place, fields]);

// The virtual clock only moves through __advanceControlledClock, so a stage can be frozen
// mid-flight deterministically: advance to the boundary minus one, read, then step the last ms.
// 阶段一改为主源之外的并行取证：LOCAL_EVIDENCE_TIMEOUT_MS 仍是整段 6000ms 的总闸，
// 但每个源各自有更紧的超时（OpenAlex 3500、DOAJ/Crossref 3000），实际收束整轮的是最慢
// 的那个源的自身超时，而非 6000ms 总闸。
const LOCAL_DEADLINE_MS = 6000;
const OPENALEX_SOURCE_MS = 3500;
const DOAJ_SOURCE_MS = 3000;
const CROSSREF_SOURCE_MS = 3000;
const SERVER_DEADLINE_MS = 18000;
const OUTER_BUDGET_MS = 26000;
const BROWSER_EVIDENCE_WARNING = '服务端公开来源不可达，已使用浏览器直连采集的公开来源作为 AI 摘要依据。';
// 服务端 browser 层 provider 名（handler.ts）与客户端摘录卡 provider 名（agent.js extractiveResult）。
const BROWSER_PROVIDER_STATUS = '浏览器直连公开来源（OpenAlex / DOAJ / Crossref）';

try {
  await gotoApp(page);
  await page.evaluate(() => window.__app.showTheater('shenzhen'));
  await page.click('#agent-ball');
  await sleep(450);
  await openSearch();
  await sleep(200);

  const initial = await page.evaluate(() => ({
    visible: !document.getElementById('agent-search-form').classList.contains('hidden'),
    insideChat: document.getElementById('agent-stack').contains(document.getElementById('agent-search-form')),
    place: document.getElementById('agent-search-place').value,
    end: document.getElementById('agent-search-end').value,
    status: document.getElementById('agent-search-status').textContent,
  }));
  check('search form opens inside qwen chat', initial.visible && initial.insideChat);
  check('search form carries current place and release date', initial.place.includes('深圳') && initial.end === '2026-10-29', JSON.stringify(initial));
  check('search dock discloses the parallel three-source browser collection before the AI summary and the empty-time caveat',
    /浏览器先并行直连 OpenAlex、DOAJ、Crossref 取证/.test(initial.status)
    && /都没采到时再由服务端自查境外源/.test(initial.status) && /AI 只总结真正拿到的证据/.test(initial.status)
    && /不可用时退回原文摘录/.test(initial.status) && /地点命中站内资料时改用站内精选并标注/.test(initial.status)
    && /时间留空表示不限/.test(initial.status)
    && /近 3 个月/.test(initial.status) && !/未调用 AI/.test(initial.status), JSON.stringify(initial));

  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    // Isolate search/chat requests from speech synthesis triggered by assistant replies.
    window.__app.speak = () => {};
    const pixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
    const BROWSER_EVIDENCE_WARNING = '服务端公开来源不可达，已使用浏览器直连采集的公开来源作为 AI 摘要依据。';
    const AI_WARNING = '摘要由 AI 依据下列公开来源生成，可能存在不准确之处，请核对原始链接。';

    /* ---- stage b: the /functions/v1/app search response, server-sourced evidence ---- */
    const payload = place => ({
      ok: true,
      query: { place, keyword: '前海', start: '', end: '2026-10-29' },
      summary: '前海从滩涂逐步建设为城市新区。[1]',
      summaryKind: window.__searchMock.summaryKind,
      aiError: window.__searchMock.aiError,
      evidenceOrigin: window.__searchMock.evidenceOrigin,
      sources: [{ ref: 1, title: '深圳历史', url: 'https://example.com/history', source: '维基百科', type: 'history' }],
      items: [
        { id: 'h1', type: 'history', title: '深圳历史', description: '城市发展资料', date: '', url: 'https://example.com/history', source: '维基百科' },
        { id: 'i1', type: 'image', title: '前海旧照', description: '', date: '2014', url: 'https://example.com/image', thumbnail: pixel, source: 'Wikimedia Commons', license: 'CC BY-SA 4.0' },
        { id: 'v1', type: 'video', title: '前海航拍', description: '', date: '', url: 'https://example.com/video', thumbnail: pixel, source: 'Wikimedia Commons', license: 'CC BY 4.0' },
        { id: 'n1', type: 'news', title: '前海新闻', description: '', date: '2026-10-20', url: 'https://example.com/news', thumbnail: pixel, source: 'example.com' },
      ],
      providerStatuses: [{ name: '维基百科', status: 'ok' }],
      warnings: ['某来源暂不可用。'],
    });
    // The browser-evidence shape the function really returns: items and sources come back
    // from the client-supplied evidence, so the rendered card proves the round trip happened.
    const browserSourced = (body, state) => {
      const items = (Array.isArray(body.evidence) ? body.evidence : []).slice(0, 6).map((item, index) => ({
        id: `client:${index + 1}`, type: 'history', title: item.title, url: item.url,
        date: item.date, description: item.description, source: item.source,
      }));
      return {
        ok: true,
        query: { place: body.place, keyword: body.keyword || '', start: body.start || '', end: body.end || '' },
        items,
        sources: items.map((item, index) => ({ ref: index + 1, title: item.title, url: item.url, source: item.source, type: item.type })),
        summary: state.summaryKind === 'ai' ? '前海由滩涂逐步建设为城市新区，文献与影像互相印证。[1]' : '来源摘录：前海由滩涂逐步建设为城市新区。[1]',
        summaryKind: state.summaryKind, aiError: state.aiError, evidenceOrigin: 'browser',
        providerStatuses: [{ name: '维基百科', status: 'error' }, { name: '浏览器直连公开来源（OpenAlex / DOAJ / Crossref）', status: 'ok' }],
        warnings: [state.summaryKind === 'ai' ? AI_WARNING : '摘要为公开检索证据的原文摘录（extractive），供核对。', BROWSER_EVIDENCE_WARNING],
      };
    };

    /* ---- stage a: the browser-direct OpenAlex collection that always runs first ---- */
    const longAbstractIndex = () => {
      const index = {};
      for (let block = 0; block < 60; block++) {
        index[`前海资料段落${String(block).padStart(3, '0')}${'补'.repeat(6)}`] = [block];
      }
      return index;
    };
    const openAlexWork = (index, end) => ({
      id: `https://openalex.org/W100${index}`,
      title: `OpenAlex 深圳前海研究 ${index}`,
      publication_date: end,
      primary_location: { landing_page_url: `https://arxiv.org/abs/${index}` },
      authorships: [{ author: { display_name: '测试研究者' } }],
      cited_by_count: 3,
      abstract_inverted_index: { '前海': [0], '城市': [1], '研究': [2] },
    });
    const openAlexPayload = url => {
      const state = window.__searchMock;
      const filter = new URL(url).searchParams.get('filter') || '';
      const end = filter.match(/(?:^|,)to_publication_date:([^,]+)/)?.[1] || '2026-10-29';
      if (state.localMode === 'empty') return { results: [] };
      const results = [];
      for (let index = 1; index <= state.localCount; index++) {
        const work = openAlexWork(index, end);
        if (index === 1 && state.localLongAbstract) work.abstract_inverted_index = longAbstractIndex();
        results.push(work);
      }
      return { results };
    };
    // 阶段一现在并行问三个源，夹具须还原各自解析器真正读到的形状：DOAJ 用 bibjson、
    // Crossref 用 message.items，字段缺失就整条被丢弃，避免测试只覆盖 OpenAlex 的 results。
    const doajWork = index => ({
      id: `S${index}`,
      bibjson: {
        title: `DOAJ 深圳前海研究 ${index}`,
        year: '2026',
        journal: { title: '前海研究辑刊' },
        author: [{ name: '测试研究者' }],
        abstract: '前海由滩涂发展为城市新区。',
        link: [{ type: 'fulltext', url: `https://doaj.org/article/D${index}` }],
      },
    });
    const doajPayload = () => {
      const state = window.__searchMock;
      if (state.doajMode === 'empty') return { results: [] };
      const results = [];
      for (let index = 1; index <= state.doajCount; index++) results.push(doajWork(index));
      return { results };
    };
    const crossrefItem = index => ({
      DOI: `10.5000/cr${index}`,
      title: [`Crossref 深圳前海研究 ${index}`],
      URL: `https://doi.org/10.5000/cr${index}`,
      'container-title': ['前海城市论丛'],
      author: [{ given: '测', family: '试' }],
      issued: { 'date-parts': [[2026, 10, 20]] },
      'is-referenced-by-count': 5,
      type: 'journal-article',
    });
    const crossrefPayload = () => {
      const state = window.__searchMock;
      if (state.crossrefMode === 'empty') return { message: { items: [] } };
      const items = [];
      for (let index = 1; index <= state.crossrefCount; index++) items.push(crossrefItem(index));
      return { message: { items } };
    };
    const delayedResponse = (makeResponse, signal, delay, ignoreAbort = false) => {
      if (delay === 0) {
        if (!ignoreAbort && signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
        return Promise.resolve(makeResponse());
      }
      return new Promise((resolve, reject) => {
        let timer = null, settled = false;
        const cleanup = () => {
          if (timer !== null) clearTimeout(timer);
          signal?.removeEventListener('abort', abort);
        };
        const settle = (callback, value) => {
          if (settled) return;
          settled = true;
          cleanup();
          callback(value);
        };
        const abort = () => settle(reject, new DOMException('Aborted', 'AbortError'));
        if (!ignoreAbort && signal) {
          if (signal.aborted) { abort(); return; }
          signal.addEventListener('abort', abort, { once: true });
        }
        timer = setTimeout(() => settle(resolve, makeResponse()), delay);
      });
    };
    // Headers land immediately but the JSON body only arrives `delay` ms later. response.json()
    // is the one await in the pipeline carrying no stage deadline of its own, so this is what
    // makes the 26s outer budget observable instead of merely configured.
    const streamingResponse = (makeBody, delay) => {
      let streamController = null;
      const stream = new ReadableStream({ start(controller) { streamController = controller; } });
      setTimeout(() => {
        try {
          streamController.enqueue(new TextEncoder().encode(JSON.stringify(makeBody())));
          streamController.close();
        } catch { /* the body was already settled */ }
      }, delay);
      return new Response(stream, { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const reasonOf = signal => String(signal.reason?.message || signal.reason?.name || signal.reason || '');
    const trackAbort = (signal, bucket, target) => {
      if (!signal) return;
      const record = () => {
        const entry = { at: window.__controlledClockNow(), reason: reasonOf(signal) };
        bucket.push(entry);
        // 三条派生 signal 会按各自超时先后中止，仅看 bucket.at(-1) 分不清是哪个源，
        // 所以把中止时刻也盖到发起记录上，供阶段一超时用例精确定位。
        if (target) { target.aborted = true; target.abortAt = entry.at; target.abortReason = entry.reason; }
      };
      if (signal.aborted) { record(); return; }
      signal.addEventListener('abort', record, { once: true });
    };

    window.__searchMock = {
      calls: 0, requests: [], mode: 'success', delay: 0, signals: [], ignoreAbort: false,
      serverAbortAt: [], serverBodyDelay: 0,
      summaryKind: 'ai', aiError: null, evidenceOrigin: 'server',
      localMode: 'success', localDelay: 0, localIgnoreAbort: false, localCount: 1, localLongAbstract: false,
      // DOAJ / Crossref 默认空答：绝大多数既有用例只押 OpenAlex 命中，让 collected=['OpenAlex']，
      // 但每轮仍会真实发出三条请求，从而把 localCalls 抬到 3/轮，逼测试断言「一轮三源不重复」。
      doajMode: 'empty', doajDelay: 0, doajIgnoreAbort: false, doajCount: 3,
      crossrefMode: 'empty', crossrefDelay: 0, crossrefIgnoreAbort: false, crossrefCount: 3,
      localCalls: 0, localRequests: [], localSignals: [], localAbortAt: [],
      geocodeDelay: 0, geocodeIgnoreAbort: false, geocodeCalls: 0, geocodeSignals: [],
      seq: 0,
    };
    window.__resetSearchSummary = () => {
      const state = window.__searchMock;
      state.summaryKind = 'ai'; state.aiError = null; state.evidenceOrigin = 'server';
    };
    window.__resetSearchStages = () => {
      const state = window.__searchMock;
      state.mode = 'success'; state.delay = 0; state.ignoreAbort = false; state.serverBodyDelay = 0;
      state.localMode = 'success'; state.localDelay = 0; state.localIgnoreAbort = false;
      state.localCount = 1; state.localLongAbstract = false;
      state.doajMode = 'empty'; state.doajDelay = 0; state.doajIgnoreAbort = false; state.doajCount = 3;
      state.crossrefMode = 'empty'; state.crossrefDelay = 0; state.crossrefIgnoreAbort = false; state.crossrefCount = 3;
      state.geocodeDelay = 0; state.geocodeIgnoreAbort = false;
      window.__resetSearchSummary();
    };
    window.fetch = async (url, options) => {
      const rawUrl = String(url);
      let target = null;
      try { target = new URL(rawUrl, window.location.href); } catch { /* delegate malformed URLs */ }
      const state = window.__searchMock;
      const localKinds = { 'api.openalex.org': 'OpenAlex', 'doaj.org': 'DOAJ', 'api.crossref.org': 'Crossref' };
      const localKind = target && localKinds[target.hostname];
      if (localKind) {
        // 一轮取证 = 三条并行请求（每源一次，绝不重复），据此把 newLocalCalls 钉在 3。
        state.localCalls += 1;
        state.localSignals.push(options?.signal || null);
        const req = { url: target.href, at: window.__controlledClockNow(), seq: ++state.seq, kind: localKind, aborted: false };
        state.localRequests.push(req);
        trackAbort(options?.signal, state.localAbortAt, req);
        const mode = localKind === 'OpenAlex' ? state.localMode : localKind === 'DOAJ' ? state.doajMode : state.crossrefMode;
        const delay = localKind === 'OpenAlex' ? state.localDelay : localKind === 'DOAJ' ? state.doajDelay : state.crossrefDelay;
        const ignoreAbort = localKind === 'OpenAlex' ? state.localIgnoreAbort
          : localKind === 'DOAJ' ? state.doajIgnoreAbort : state.crossrefIgnoreAbort;
        return delayedResponse(() => {
          if (mode === 'error') return Response.json({ error: 'unavailable' }, { status: 503 });
          if (mode === 'bad-json') return new Response('{not-json', { status: 200, headers: { 'Content-Type': 'application/json' } });
          if (localKind === 'OpenAlex') return Response.json(openAlexPayload(target.href));
          if (localKind === 'DOAJ') return Response.json(doajPayload());
          return Response.json(crossrefPayload());
        }, options?.signal, delay, ignoreAbort);
      }
      if (target?.hostname === 'photon.komoot.io') {
        state.geocodeCalls += 1;
        state.geocodeSignals.push(options?.signal || null);
        const delay = state.geocodeDelay, ignoreAbort = state.geocodeIgnoreAbort;
        return delayedResponse(() => Response.json({ features: [] }), options?.signal, delay, ignoreAbort);
      }
      if (!rawUrl.includes('/functions/v1/app')) return original(url, options);
      const body = JSON.parse(options?.body || '{}');
      state.calls += 1;
      state.requests.push({ mode: body.mode, body, at: window.__controlledClockNow(), seq: ++state.seq });
      if (body.mode === 'chat') return Response.json({ ok: true, reply: '本地测试聊天回复。', action: null });
      if (body.mode !== 'search') return original(url, options);
      state.signals.push(options.signal);
      trackAbort(options.signal, state.serverAbortAt);
      const place = body.place;
      const mode = state.mode, delay = state.delay;
      if (mode === 'empty') return Response.json({
        ok: true, query: { place, keyword: '', start: '', end: '2026-10-29' },
        summary: null, summaryKind: null, aiError: null, evidenceOrigin: 'none',
        sources: [], items: [], providerStatuses: [], warnings: [],
      });
      if (mode === 'unavailable') return Response.json({ ok: false, error: 'public_sources_unavailable', evidenceOrigin: 'none', items: [], sources: [] });
      if (mode === 'rate_limited') return Response.json({ ok: false, error: 'rate_limited', evidenceOrigin: 'none', items: [], sources: [] }, { status: 429 });
      if (mode === 'error') return Response.json({ ok: false, error: 'upstream_error', evidenceOrigin: 'none' }, { status: 503 });
      if (mode === 'bad-json') return new Response('{not-json', { status: 200, headers: { 'Content-Type': 'application/json' } });
      // 站内精选资料层：公开来源全部不可达时服务端退回内部资料。条目没有 url → 渲染成无锚点的
      // 静态 div，绝不伪装成可核对的原始链接。'internal' 走 AI 摘要，'internal-extractive' 走无摘要
      // 摘录（head badge 才是 站内精选资料）。
      if (mode === 'internal' || mode === 'internal-extractive') {
        const internalItem = { id: 's1', type: 'history', title: '站内精选 · 前海拓荒', description: '本站编辑整理的前海开发时间线。', date: '', url: '', source: '站内精选资料' };
        return Response.json({
          ok: true, query: { place, keyword: body.keyword || '', start: '', end: '2026-10-29' },
          summary: mode === 'internal' ? '前海从滩涂逐步建设为城市新区。[1]' : null,
          summaryKind: mode === 'internal' ? 'ai' : 'extractive',
          aiError: mode === 'internal' ? null : 'not_configured',
          evidenceOrigin: 'internal',
          sources: [{ ref: 1, title: internalItem.title, url: '', source: '站内精选资料', type: 'history' }],
          items: [internalItem],
          providerStatuses: [{ name: '站内精选资料', status: 'ok' }],
          warnings: ['公开来源全部不可达，本次改用站内精选资料。'],
        });
      }
      if (mode === 'browser') {
        const result = browserSourced(body, state);
        if (state.serverBodyDelay > 0) return streamingResponse(() => result, state.serverBodyDelay);
        if (delay > 0) return delayedResponse(() => Response.json(result), options.signal, delay, state.ignoreAbort);
        return Response.json(result);
      }
      if (mode === 'partial') {
        const result = payload(place);
        return Response.json({
          ...result, ok: false, error: 'upstream_error', evidenceOrigin: 'server',
          summary: '已保留一条可核验资料。[1]',
          items: [result.items[0]], sources: [result.sources[0]], warnings: ['其他来源暂不可用。'],
        });
      }
      if (state.serverBodyDelay > 0) return streamingResponse(() => payload(place), state.serverBodyDelay);
      if (delay > 0) return delayedResponse(() => Response.json(payload(place)), options.signal, delay, state.ignoreAbort);
      return Response.json(payload(place));
    };
    // Only timers created after this point are virtual. Existing application loops keep running,
    // while the three search deadlines and the controlled upstream delays share one clock.
    const nativeSetTimeout = window.setTimeout.bind(window);
    const nativeClearTimeout = window.clearTimeout.bind(window);
    let now = 0, timerId = 0;
    const pending = new Map();
    window.__controlledClockNow = () => now;
    window.setTimeout = (fn, ms = 0, ...args) => {
      const id = ++timerId;
      pending.set(id, { fn: () => fn(...args), at: now + Number(ms) });
      return id;
    };
    window.clearTimeout = id => pending.delete(id);
    window.__advanceControlledClock = async ms => {
      const end = now + Number(ms);
      while (true) {
        const next = [...pending].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        pending.delete(next[0]); now = next[1].at; next[1].fn();
        for (let i = 0; i < 500; i++) await Promise.resolve();
      }
      now = end;
      for (let i = 0; i < 500; i++) await Promise.resolve();
    };
    window.__restoreTimers = () => { window.setTimeout = nativeSetTimeout; window.clearTimeout = nativeClearTimeout; };

    // Snapshot DOM identities, not text/counts: old cards and old bubbles must never satisfy a new request.
    window.__beginSearchAttempt = () => {
      const state = window.__searchMock;
      window.__searchAttempt = {
        cards: new Set(document.querySelectorAll('.agent-evidence')),
        assistantBubbles: new Set([...document.querySelectorAll('#agent-bubbles .agent-bub.agent')]
          .filter(node => !node.querySelector('.agent-typing'))),
        requests: state.requests.length,
        localCalls: state.localCalls,
        geocodeCalls: state.geocodeCalls,
      };
    };
    window.__searchDelta = () => {
      const before = window.__searchAttempt;
      if (!before) throw new Error('missing pre-request DOM snapshot');
      const state = window.__searchMock;
      const newCardNodes = [...document.querySelectorAll('.agent-evidence')].filter(card => !before.cards.has(card));
      const newBubbleNodes = [...document.querySelectorAll('#agent-bubbles .agent-bub.agent')]
        .filter(node => !before.assistantBubbles.has(node) && !node.querySelector('.agent-typing'));
      const newRequests = state.requests.slice(before.requests);
      const localRequests = state.localRequests.slice(before.localCalls);
      return {
        newCards: newCardNodes.map(card => ({
          text: card.textContent,
          title: card.querySelector('h3')?.textContent || '',
          headBadge: card.querySelector('.agent-evidence-head .agent-badge')?.textContent || '',
          summaryBadge: card.querySelector('.agent-evidence-summary .agent-badge')?.textContent || '',
          summary: card.querySelector('.agent-evidence-summary')?.textContent || '',
          summaryText: card.querySelector('.agent-evidence-summary p')?.textContent || '',
          citations: [...card.querySelectorAll('.agent-evidence-ref')].map(node => node.textContent),
          warnings: [...card.querySelectorAll('.agent-evidence-warning')].map(node => node.textContent),
          // 可核对的原始链接必须是锚点；站内条目是无 href 的静态 div，单独计数用于钉住「不造假链接」。
          sources: [...card.querySelectorAll('a.agent-evidence-source')].map(link => ({
            text: link.textContent, href: link.href, target: link.target, rel: link.rel,
          })),
          anchorSources: card.querySelectorAll('a.agent-evidence-source').length,
          staticEntries: card.querySelectorAll('div.agent-evidence-source-static').length,
          staticTexts: [...card.querySelectorAll('div.agent-evidence-source-static')].map(node => node.textContent),
          media: card.querySelectorAll('.agent-evidence-media a').length,
          video: !!card.querySelector('.agent-evidence-video'),
          locate: !!card.querySelector('[data-action="locate"]'),
          date: !!card.querySelector('[data-action="date"]'),
        })),
        newAssistantBubbles: newBubbleNodes.map(node => node.textContent),
        newBubbles: newBubbleNodes.map(node => ({
          text: node.textContent, badge: node.querySelector('.agent-badge')?.textContent || '',
        })),
        newRequests,
        newRequestSeqs: newRequests.map(call => call.seq),
        // Stage ordering uses one shared monotonic counter, because same-instant resolutions
        // do not move the virtual clock and would otherwise be indistinguishable.
        newLocalCalls: state.localCalls - before.localCalls,
        // 一轮 = 三条不同源的请求。rounds 把「没有第二轮」变成可直接断言的整数，
        // localKinds 钉住「每源各一次、不重复」。
        newLocalRounds: Math.round((state.localCalls - before.localCalls) / 3),
        localKinds: localRequests.map(call => call.kind).sort(),
        localRequests,
        newLocalSeqs: localRequests.map(call => call.seq),
        newGeocodeCalls: state.geocodeCalls - before.geocodeCalls,
        busy: document.getElementById('agent-quick-form').getAttribute('aria-busy'),
        formHidden: document.getElementById('agent-search-form').classList.contains('hidden'),
      };
    };
    // Assistant bubbles are typed out character by character on real time, while search deadlines run
    // on the virtual clock. Wait until the newest bubble stops growing before reading its full text.
    window.__waitReal = ms => new Promise(resolve => nativeSetTimeout(resolve, ms));
    window.__settleLastBubble = async () => {
      let previous = null;
      for (let attempt = 0; attempt < 90; attempt++) {
        const current = window.__searchDelta().newBubbles.at(-1) || null;
        if (current && previous && current.text === previous.text && current.text.length > 24) return current;
        previous = current;
        await window.__waitReal(100);
      }
      return window.__searchDelta().newBubbles.at(-1) || null;
    };
  });

  /* ---------------- quick-input routing: one search, stage a first, never twice ---------------- */

  await page.evaluate(() => window.__beginSearchAttempt());
  await page.type('#agent-quick-input', '帮我检索深圳城市变迁的资料');
  await page.$eval('#agent-quick-form', form => form.requestSubmit());
  await page.waitForFunction(() => window.__searchMock.requests.length === 1
    && window.__searchMock.localCalls === 3
    && document.getElementById('agent-quick-form').getAttribute('aria-busy') === 'false');
  const directSearch = await page.evaluate(() => ({
    requests: window.__searchMock.requests,
    local: window.__searchMock.localRequests,
    delta: window.__searchDelta(),
  }));
  check('explicit quick search sends search directly without chat', directSearch.requests.length === 1
    && directSearch.requests[0].mode === 'search' && !directSearch.requests.some(call => call.mode === 'chat'),
  JSON.stringify(directSearch.requests));
  check('explicit quick search extracts place and keyword', directSearch.requests[0].body.place.includes('深圳')
    && directSearch.requests[0].body.keyword.includes('城市变迁'), JSON.stringify(directSearch.requests[0]));
  check('stage a runs exactly one three-source round before the server POST and never repeats it',
    directSearch.delta.newLocalCalls === 3 && directSearch.delta.newLocalRounds === 1
    && directSearch.delta.localKinds.join(',') === 'Crossref,DOAJ,OpenAlex'
    && directSearch.delta.newLocalSeqs[0] < directSearch.delta.newRequestSeqs[0]
    && directSearch.local[0].url.includes('https://api.openalex.org/works'), JSON.stringify(directSearch.delta));
  await page.evaluate(() => window.__beginSearchAttempt());
  await page.type('#agent-quick-input', '帮我检索公开资料');
  await page.$eval('#agent-quick-form', form => form.requestSubmit());
  await page.waitForFunction(() => window.__searchMock.requests.length === 2
    && document.getElementById('agent-quick-form').getAttribute('aria-busy') === 'false');
  const defaultSearch = await page.evaluate(() => window.__searchMock.requests.at(-1));
  check('quick search without a place defaults to current Shenzhen', defaultSearch.mode === 'search'
    && defaultSearch.body.place.includes('深圳'), JSON.stringify(defaultSearch));

  const beforeGuide = await page.evaluate(() => ({ calls: window.__searchMock.calls, local: window.__searchMock.localCalls }));
  await page.evaluate(() => window.__beginSearchAttempt());
  await page.type('#agent-quick-input', '搜索功能怎么用');
  await page.$eval('#agent-quick-form', form => form.requestSubmit());
  await waitForNewAssistant('先在顶部搜索地点，再拖动底部时间轴');
  const guide = await page.evaluate(() => ({
    calls: window.__searchMock.calls,
    local: window.__searchMock.localCalls,
    messages: window.__searchDelta().newAssistantBubbles,
  }));
  check('search usage question stays in local guide without a browser evidence round or server requests',
    guide.calls === beforeGuide.calls && guide.local === beforeGuide.local
    && guide.messages.length === 1 && guide.messages[0].includes('先在顶部搜索地点，再拖动底部时间轴'),
  JSON.stringify({ beforeGuide, guide }));

  await page.evaluate(() => window.__beginSearchAttempt());
  await page.type('#agent-quick-input', '带我去搜索深圳');
  await page.$eval('#agent-quick-form', form => form.requestSubmit());
  await page.waitForFunction(() => document.getElementById('agent-quick-form').getAttribute('aria-busy') === 'false',
    { timeout: 10000, polling: 'mutation' });
  const navigation = await searchDelta();
  check('navigation phrasing does not trigger public search or browser evidence collection',
    !navigation.newRequests.some(call => call.mode === 'search') && navigation.newLocalCalls === 0,
  JSON.stringify(navigation));

  await page.evaluate(() => window.__beginSearchAttempt());
  await page.type('#agent-quick-input', '如何用扩展搜索找资料');
  await page.$eval('#agent-quick-form', form => form.requestSubmit());
  await page.waitForFunction(() => document.getElementById('agent-quick-form').getAttribute('aria-busy') === 'false',
    { timeout: 10000, polling: 'mutation' });
  const extensionGuide = await page.evaluate(() => {
    const bubble = [...document.querySelectorAll('#agent-bubbles .agent-bub.agent')]
      .find(node => !window.__searchAttempt.assistantBubbles.has(node) && !node.querySelector('.agent-typing'));
    return {
      requestModes: window.__searchDelta().newRequests.map(call => call.mode),
      localCalls: window.__searchDelta().newLocalCalls,
      badge: bubble?.querySelector('.agent-badge')?.textContent,
    };
  });
  check('extension search usage stays in local guide without search', !extensionGuide.requestModes.includes('search')
    && extensionGuide.localCalls === 0 && extensionGuide.badge === '内置向导', JSON.stringify(extensionGuide));

  await page.evaluate(() => window.__beginSearchAttempt());
  await page.type('#agent-quick-input', '搜索上海历史');
  await page.$eval('#agent-quick-form', form => form.requestSubmit());
  await page.waitForFunction(() => window.__searchDelta().newRequests.length === 1
    && window.__searchDelta().newLocalCalls === 3
    && document.getElementById('agent-quick-form').getAttribute('aria-busy') === 'false', { timeout: 10000, polling: 'mutation' });
  const shanghai = await searchDelta();
  const shanghaiLocalUrl = new URL(shanghai.localRequests[0].url);
  check('Shanghai quick search keeps Shanghai as the place in both stages', shanghai.newRequests.length === 1
    && shanghai.newRequests[0].mode === 'search' && shanghai.newRequests[0].body.place === '上海'
    && shanghaiLocalUrl.searchParams.get('search')?.includes('上海'), JSON.stringify(shanghai));

  await page.evaluate(() => window.__beginSearchAttempt());
  await page.type('#agent-quick-input', '查找泉州的港口资料');
  await page.$eval('#agent-quick-form', form => form.requestSubmit());
  await page.waitForFunction(() => window.__searchDelta().newRequests.length === 1
    && document.getElementById('agent-quick-form').getAttribute('aria-busy') === 'false', { timeout: 10000, polling: 'mutation' });
  const quanzhou = await searchDelta();
  check('unknown Quanzhou port query extracts place and keyword', quanzhou.newRequests.length === 1
    && quanzhou.newRequests[0].mode === 'search' && quanzhou.newRequests[0].body.place === '泉州'
    && quanzhou.newRequests[0].body.keyword.includes('港口'), JSON.stringify(quanzhou));

  /* ---------------- stage-a items become the clamped evidence body ---------------- */

  await openSearch();
  await searchForm('深圳', {
    mode: 'browser', summaryKind: 'ai', aiError: null, evidenceOrigin: 'browser',
    localMode: 'success', localDelay: 0, localCount: 7, localLongAbstract: true,
  });
  await page.evaluate(() => { document.getElementById('agent-search-keyword').value = '前海'; });
  await submitSearchForm();
  await advanceClock(250);
  await page.waitForFunction(() => {
    const delta = window.__searchDelta();
    return delta.newCards.length === 1 && delta.busy === 'false';
  }, { timeout: 10000, polling: 'mutation' });
  const evidenceDelta = await searchDelta();
  const evidenceCall = evidenceDelta.newRequests[0];
  const evidence = evidenceCall?.body?.evidence;
  if (!evidenceCall) throw new Error('浏览器证据用例未发起服务端请求：' + JSON.stringify(evidenceDelta));
  check('stage-a items are submitted as evidence after exactly one three-source round',
    evidenceDelta.newLocalCalls === 3 && evidenceDelta.newLocalRounds === 1
    && evidenceDelta.localKinds.join(',') === 'Crossref,DOAJ,OpenAlex'
    && evidenceDelta.newRequests.length === 1 && Array.isArray(evidence)
    && evidenceDelta.newLocalSeqs[0] < evidenceDelta.newRequestSeqs[0], JSON.stringify(evidenceDelta.newLocalCalls));
  check('evidence is clamped to six items carrying only the whitelisted fields', evidence.length === 6
    && evidence.every(item => JSON.stringify(Object.keys(item).sort()) === JSON.stringify(['date', 'description', 'source', 'title', 'url'])),
  JSON.stringify(evidence.map(item => Object.keys(item))));
  check('evidence descriptions are sliced to 400 chars and publisher-domain urls survive',
    evidence[0].description.length === 400 && evidence.every(item => item.description.length <= 400)
    && evidence[0].url === 'https://arxiv.org/abs/1' && evidence[0].source === 'OpenAlex'
    && evidence[0].date === '2026-10-29',
  JSON.stringify(evidence.map(item => ({ url: item.url, date: item.date, source: item.source, len: item.description.length }))));
  const browserEvidenceCard = evidenceDelta.newCards[0];
  check('evidenceOrigin browser renders exactly one AI-labelled card', evidenceDelta.newCards.length === 1
    && browserEvidenceCard.headBadge === 'AI 生成 · 仅基于下列证据'
    && browserEvidenceCard.summaryBadge === 'AI 生成 · 仅基于下列证据'
    && browserEvidenceCard.summaryText.includes('[1]') && evidenceDelta.busy === 'false', JSON.stringify(browserEvidenceCard));
  check('evidenceOrigin browser echoes back the round-tripped OpenAlex links and its own warning',
    browserEvidenceCard.sources.length === 6
    && browserEvidenceCard.sources.every((link, index) => link.href === `https://arxiv.org/abs/${index + 1}`)
    && browserEvidenceCard.citations.join('') === '[1][2][3][4][5][6]'
    && browserEvidenceCard.warnings.join(' ').includes(BROWSER_EVIDENCE_WARNING)
    && !browserEvidenceCard.warnings.join(' ').includes('OpenAlex'), JSON.stringify(browserEvidenceCard));
  const browserEvidenceBubble = await page.evaluate(() => window.__settleLastBubble());
  check('evidenceOrigin browser bubble credits generic browser-direct collection, never a single named source',
    browserEvidenceBubble?.badge === 'AI 生成'
    && browserEvidenceBubble.text.includes('公开来源由浏览器直连采集')
    && browserEvidenceBubble.text.includes('AI 已基于这些来源总结')
    && browserEvidenceBubble.text.includes('请对照原始链接核实')
    && !/AI 已基于公开来源总结|OpenAlex|DOAJ|Crossref/.test(browserEvidenceBubble.text), JSON.stringify(browserEvidenceBubble));
  await openSearch();
  await searchForm('深圳', { mode: 'browser', summaryKind: 'extractive', aiError: 'timeout', evidenceOrigin: 'browser' });
  await submitSearchForm();
  await advanceClock(250);
  await page.waitForFunction(() => {
    const delta = window.__searchDelta();
    return delta.newCards.length === 1 && delta.busy === 'false';
  }, { timeout: 10000, polling: 'mutation' });
  const browserDegradedDelta = await searchDelta();
  const browserDegradedCard = browserDegradedDelta.newCards[0];
  const browserDegradedBubble = await page.evaluate(() => window.__settleLastBubble());
  check('evidenceOrigin browser with aiError still renders exactly one degraded card',
    browserDegradedDelta.newCards.length === 1 && browserDegradedDelta.newLocalCalls === 3
    && browserDegradedCard.headBadge === '来源摘要 · AI 总结未完成'
    && browserDegradedCard.summaryBadge === '来源摘要 · AI 总结未完成', JSON.stringify(browserDegradedCard));
  check('evidenceOrigin browser degraded bubble names the browser-direct extract and never claims AI',
    browserDegradedBubble && browserDegradedBubble.badge === '公开来源'
    && browserDegradedBubble.text.includes('AI 总结未完成')
    && browserDegradedBubble.text.includes('浏览器直连来源摘录')
    && !/AI 已基于公开来源总结|AI 生成|OpenAlex|DOAJ|Crossref/.test(browserDegradedBubble.text), JSON.stringify(browserDegradedBubble));

  /* ---------------- all three answer: one round, round-robin evidence across sources ---------------- */

  await openSearch();
  await searchForm('深圳', {
    mode: 'browser', summaryKind: 'ai', aiError: null, evidenceOrigin: 'browser',
    localMode: 'success', localCount: 2, doajMode: 'success', doajCount: 2, crossrefMode: 'success', crossrefCount: 2,
  });
  await submitSearchForm();
  await advanceClock(250);
  await page.waitForFunction(() => {
    const delta = window.__searchDelta();
    return delta.newCards.length === 1 && delta.busy === 'false';
  }, { timeout: 10000, polling: 'mutation' });
  const roundRobin = await searchDelta();
  const rrEvidence = roundRobin.newRequests[0].body.evidence;
  const rrSources = new Set(rrEvidence.map(item => item.source));
  check('all three sources answer within a single round and share the six evidence slots round-robin',
    roundRobin.newLocalCalls === 3 && roundRobin.newLocalRounds === 1
    && roundRobin.localKinds.join(',') === 'Crossref,DOAJ,OpenAlex'
    && rrEvidence.length === 6 && rrSources.size === 3
    && rrSources.has('OpenAlex') && rrSources.has('DOAJ') && rrSources.has('Crossref'), JSON.stringify(rrEvidence));
  check('the round-robin card keeps a verifiable link from every answering source',
    roundRobin.newCards[0].sources.some(link => link.href.includes('arxiv.org'))
    && roundRobin.newCards[0].sources.some(link => link.href.includes('doaj.org/article/'))
    && roundRobin.newCards[0].sources.some(link => link.href.includes('doi.org/10.5000')), JSON.stringify(roundRobin.newCards[0].sources));

  /* ---------------- only one source answers: partial failure still yields evidence and a card ---------------- */

  await openSearch();
  await searchForm('深圳', {
    mode: 'browser', summaryKind: 'ai', aiError: null, evidenceOrigin: 'browser',
    localMode: 'empty', doajMode: 'empty', crossrefMode: 'success', crossrefCount: 3,
  });
  await submitSearchForm();
  await advanceClock(250);
  await page.waitForFunction(() => {
    const delta = window.__searchDelta();
    return delta.newCards.length === 1 && delta.busy === 'false';
  }, { timeout: 10000, polling: 'mutation' });
  const onlyOne = await searchDelta();
  const onlyOneEvidence = onlyOne.newRequests[0].body.evidence;
  check('two dead sources never block a card: one answering source still becomes evidence',
    onlyOne.newLocalCalls === 3 && onlyOne.newLocalRounds === 1 && Array.isArray(onlyOneEvidence)
    && onlyOneEvidence.length === 3 && onlyOneEvidence.every(item => item.source === 'Crossref')
    && onlyOne.newCards.length === 1 && onlyOne.newCards[0].sources.every(link => link.href.includes('doi.org')),
  JSON.stringify(onlyOne));

  /* ---------------- 站内精选资料 tier: link-less entries, honest labeling ---------------- */

  await openSearch();
  await searchForm('深圳', { mode: 'internal', localMode: 'empty' });
  await submitSearchForm();
  await advanceClock(250);
  await page.waitForFunction(() => {
    const delta = window.__searchDelta();
    return delta.newCards.length === 1 && delta.busy === 'false';
  }, { timeout: 10000, polling: 'mutation' });
  const internalAi = await searchDelta();
  const internalAiBubble = await page.evaluate(() => window.__settleLastBubble());
  check('internal evidenceOrigin renders link-less entries so 站内资料 never fakes a verifiable link',
    internalAi.newCards.length === 1 && internalAi.newCards[0].anchorSources === 0
    && internalAi.newCards[0].staticEntries >= 1 && internalAi.newCards[0].sources.length === 0
    && internalAi.newLocalCalls === 3, JSON.stringify(internalAi.newCards[0]));
  check('the internal AI bubble states these are not public results and carry no original link',
    internalAiBubble.badge === '站内资料' && internalAiBubble.text.includes('站内精选资料')
    && internalAiBubble.text.includes('不是公开检索结果') && internalAiBubble.text.includes('没有外部原始链接')
    && !/公开来源由浏览器直连采集|AI 已基于公开来源总结/.test(internalAiBubble.text), JSON.stringify(internalAiBubble));

  await openSearch();
  await searchForm('深圳', { mode: 'internal-extractive', localMode: 'empty' });
  await submitSearchForm();
  await advanceClock(250);
  await page.waitForFunction(() => {
    const delta = window.__searchDelta();
    return delta.newCards.length === 1 && delta.busy === 'false';
  }, { timeout: 10000, polling: 'mutation' });
  const internalEx = await searchDelta();
  const internalExBubble = await page.evaluate(() => window.__settleLastBubble());
  check('a summary-less internal card labels its head 站内精选资料, never 公共来源检索',
    internalEx.newCards.length === 1 && internalEx.newCards[0].headBadge === '站内精选资料'
    && internalEx.newCards[0].anchorSources === 0 && internalEx.newCards[0].staticEntries >= 1, JSON.stringify(internalEx.newCards[0]));
  check('the internal extractive bubble names 站内精选资料摘录 and denies external links',
    internalExBubble.badge === '站内资料' && internalExBubble.text.includes('站内精选资料摘录')
    && internalExBubble.text.includes('没有外部链接') && !/公开检索结果|原始链接/.test(internalExBubble.text), JSON.stringify(internalExBubble));

  /* ---------------- server-sourced success and degraded copy ---------------- */

  await openSearch();
  await searchForm('深圳', {
    mode: 'success', evidenceOrigin: 'server', localCount: 1, localLongAbstract: false,
    summaryKind: 'ai', aiError: null,
  });
  await page.evaluate(() => { document.getElementById('agent-search-keyword').value = '前海'; });
  await submitSearchForm();
  await advanceClock(250);
  await page.waitForFunction(() => {
    const delta = window.__searchDelta();
    return delta.newCards.length === 1 && delta.busy === 'false';
  }, { timeout: 10000, polling: 'mutation' });
  const successDelta = await searchDelta();
  const card = successDelta.newCards[0];
  if (!card) throw new Error('服务端成功检索未新增证据卡：' + JSON.stringify(successDelta));
  const aiBubble = await page.evaluate(() => window.__settleLastBubble());
  const safeSources = card.sources.every(link => /^https:/.test(link.href) && link.target === '_blank' && link.rel.includes('noopener'));
  check('summaryKind ai labels card head and summary badge as AI generated evidence',
    card.headBadge === 'AI 生成 · 仅基于下列证据' && card.summaryBadge === 'AI 生成 · 仅基于下列证据', JSON.stringify(card));
  check('summaryKind ai bubble claims AI summary and carries the AI 生成 badge', aiBubble
    && aiBubble.badge === 'AI 生成' && aiBubble.text.includes('AI 已基于公开来源总结')
    && aiBubble.text.includes('请对照原始链接核实')
    && !/未调用 AI|AI 总结未完成|OpenAlex 采集/.test(aiBubble.text), JSON.stringify(aiBubble));
  check('evidence card shows grounded summary and warnings', successDelta.newCards.length === 1
    && card.title.includes('深圳') && card.summary.includes('[1]') && card.summaryText.includes('[1]')
    && card.citations.join('') === '[1][2][3][4]' && card.text.includes('某来源暂不可用'), JSON.stringify(successDelta));
  check('evidence card renders image and video cover links', card.media === 2 && card.video, JSON.stringify(card));
  check('evidence card lists safe sources and licenses', card.sources.length === 4 && safeSources && card.text.includes('CC BY-SA 4.0'), JSON.stringify(card));
  check('evidence actions, form state and the single three-source stage-a round are wired',
    card.locate && card.date && successDelta.formHidden && successDelta.newLocalCalls === 3 && successDelta.newLocalRounds === 1, JSON.stringify(successDelta));

  await openSearch();
  await searchForm('深圳', { mode: 'success', summaryKind: 'extractive', aiError: 'timeout', evidenceOrigin: 'server' });
  await submitSearchForm();
  await advanceClock(250);
  await page.waitForFunction(() => {
    const delta = window.__searchDelta();
    return delta.newCards.length === 1 && delta.busy === 'false';
  }, { timeout: 10000, polling: 'mutation' });
  const degradedDelta = await searchDelta();
  const degradedCard = degradedDelta.newCards[0];
  const degradedBubble = await page.evaluate(() => window.__settleLastBubble());
  check('aiError timeout degrades both card badges to AI 总结未完成', degradedCard
    && degradedCard.headBadge === '来源摘要 · AI 总结未完成' && degradedCard.summaryBadge === '来源摘要 · AI 总结未完成', JSON.stringify(degradedCard));
  check('degraded card still renders the extractive summary and every source link', degradedCard
    && degradedCard.summaryText.includes('前海从滩涂逐步建设为城市新区') && degradedCard.summaryText.includes('[1]')
    && degradedCard.sources.length === 4 && degradedCard.citations.join('') === '[1][2][3][4]'
    && degradedCard.sources.every(link => /^https:/.test(link.href)), JSON.stringify(degradedCard));
  check('degraded bubble falls back to 来源摘录 and never claims AI generation', degradedBubble
    && degradedBubble.badge === '公开来源' && degradedBubble.text.includes('AI 总结未完成')
    && degradedBubble.text.includes('回退为来源摘录')
    && !/AI 已基于公开来源总结|AI 生成|浏览器直连/.test(degradedBubble.text), JSON.stringify(degradedBubble));

  await openSearch();
  await searchForm('深圳', { mode: 'success', summaryKind: 'extractive', aiError: null, evidenceOrigin: 'server' });
  await submitSearchForm();
  await advanceClock(250);
  await page.waitForFunction(() => {
    const delta = window.__searchDelta();
    return delta.newCards.length === 1 && delta.busy === 'false';
  }, { timeout: 10000, polling: 'mutation' });
  const unlabelled = await searchDelta();
  const unlabelledCard = unlabelled.newCards[0];
  check('extractive summary without aiError is labelled 未调用 AI on both badges', unlabelledCard
    && unlabelledCard.headBadge === '来源摘要 · 未调用 AI' && unlabelledCard.summaryBadge === '来源摘要 · 未调用 AI'
    && unlabelled.newCards.length === 1 && unlabelled.newLocalCalls === 3, JSON.stringify(unlabelledCard));
  await page.evaluate(() => window.__resetSearchStages());
  /* ---------------- evidence locate stays request-free ---------------- */

  await page.evaluate(() => {
    window.__locateCard = [...document.querySelectorAll('.agent-evidence')].at(-1);
    window.__beginSearchAttempt();
  });
  await page.evaluate(() => {
    window.__locateCard.querySelector('[data-action="locate"]').click();
  });
  await waitForNewAssistant('已定位到「深圳」');
  await waitForSearchIdle();
  const located = await searchDelta();
  check('evidence locate action completes local Shenzhen navigation without a request',
    located.newAssistantBubbles.some(message => message.includes('已定位到「深圳」'))
    && located.newCards.length === 0 && located.newRequests.length === 0
    && located.newLocalCalls === 0 && located.busy === 'false', JSON.stringify(located));

  await page.evaluate(() => window.__beginSearchAttempt());
  await page.type('#agent-quick-input', '帮我检索深圳城市变迁的公开资料');
  await page.$eval('#agent-quick-form', form => form.requestSubmit());
  await page.waitForFunction(() => {
    const delta = window.__searchDelta();
    return delta.newRequests.length === 1 && delta.busy === 'false';
  }, { timeout: 10000, polling: 'mutation' });
  const afterLocateSearch = await searchDelta();
  check('public search remains usable after evidence locate and clears busy',
    afterLocateSearch.newRequests.length === 1 && afterLocateSearch.newRequests[0].mode === 'search'
    && afterLocateSearch.newRequests[0].body.place.includes('深圳') && afterLocateSearch.newCards.length === 1
    && afterLocateSearch.newLocalCalls === 3 && afterLocateSearch.busy === 'false', JSON.stringify(afterLocateSearch));

  await openSearch();
  await searchForm('', {});
  await submitSearchForm();
  await advanceClock(250);
  await sleep(150);
  const invalid = await page.evaluate(() => ({
    status: document.getElementById('agent-search-status').textContent,
    ...window.__searchDelta(),
  }));
  check('empty place is rejected without a browser evidence round, a request or new DOM result',
    invalid.status.includes('地点') && invalid.newRequests.length === 0
    && invalid.newLocalCalls === 0 && invalid.newCards.length === 0 && invalid.newAssistantBubbles.length === 0,
  JSON.stringify(invalid));

  /* ---------------- honest empty result: no evidence on either side ---------------- */

  await openSearch();
  await searchForm('无资料地点', { mode: 'empty', localMode: 'empty' });
  await submitSearchForm();
  await advanceClock(250);
  await waitForNewAssistant('公开来源检索完成');
  await waitForSearchIdle();
  const empty = await searchDelta();
  const emptyBubble = await page.evaluate(() => window.__settleLastBubble());
  check('successful empty server result adds one empty card and runs exactly one three-source round',
    empty.newCards.length === 1 && empty.newCards[0].title.includes('无资料地点')
    && empty.newCards[0].text.includes('调整') && empty.newCards[0].sources.length === 0
    && empty.newAssistantBubbles.length === 1 && empty.newAssistantBubbles[0].includes('公开来源检索完成')
    && empty.newLocalCalls === 3 && empty.newLocalRounds === 1
    && empty.localKinds.join(',') === 'Crossref,DOAJ,OpenAlex'
    && empty.newLocalSeqs[0] < empty.newRequestSeqs[0] && empty.busy === 'false',
  JSON.stringify(empty));
  check('an empty stage-a collection sends no evidence key at all',
    empty.newRequests.length === 1 && !('evidence' in empty.newRequests[0].body), JSON.stringify(empty.newRequests[0].body));
  check('honest empty card never fabricates evidence or an AI label', empty.newCards.length === 1
    && empty.newCards[0].headBadge === '公开来源检索' && !empty.newCards[0].summary
    && empty.newCards[0].citations.length === 0 && empty.newCards[0].text.includes('未调用 AI ·')
    && !/AI 生成/.test(empty.newCards[0].text) && emptyBubble.badge === '公开来源'
    && !/AI 已基于公开来源总结/.test(emptyBubble.text), JSON.stringify({ card: empty.newCards[0], emptyBubble }));

  /* ---------------- partial server evidence ---------------- */

  await openSearch();
  await searchForm('深圳', { mode: 'partial', summaryKind: 'extractive', aiError: 'upstream_error', localMode: 'success' });
  await submitSearchForm();
  await advanceClock(250);
  await waitForNewAssistant('已保留可展示的来源');
  await waitForSearchIdle();
  const partial = await searchDelta();
  const partialBubble = await page.evaluate(() => window.__settleLastBubble());
  check('partial server evidence is kept after one three-source round with no second round', partial.newCards.length === 1
    && partial.newCards[0].sources.length === 1 && partial.newAssistantBubbles.length === 1
    && partial.newAssistantBubbles[0].includes('已保留可展示的来源')
    && partial.newLocalCalls === 3 && partial.newLocalRounds === 1 && partial.busy === 'false', JSON.stringify(partial));
  check('partial evidence is labelled AI 总结未完成 and never claims AI generation', partial.newCards.length === 1
    && partial.newCards[0].headBadge === '来源摘要 · AI 总结未完成'
    && partial.newCards[0].summaryText.includes('[1]') && partialBubble.badge === '本地向导'
    && !/AI 已基于公开来源总结|AI 生成/.test(partialBubble.text), JSON.stringify({ card: partial.newCards[0], partialBubble }));

  /* ---------------- rate limited with collected items now falls back honestly ---------------- */

  await openSearch();
  await searchForm('深圳', { mode: 'rate_limited', localMode: 'success' });
  await submitSearchForm();
  await advanceClock(250);
  await waitForNewAssistant('公开来源请求过于频繁');
  await waitForSearchIdle();
  const limited = await searchDelta();
  const limitedBubble = await page.evaluate(() => window.__settleLastBubble());
  check('a 429 after a successful stage-a round renders an honest extractive card, not a dead end',
    limited.newCards.length === 1 && limited.newCards[0].headBadge === '来源摘要 · AI 总结未完成'
    && limited.newCards[0].sources.length === 1 && limited.newCards[0].sources[0].href === 'https://arxiv.org/abs/1'
    && limited.newCards[0].warnings.join(' ').includes('AI 总结暂不可用'), JSON.stringify(limited.newCards[0]));
  check('the 429 fallback bubble says no AI summary and names the browser-direct source without claiming AI',
    limitedBubble && limitedBubble.badge === '公开来源'
    && limitedBubble.text.includes('公开来源请求过于频繁') && limitedBubble.text.includes('未生成 AI 摘要')
    && limitedBubble.text.includes('OpenAlex') && !/AI 已基于公开来源总结|AI 生成/.test(limitedBubble.text),
  JSON.stringify(limitedBubble));
  check('rate limited costs exactly one unavoidable server POST and one three-source round, never a paid retry',
    limited.newLocalCalls === 3 && limited.newLocalRounds === 1 && limited.newRequests.length === 1
    && limited.busy === 'false', JSON.stringify({ local: limited.newLocalCalls, server: limited.newRequests.length }));
  await advanceClock(3000);
  const afterLimited = await searchDelta();
  check('a late 429 window opens no second collection round and adds no card after the fallback',
    afterLimited.newLocalCalls === 3 && afterLimited.newCards.length === 1 && afterLimited.newRequests.length === 1,
  JSON.stringify(afterLimited));
  /* ---------------- function unreachable: reuse stage-a items, never re-query ---------------- */

  await openSearch();
  await searchForm('深圳', { mode: 'unavailable', localMode: 'success', localDelay: 0, localIgnoreAbort: false });
  await submitSearchForm();
  await advanceClock(250);
  await waitForServerCall();
  await waitForSearchIdle();
  await waitForNewAssistant('OpenAlex');
  const fallback = await searchDelta();
  const fallbackUrl = fallback.localRequests[0] ? new URL(fallback.localRequests[0].url) : null;
  check('unavailable function renders exactly one card from the items stage a already collected',
    fallback.newRequests.length === 1 && fallback.newLocalCalls === 3 && fallback.newLocalRounds === 1
    && fallback.localKinds.join(',') === 'Crossref,DOAJ,OpenAlex' && fallback.newCards.length === 1
    && fallback.newCards[0].sources.length === 1 && fallback.newCards[0].sources[0].text.includes('OpenAlex')
    && fallback.newCards[0].warnings.join(' ').includes('浏览器直连 OpenAlex')
    && fallback.newAssistantBubbles.length === 1 && fallback.newAssistantBubbles[0].includes('OpenAlex')
    && fallback.busy === 'false', JSON.stringify(fallback));
  check('stage a uses the fixed OpenAlex works URL strictly before the POST',
    fallbackUrl?.origin === 'https://api.openalex.org' && fallbackUrl.pathname === '/works'
    && fallbackUrl.searchParams.get('per-page') === '6'
    && fallbackUrl.searchParams.get('search')?.includes('深圳')
    && fallback.newLocalSeqs[0] < fallback.newRequestSeqs[0], JSON.stringify(fallback.localRequests));
  const fallbackCard = fallback.newCards[0];
  check('browser-direct fallback keeps the OpenAlex publisher link unmodified',
    fallbackCard.sources[0].href === 'https://arxiv.org/abs/1'
    && fallbackCard.sources[0].target === '_blank' && fallbackCard.sources[0].rel.includes('noopener'),
  JSON.stringify(fallbackCard.sources));
  check('browser-direct fallback is labelled AI 总结未完成 because aiError is service_unavailable',
    fallbackCard.headBadge === '来源摘要 · AI 总结未完成' && fallbackCard.summaryBadge === '来源摘要 · AI 总结未完成'
    && fallbackCard.summaryText.includes('[1]'), JSON.stringify(fallbackCard));
  const fallbackBubble = await page.evaluate(() => window.__settleLastBubble());
  check('fallback warning and bubble state the server-side AI summary was unavailable',
    fallbackCard.warnings.join(' ').includes('AI 总结暂不可用') && fallbackCard.text.includes('以下为原文摘录')
    && fallbackBubble.badge === '公开来源' && fallbackBubble.text.includes('服务端 AI 总结不可用')
    && fallbackBubble.text.includes('未生成 AI 摘要') && !/AI 已基于公开来源总结|AI 生成/.test(fallbackBubble.text),
  JSON.stringify({ fallbackCard, fallbackBubble }));

  const fallbackFailureText = '公开来源暂不可用，所有来源均超时或失败；请稍后重试。';
  for (const mode of ['error', 'bad-json']) {
    await openSearch();
    await searchForm('深圳', { mode: 'unavailable', localMode: mode, localDelay: 0, localIgnoreAbort: false });
    await submitSearchForm();
    await advanceClock(250);
    await waitForSearchIdle();
    await waitForAnyNewAssistant();
    await sleep(900);
    const failure = await searchDelta();
    check(`stage-a ${mode} leaves no evidence in the POST body and produces no fallback card`,
      failure.newCards.length === 0 && failure.newLocalCalls === 3 && failure.newLocalRounds === 1
      && failure.newRequests.length === 1
      && !('evidence' in failure.newRequests[0].body), JSON.stringify(failure.newRequests[0]?.body));
    check(`stage-a ${mode} adds no fabricated success and restores busy`,
      failure.newAssistantBubbles.length === 1 && failure.newAssistantBubbles[0].includes(fallbackFailureText)
      && !/AI 已基于公开来源总结|已整理|已通过 OpenAlex|公开来源检索完成|浏览器直连 OpenAlex/.test(failure.newAssistantBubbles.join(' '))
      && failure.busy === 'false', JSON.stringify(failure));
  }

  await openSearch();
  await searchForm('深圳', { mode: 'unavailable', localMode: 'empty', localDelay: 0, localIgnoreAbort: false });
  await submitSearchForm();
  await advanceClock(250);
  await waitForSearchIdle();
  await waitForNewAssistant('公开来源暂不可用');
  const fallbackEmpty = await searchDelta();
  const fallbackEmptyBubble = await page.evaluate(() => window.__settleLastBubble());
  // 空阶段一（三源皆无命中）+ 函数不可达：localItems 为空，摘录兜底被跳过，落到诚实死路文案，
  // 既不出卡也不谎称 AI 总结——这是新链路的行为，测试名与断言据实改写。
  check('empty stage a plus an unreachable function is a dead end: one round, no evidence, no card',
    fallbackEmpty.newCards.length === 0 && fallbackEmpty.newLocalCalls === 3 && fallbackEmpty.newLocalRounds === 1
    && fallbackEmpty.newRequests.length === 1 && !('evidence' in fallbackEmpty.newRequests[0].body)
    && fallbackEmpty.newAssistantBubbles.length === 1 && fallbackEmpty.newAssistantBubbles[0].includes('公开来源暂不可用')
    && fallbackEmpty.busy === 'false',
  JSON.stringify(fallbackEmpty));
  check('the honest dead-end bubble names every source failing and never invents a card, badge or AI claim',
    fallbackEmptyBubble.badge === '本地向导'
    && fallbackEmptyBubble.text.includes('公开来源暂不可用') && fallbackEmptyBubble.text.includes('所有来源均超时或失败')
    && !/AI 已基于公开来源总结|AI 生成|浏览器直连|公开来源检索完成/.test(fallbackEmptyBubble.text),
  JSON.stringify(fallbackEmptyBubble));

  /* ------- stage-a round is bounded by the SLOWEST SOURCE timeout, not the 6000ms backstop ------- */

  await openSearch();
  await searchForm('深圳', {
    mode: 'success', delay: 0, summaryKind: 'ai', aiError: null, evidenceOrigin: 'server',
    localMode: 'success', localDelay: OPENALEX_SOURCE_MS + 500, localIgnoreAbort: false,
  });
  await submitSearchForm();
  await advanceClock(250);
  await waitForLocalRound();
  const localStart = await page.evaluate(() => window.__searchMock.localRequests.at(-1).at);
  // The 6000ms whole-stage timer is only a backstop; OpenAlex hangs and is cut by its OWN
  // 3500ms per-source timeout first, so the round resolves at 3500 and never reaches 6000.
  await advanceClock(OPENALEX_SOURCE_MS - 1);
  const beforeLocalDeadline = await page.evaluate(() => ({
    ...window.__searchDelta(),
    openAlexAborted: window.__searchMock.localRequests.filter(r => r.kind === 'OpenAlex').at(-1).aborted,
    now: window.__controlledClockNow(),
  }));
  check('the hanging OpenAlex source is not abandoned one ms before its own 3500ms timeout, POST not started',
    beforeLocalDeadline.openAlexAborted === false
    && beforeLocalDeadline.now === localStart + OPENALEX_SOURCE_MS - 1
    && beforeLocalDeadline.newLocalCalls === 3 && beforeLocalDeadline.newRequests.length === 0
    && beforeLocalDeadline.newCards.length === 0 && beforeLocalDeadline.busy === 'true',
  JSON.stringify({ localStart, beforeLocalDeadline }));
  await advanceClock(1);
  await page.waitForFunction(() => {
    const delta = window.__searchDelta();
    return delta.newCards.length === 1 && delta.busy === 'false';
  }, { timeout: 10000, polling: 'mutation' });
  const atLocalDeadline = await searchDelta();
  const localTiming = await page.evaluate(() => {
    const openAlex = window.__searchMock.localRequests.filter(r => r.kind === 'OpenAlex').at(-1);
    return {
      openAlexAborted: openAlex.aborted,
      openAlexAbortAt: openAlex.abortAt - openAlex.at,
      openAlexAbortReason: openAlex.abortReason,
      postWait: window.__searchMock.requests.at(-1).at - openAlex.at,
    };
  });
  check('a hanging OpenAlex source is abandoned at exactly its 3500ms source_timeout, not local_deadline',
    localTiming.openAlexAborted === true && localTiming.openAlexAbortAt === OPENALEX_SOURCE_MS
    && localTiming.openAlexAbortReason === 'source_timeout' && localTiming.postWait < LOCAL_DEADLINE_MS,
  JSON.stringify(localTiming));
  check('the timed-out round still POSTs on time, without evidence, and renders exactly one card',
    localTiming.postWait === OPENALEX_SOURCE_MS && !('evidence' in atLocalDeadline.newRequests[0].body)
    && atLocalDeadline.newLocalCalls === 3 && atLocalDeadline.newLocalRounds === 1 && atLocalDeadline.newCards.length === 1
    && atLocalDeadline.newCards[0].headBadge === 'AI 生成 · 仅基于下列证据' && atLocalDeadline.busy === 'false',
  JSON.stringify({ atLocalDeadline, localTiming }));

  /* ------- one source hangs while the other two answer: survivors still become evidence ------- */

  await openSearch();
  await searchForm('深圳', {
    mode: 'browser', summaryKind: 'ai', aiError: null, evidenceOrigin: 'browser',
    localMode: 'success', localDelay: OPENALEX_SOURCE_MS + 500,
    doajMode: 'success', doajCount: 3, crossrefMode: 'success', crossrefCount: 3,
  });
  await submitSearchForm();
  await advanceClock(250);
  // Drive the virtual clock past OpenAlex's own timeout so the round actually settles.
  await advanceClock(OPENALEX_SOURCE_MS + 100);
  await page.waitForFunction(() => {
    const delta = window.__searchDelta();
    return delta.newCards.length === 1 && delta.busy === 'false';
  }, { timeout: 10000, polling: 'mutation' });
  const partialSources = await searchDelta();
  const survivorEvidence = partialSources.newRequests[0]?.body?.evidence;
  check('a single hanging source never starves the round: DOAJ + Crossref items still become evidence',
    partialSources.newLocalCalls === 3 && partialSources.newLocalRounds === 1 && Array.isArray(survivorEvidence)
    && survivorEvidence.length === 6 && new Set(survivorEvidence.map(item => item.source)).has('DOAJ')
    && new Set(survivorEvidence.map(item => item.source)).has('Crossref')
    && !survivorEvidence.some(item => item.source === 'OpenAlex'), JSON.stringify(survivorEvidence));
  check('the surviving-source card renders round-robin DOAJ and Crossref publisher links',
    partialSources.newCards.length === 1
    && partialSources.newCards[0].sources.some(link => link.href.startsWith('https://doaj.org/article/'))
    && partialSources.newCards[0].sources.some(link => link.href.includes('doi.org/10.5000')), JSON.stringify(partialSources.newCards[0]));
  /* ---------------- server deadline: pending through 17999, aborts at 18000 into the reuse ------ */

  await openSearch();
  await searchForm('深圳', {
    mode: 'success', delay: SERVER_DEADLINE_MS, summaryKind: 'ai', aiError: null, evidenceOrigin: 'server',
    localMode: 'success', localDelay: 0, localIgnoreAbort: false,
  });
  await submitSearchForm();
  await advanceClock(250);
  await waitForServerCall();
  const serverStart = await page.evaluate(() => window.__searchMock.requests.at(-1).at);
  await advanceClock(SERVER_DEADLINE_MS - 1);
  const beforeServerDeadline = await page.evaluate(() => ({
    ...window.__searchDelta(), serverAborted: window.__searchMock.signals.at(-1).aborted,
    now: window.__controlledClockNow(),
  }));
  check('a 17999ms server response is not aborted early and adds no card',
    beforeServerDeadline.serverAborted === false
    && beforeServerDeadline.now === serverStart + SERVER_DEADLINE_MS - 1
    && beforeServerDeadline.newCards.length === 0 && beforeServerDeadline.newLocalCalls === 3
    && beforeServerDeadline.busy === 'true', JSON.stringify({ serverStart, beforeServerDeadline }));
  await advanceClock(1);
  await waitForNewAssistant('OpenAlex');
  await waitForSearchIdle();
  const atServerDeadline = await searchDelta();
  const serverTiming = await page.evaluate(() => ({
    serverAborted: window.__searchMock.signals.at(-1).aborted,
    serverAbortAt: window.__searchMock.serverAbortAt.at(-1).at - window.__searchMock.requests.at(-1).at,
    serverAbortReason: window.__searchMock.serverAbortAt.at(-1).reason,
    noLocalDeadline: window.__searchMock.localAbortAt.every(entry => entry.reason !== 'local_deadline'),
    clockAtAbort: window.__controlledClockNow() - window.__searchMock.requests.at(-1).at,
  }));
  check('the 18000ms deadline aborts only the server stage and never leaks into the local round',
    serverTiming.serverAborted === true && serverTiming.serverAbortAt === SERVER_DEADLINE_MS
    && serverTiming.serverAbortReason === 'server_deadline' && serverTiming.noLocalDeadline === true
    && serverTiming.clockAtAbort === SERVER_DEADLINE_MS && atServerDeadline.newRequests.length === 1,
  JSON.stringify({ atServerDeadline, serverTiming }));
  check('the server deadline renders one card from the already-collected items with no second round',
    atServerDeadline.newLocalCalls === 3 && atServerDeadline.newLocalRounds === 1 && atServerDeadline.newCards.length === 1
    && atServerDeadline.newCards[0].sources.length === 1
    && atServerDeadline.newCards[0].sources[0].href === 'https://arxiv.org/abs/1'
    && atServerDeadline.newCards[0].sources[0].text.includes('OpenAlex') && atServerDeadline.busy === 'false',
  JSON.stringify(atServerDeadline));
  check('server-deadline fallback card is labelled AI 总结未完成 by its own aiError',
    atServerDeadline.newCards.length === 1 && atServerDeadline.newCards[0].headBadge === '来源摘要 · AI 总结未完成'
    && atServerDeadline.newCards[0].warnings.join(' ').includes('AI 总结暂不可用'), JSON.stringify(atServerDeadline.newCards[0]));
  const serverDeadlineBubble = await page.evaluate(() => window.__settleLastBubble());
  check('server-deadline bubble reports the browser-direct extract and never claims an AI summary',
    serverDeadlineBubble.badge === '公开来源' && serverDeadlineBubble.text.includes('服务端 AI 总结不可用')
    && !/AI 已基于公开来源总结|AI 生成/.test(serverDeadlineBubble.text), JSON.stringify(serverDeadlineBubble));

  /* ---------------- outer 26000ms budget is the last line of defence ---------------- */

  await openSearch();
  await searchForm('深圳', {
    mode: 'success', delay: 0, serverBodyDelay: OUTER_BUDGET_MS + 500, summaryKind: 'ai', aiError: null,
    evidenceOrigin: 'server', localMode: 'success', localDelay: 0,
  });
  await submitSearchForm();
  await advanceClock(250);
  await waitForServerCall();
  const bodyStart = await page.evaluate(() => window.__searchMock.requests.at(-1).at);
  await advanceClock(OUTER_BUDGET_MS - 1);
  const beforeBudget = await page.evaluate(() => ({
    ...window.__searchDelta(), serverAborted: window.__searchMock.signals.at(-1).aborted,
    now: window.__controlledClockNow(),
  }));
  check('one ms before the 26s budget the stalled run is still pending with no output',
    beforeBudget.now === bodyStart + OUTER_BUDGET_MS - 1 && beforeBudget.newCards.length === 0
    && beforeBudget.newAssistantBubbles.length === 0 && beforeBudget.busy === 'true', JSON.stringify({ bodyStart, beforeBudget }));
  await advanceClock(501);
  await waitForNewAssistant('扩展搜索超过 26 秒仍未完成');
  await waitForSearchIdle();
  const atBudget = await searchDelta();
  const budget = await page.evaluate(() => ({
    serverAborted: window.__searchMock.signals.at(-1).aborted,
    serverAbortAt: window.__searchMock.serverAbortAt.at(-1).at - window.__searchMock.requests.at(-1).at,
  }));
  check('the outer 26s budget cancels the stalled search with the 超过 26 秒 copy and no evidence',
    atBudget.newCards.length === 0 && atBudget.newLocalCalls === 3 && atBudget.newLocalRounds === 1
    && atBudget.newRequests.length === 1
    && atBudget.newAssistantBubbles.length === 1 && atBudget.newAssistantBubbles[0].includes('扩展搜索超过 26 秒仍未完成')
    && !/AI 已基于公开来源总结|已整理|浏览器直连|公开来源检索完成/.test(atBudget.newAssistantBubbles.join(' '))
    && budget.serverAborted === true && budget.serverAbortAt === SERVER_DEADLINE_MS && atBudget.busy === 'false',
  JSON.stringify({ atBudget, budget }));
  await advanceClock(4000);
  const afterBudget = await searchDelta();
  check('a body landing after the outer deadline cannot deliver evidence or a second collection round',
    afterBudget.newCards.length === 0 && afterBudget.newLocalCalls === 3 && afterBudget.newRequests.length === 1
    && afterBudget.busy === 'false', JSON.stringify(afterBudget));

  /* ---------------- cancellation: stop during the local stage ---------------- */

  await openSearch();
  await searchForm('深圳', {
    mode: 'success', delay: 0, summaryKind: 'ai', aiError: null,
    localMode: 'success', localDelay: 5000, localIgnoreAbort: true,
  });
  await submitSearchForm();
  await advanceClock(250);
  await page.waitForFunction(() => {
    const delta = window.__searchDelta();
    return delta.newLocalCalls === 3 && delta.busy === 'true';
  }, { timeout: 10000, polling: 'mutation' });
  await clickStop();
  await waitForSearchIdle();
  const stoppedLocal = await page.evaluate(() => ({
    ...window.__searchDelta(), openAlexAborted: window.__searchMock.localRequests.filter(r => r.kind === 'OpenAlex').at(-1).aborted,
  }));
  check('stopping during stage a aborts it and never reaches the server stage',
    stoppedLocal.openAlexAborted === true && stoppedLocal.newCards.length === 0
    && stoppedLocal.newRequests.length === 0 && stoppedLocal.newAssistantBubbles.length === 0
    && stoppedLocal.busy === 'false', JSON.stringify(stoppedLocal));
  await advanceClock(6000);
  const lateLocal = await searchDelta();
  check('a late stage-a response after stop adds no POST, no card and no success claim',
    lateLocal.newRequests.length === 0 && lateLocal.newCards.length === 0 && lateLocal.newLocalCalls === 3
    && lateLocal.newAssistantBubbles.length === 0 && lateLocal.busy === 'false'
    && !/AI 已基于公开来源总结|已整理|浏览器直连/.test(lateLocal.newAssistantBubbles.join(' ')),
  JSON.stringify(lateLocal));

  /* ---------------- cancellation: stop during the server stage ---------------- */

  await openSearch();
  await searchForm('深圳', { mode: 'success', delay: 9000, summaryKind: 'ai', aiError: null, localMode: 'success', localDelay: 0 });
  await submitSearchForm();
  await advanceClock(250);
  await page.waitForFunction(() => {
    const delta = window.__searchDelta();
    return delta.newRequests.length === 1 && delta.busy === 'true';
  }, { timeout: 10000, polling: 'mutation' });
  await clickStop();
  const stoppedServer = await page.evaluate(() => ({
    ...window.__searchDelta(), serverAborted: window.__searchMock.signals.at(-1).aborted,
  }));
  check('stopping during the server request aborts it and restores busy without evidence',
    stoppedServer.serverAborted === true && stoppedServer.newCards.length === 0
    && stoppedServer.newLocalCalls === 3 && stoppedServer.newAssistantBubbles.length === 0
    && stoppedServer.busy === 'false', JSON.stringify(stoppedServer));
  await advanceClock(10000);
  const lateServer = await searchDelta();
  check('a late server response after stop adds no card, no bubble, no fallback and keeps busy clear',
    lateServer.newCards.length === 0 && lateServer.newAssistantBubbles.length === 0
    && lateServer.newLocalCalls === 3 && lateServer.busy === 'false', JSON.stringify(lateServer));

  /* ---------------- cancellation: stop while locating evidence ---------------- */

  await openSearch();
  await searchForm('定位测试地点', {
    mode: 'empty', localMode: 'empty', localDelay: 0,
    geocodeDelay: 3000, geocodeIgnoreAbort: true,
  });
  await submitSearchForm();
  await advanceClock(250);
  await waitForNewAssistant('公开来源检索完成');
  await waitForSearchIdle();
  const locateCard = await searchDelta();
  if (locateCard.newCards.length !== 1) throw new Error('定位取消测试缺少新证据卡：' + JSON.stringify(locateCard));
  await page.evaluate(() => window.__beginSearchAttempt());
  await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.agent-evidence')];
    cards[cards.length - 1].querySelector('[data-action="locate"]').click();
  });
  await page.waitForFunction(() => window.__searchDelta().newGeocodeCalls === 1
    && window.__searchDelta().busy === 'true');
  await clickStop();
  await waitForSearchIdle();
  const stoppedLocate = await page.evaluate(() => ({
    ...window.__searchDelta(), geocodeAborted: window.__searchMock.geocodeSignals.at(-1).aborted,
  }));
  check('stopping during evidence locate aborts geocoding and restores busy', stoppedLocate.geocodeAborted === true
    && stoppedLocate.newCards.length === 0 && stoppedLocate.newLocalCalls === 0 && stoppedLocate.busy === 'false'
    && !stoppedLocate.newAssistantBubbles.some(message => message.includes('已定位到')), JSON.stringify(stoppedLocate));
  await advanceClock(4000);
  const lateLocate = await searchDelta();
  check('late geocoding response after locate stop adds no success bubble and keeps busy clear',
    lateLocate.newGeocodeCalls === 1 && lateLocate.newCards.length === 0 && lateLocate.newLocalCalls === 0
    && lateLocate.busy === 'false'
    && !lateLocate.newAssistantBubbles.some(message => message.includes('已定位到')), JSON.stringify(lateLocate));

  await page.evaluate(() => window.__restoreTimers());
  await finish(browser, errs);
} catch (error) {
  console.error(error);
  await browser.close();
  process.exit(1);
}
