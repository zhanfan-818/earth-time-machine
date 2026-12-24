import { launch, gotoApp, reporter, sleep } from './harness.mjs';

const { browser, page, errs } = await launch();
const { check, finish } = reporter();

// src/agent.js openSearch() status line: the dock must disclose both stages verbatim —
// 第二轮改动后浏览器直连三源只是第一层，都没采到时服务端还会自查一轮境外源，
// 站内精选则改成「地点命中站内资料」时使用，dock 文案必须与代码逐字一致。
const SEARCH_STATUS_COPY = '浏览器先并行直连 OpenAlex、DOAJ、Crossref 取证，都没采到时再由服务端自查境外源。'
  + 'AI 只总结真正拿到的证据，不可用时退回原文摘录；地点命中站内资料时改用站内精选并标注。时间留空表示不限，新闻源通常仅覆盖近 3 个月。';
const BROWSER_EVIDENCE_WARNING = '服务端公开来源不可达，已使用浏览器直连采集的公开来源作为 AI 摘要依据。';
const LOCAL_STAGE_MS = 6000;
const SERVER_STAGE_MS = 18000;
const OUTER_BUDGET_MS = 26000;

try {
  await gotoApp(page);
  await page.evaluate(() => window.__app.showTheater('shenzhen'));
  await page.click('#agent-ball');
  await sleep(450);
  await page.click('[data-agent-tool="search"]');
  await sleep(150);
  const initial = await page.evaluate(() => ({
    visible: !document.getElementById('agent-search-form').classList.contains('hidden'),
    place: document.getElementById('agent-search-place').value,
    end: document.getElementById('agent-search-end').value,
    expectedEnd: window.__app.releases[window.__app.state.releaseIdx]?.d || '',
    status: document.getElementById('agent-search-status').textContent,
    focus: document.activeElement?.id,
  }));
  check('search dock opens with current place, release and the browser-direct plus server-fan-out notice', initial.visible
    && initial.place.includes('深圳') && initial.end === initial.expectedEnd
    && initial.status === SEARCH_STATUS_COPY
    // 三个浏览器直连源必须点名，用户才知道第一层证据从哪来。
    && /浏览器先并行直连 OpenAlex、DOAJ、Crossref 取证/.test(initial.status)
    // 服务端层没有被藏起来：浏览器没采到时它仍会自查境外源。
    && /都没采到时再由服务端自查境外源/.test(initial.status)
    && /AI 只总结真正拿到的证据/.test(initial.status)
    && /不可用时退回原文摘录/.test(initial.status)
    // 站内精选只在命中时启用，且必须标注。
    && /地点命中站内资料时改用站内精选并标注/.test(initial.status)
    && /时间留空表示不限/.test(initial.status) && /近 3 个月/.test(initial.status)
    && !/未调用 AI/.test(initial.status)
    // 旧的排他口径（浏览器三源全挂才退回站内、只在浏览器里查）不得回来。
    && !/三个公开源全部不可达时.*站内精选|仅浏览器/.test(initial.status)
    && initial.focus === 'agent-search-place', JSON.stringify(initial));
  await page.click('#agent-search-close');
  const searchCloseFocus = await page.evaluate(() => document.activeElement?.id);
  check('closing search returns focus to quick input', searchCloseFocus === 'agent-quick-input', searchCloseFocus);

  await page.evaluate(() => {
    const source = (title, url) => ({ type: 'history', title, url, source: '公开来源', description: `${title}的原文摘录` });
    window.__source = source;
    const original = window.fetch.bind(window);
    const jsonResponse = (body, init = {}) => new Response(JSON.stringify(body), { ...init, headers: { 'Content-Type': 'application/json' } });
    window.__jsonResponse = jsonResponse;
    window.__searchCalls = 0;
    window.__searchBodies = [];
    window.__searchTimeouts = [];
    window.__pendingSearch = null;
    window.__pendingLocal = null;
    window.__searchMode = 'ai';
    window.__localCalls = 0;
    window.__localRequests = [];
    window.__localMode = 'success';
    window.__cardCount = () => document.querySelectorAll('.agent-evidence').length;
    window.__snapshot = () => ({
      cards: window.__cardCount(), calls: window.__searchCalls, localCalls: window.__localCalls,
      timeouts: window.__searchTimeouts.length,
    });
    const originalTimeout = window.setTimeout.bind(window);
    window.setTimeout = (fn, ms, ...args) => {
      // Three search deadlines are recorded: the 6000 whole browser-direct stage backstop,
      // the 18000 server stage and the 26000 total budget. The per-source timers
      // (OpenAlex 3500 / DOAJ 3000 / Crossref 3000) fire inside the 6000 stage bound and
      // are deliberately NOT tracked here, so each search round adds exactly these three.
      if (ms === 6000 || ms === 18000 || ms === 26000) window.__searchTimeouts.push(ms);
      return originalTimeout(fn, ms, ...args);
    };
    window.__searchCopy = {
      ai: { summaryKind: 'ai', aiError: null, evidenceOrigin: 'server', summary: 'AI 摘要：前海由滩涂逐步建设为城市新区。[1]' },
      browser: {
        summaryKind: 'ai', aiError: null, evidenceOrigin: 'browser',
        summary: 'AI 摘要（浏览器直连证据）：前海由滩涂逐步建设为城市新区。[1]',
        extraWarnings: ['服务端公开来源不可达，已使用浏览器直连采集的公开来源作为 AI 摘要依据。'],
        providerStatuses: [{ name: '维基百科', status: 'error' }, { name: '浏览器直连公开来源（OpenAlex / DOAJ / Crossref）', status: 'ok' }],
      },
      extractive: { summaryKind: 'extractive', aiError: null, evidenceOrigin: 'server', summary: '来源摘要：前海由滩涂逐步建设。[1]' },
      degraded: { summaryKind: 'extractive', aiError: 'timeout', evidenceOrigin: 'server', summary: '回退摘要：前海由滩涂逐步建设为新区。[1]' },
      // 无摘要卡片（summary: null）：三种可达的说明行分别来自站内层、AI 未完成层与未调用 AI 层。
      internalEx: { summaryKind: 'extractive', aiError: 'not_configured', evidenceOrigin: 'internal', summary: null },
      noAi: { summaryKind: 'extractive', aiError: null, evidenceOrigin: 'server', summary: null },
      aiErrorNoSummary: { summaryKind: 'extractive', aiError: 'timeout', evidenceOrigin: 'browser', summary: null },
    };
    window.__lastCard = () => {
      const card = [...document.querySelectorAll('.agent-evidence')].at(-1);
      if (!card) return null;
      return {
        text: card.textContent,
        badge: card.querySelector('.agent-evidence-head .agent-badge')?.textContent,
        summaryBadge: card.querySelector('.agent-evidence-summary .agent-badge')?.textContent,
        summary: card.querySelector('.agent-evidence-summary p')?.textContent,
        warning: card.querySelector('.agent-evidence-warning')?.textContent || '',
        sources: card.querySelectorAll('.agent-evidence-source').length,
        // 无摘要卡片的说明行只剩三条可达文案（src/agent.js:601-607），逐条钉住；
        // 站内条目必须是无可核对锚点的静态条目，否则就是在造假链接。
        metas: [...card.querySelectorAll('.agent-evidence-meta')].map(node => node.textContent),
        anchorSources: card.querySelectorAll('a.agent-evidence-source').length,
        staticEntries: card.querySelectorAll('div.agent-evidence-source-static').length,
        // 媒体栅格只在服务端 fan-out 出 image/video 条目时才会出现，用来核对
        // 浏览器直连层的卡片没有画出一个永远为空的媒体区。
        mediaGrids: card.querySelectorAll('.agent-evidence-media').length,
        mediaLinks: card.querySelectorAll('.agent-evidence-media a').length,
        hrefs: [...card.querySelectorAll('.agent-evidence-source')].map(link => ({ href: link.href, text: link.textContent })),
        citations: [...card.querySelectorAll('.agent-evidence-source span')].filter(node => /^\[\d+\]$/.test(node.textContent)).length,
      };
    };
    const settledBubble = () => [...document.querySelectorAll('#agent-bubbles .agent-bub.agent')]
      .filter(node => !node.querySelector('.agent-typing')).at(-1) || null;
    window.__lastAssistant = () => {
      const node = settledBubble();
      return node ? { text: node.textContent, badge: node.querySelector('.agent-badge')?.textContent || '' } : null;
    };
    // Assistant bubbles are typed out character by character, so wait until the text stops growing.
    window.__settleAssistant = async () => {
      let previous = window.__lastAssistant();
      for (let i = 0; i < 90; i++) {
        await new Promise(resolve => originalTimeout(resolve, 100));
        const current = window.__lastAssistant();
        if (current && previous && current.text === previous.text && current.text.length > 20) return current;
        previous = current;
      }
      return window.__lastAssistant();
    };
    // Stage-a fixtures: the browser-direct round asks OpenAlex, DOAJ and Crossref in parallel.
    // Only OpenAlex answers with one arXiv-hosted work dated inside the requested closed
    // interval; DOAJ/Crossref are stubbed empty on purpose, so the whole dock suite keeps the
    // "one source answers" shape (collected = ['OpenAlex'], evidence stays a single item).
    const openAlexWork = (index, date) => ({
      id: `https://openalex.org/W90000000${index}`,
      title: `OpenAlex 深圳前海研究 ${index}`,
      publication_date: date,
      doi: `https://doi.org/10.5000/${index}`,
      primary_location: { landing_page_url: `https://arxiv.org/abs/${index}` },
      authorships: [{ author: { display_name: '测试研究者' } }],
      cited_by_count: 3 + index,
      abstract_inverted_index: { 前海: [index * 6], 城市: [index * 6 + 1], 新区: [index * 6 + 2], 建设: [index * 6 + 3] },
    });
    window.fetch = async (url, options) => {
      const href = String(url);
      if (href.includes('api.openalex.org/works')) {
        window.__localCalls += 1;
        window.__localRequests.push({ url: href, signal: options?.signal });
        if (window.__localMode === 'error') throw new TypeError('openalex_unreachable');
        const params = new URL(href).searchParams;
        const filter = params.get('filter') || '';
        const date = (/to_publication_date:(\d{4}-\d{2}-\d{2})/.exec(filter) || [])[1]
          || (/from_publication_date:(\d{4}-\d{2}-\d{2})/.exec(filter) || [])[1] || '2026-01-01';
        if (window.__localMode === 'empty') return jsonResponse({ results: [] });
        if (window.__localMode === 'slow') {
          return new Promise(resolve => {
            window.__pendingLocal = { resolve, signal: options.signal, reply: () => jsonResponse({ results: [openAlexWork(1, date)] }) };
          });
        }
        return jsonResponse({ results: [openAlexWork(1, date)] });
      }
      // The other two stage-a sources are part of the same parallel round, so they must be
      // counted even though this suite keeps them empty: one round = three local fetches.
      if (href.includes('doaj.org/api/search/articles/') || href.includes('api.crossref.org/works')) {
        window.__localCalls += 1;
        window.__localRequests.push({ url: href, signal: options?.signal });
        return jsonResponse(href.includes('doaj.org') ? { results: [] } : { message: { items: [] } });
      }
      if (href.includes('/functions/v1/app') && JSON.parse(options?.body || '{}').mode === 'search') {
        window.__searchCalls += 1;
        window.__searchBodies.push(JSON.parse(options.body));
        if (window.__searchMode === 'pending') {
          return new Promise(resolve => { window.__pendingSearch = { resolve, signal: options.signal }; });
        }
        if (window.__searchMode === 'failure') return jsonResponse({
          ok: false, error: 'upstream_error', summaryKind: 'extractive', aiError: 'upstream_error',
          summary: '失败时仍保留来源摘要。',
          query: { place: '深圳', start: '', end: '2026-10-29', keyword: '前海' },
          items: [source('失败后仍可读的深圳史料', 'https://example.com/failure-source')], sources: [], warnings: ['部分提供方失败'],
        }, { status: 503 });
        if (window.__searchMode === 'unreachable') throw new TypeError('function_unreachable');
        const copy = window.__searchCopy[window.__searchMode] || window.__searchCopy.ai;
        // 站内层的条目与真实 handler 同形：没有 url，所以卡片里不该出现可核对的锚点。
        const internal = copy.evidenceOrigin === 'internal';
        const items = internal
          ? [{ type: 'history', title: '站内精选 · 前海拓荒', url: '', date: '', description: '本站编辑整理的前海开发时间线。', source: '站内精选资料' }]
          : [source('深圳历史', 'https://example.com/history')];
        const body = {
          ok: true, summaryKind: copy.summaryKind, aiError: copy.aiError, evidenceOrigin: copy.evidenceOrigin,
          summary: copy.summary,
          query: { place: '深圳', start: '', end: '2026-10-29', keyword: '前海' },
          items,
          sources: items.map((item, index) => ({ ref: index + 1, title: item.title, url: item.url, source: item.source, type: item.type })),
          warnings: ['来源摘录，请核对原始链接。', ...(copy.extraWarnings || [])],
        };
        if (copy.providerStatuses) body.providerStatuses = copy.providerStatuses;
        return jsonResponse(body);
      }
      return original(url, options);
    };
  });

  await page.click('[data-agent-tool="search"]');
  await page.type('#agent-search-keyword', '前海');
  await page.$eval('#agent-search-form', form => { form.requestSubmit(); form.requestSubmit(); });
  await sleep(500);
  await page.waitForFunction(() => window.__lastCard()?.summary.includes('AI 摘要'), { timeout: 5000 });
  const evidence = await page.evaluate(() => ({
    calls: window.__searchCalls, localCalls: window.__localCalls, timeouts: window.__searchTimeouts,
    card: window.__lastCard(), body: window.__searchBodies.at(-1), cards: window.__cardCount(),
    localUrl: window.__localRequests.filter(req => req.url.includes('api.openalex.org')).at(-1)?.url,
    localKinds: window.__localRequests.map(req => req.url.includes('api.openalex.org') ? 'OpenAlex'
      : req.url.includes('doaj.org') ? 'DOAJ' : req.url.includes('api.crossref.org') ? 'Crossref' : 'other'),
  }));
  const aiBubble = await page.evaluate(() => window.__settleAssistant());
  check('search submit is debounced once and arms the 6s browser-direct, 18s server and 26s total deadlines',
    evidence.calls === 1 && evidence.localCalls === 3 && evidence.cards === 1
    && evidence.timeouts.includes(OUTER_BUDGET_MS) && evidence.timeouts.includes(SERVER_STAGE_MS)
    && evidence.timeouts.includes(LOCAL_STAGE_MS)
    && evidence.timeouts.filter(ms => ms === OUTER_BUDGET_MS).length === 1
    && evidence.timeouts.filter(ms => ms === SERVER_STAGE_MS).length === 1
    && evidence.timeouts.filter(ms => ms === LOCAL_STAGE_MS).length === 1,
  JSON.stringify({ calls: evidence.calls, localCalls: evidence.localCalls, timeouts: evidence.timeouts }));
  check('stage a runs exactly one three-source round (OpenAlex + DOAJ + Crossref) before the server POST',
    [...new Set(evidence.localKinds)].sort().join(',') === 'Crossref,DOAJ,OpenAlex'
    && evidence.localKinds.length === 3
    && /^https:\/\/api\.openalex\.org\/works\?/.test(evidence.localUrl || '')
    && new URL(evidence.localUrl).searchParams.get('per-page') === '6'
    && new URL(evidence.localUrl).searchParams.get('search').includes('前海')
    && !!new URL(evidence.localUrl).searchParams.get('filter')?.includes('to_publication_date'),
  JSON.stringify({ localKinds: evidence.localKinds, localUrl: evidence.localUrl }));
  check('browser-collected items are submitted to the server as whitelisted evidence',
    Array.isArray(evidence.body.evidence) && evidence.body.evidence.length === 1
    && Object.keys(evidence.body.evidence[0]).sort().join(',') === 'date,description,source,title,url'
    && evidence.body.evidence[0].url === 'https://arxiv.org/abs/1'
    && evidence.body.evidence[0].source === 'OpenAlex' && evidence.body.mode === 'search'
    && evidence.body.evidence[0].date === evidence.body.end && evidence.body.end === '2026-10-29'
    && evidence.body.place.includes('深圳') && evidence.body.keyword === '前海', JSON.stringify(evidence.body));
  check('summaryKind ai is labelled AI generated on card head and summary badge', evidence.card.badge === 'AI 生成 · 仅基于下列证据'
    && evidence.card.summaryBadge === 'AI 生成 · 仅基于下列证据' && evidence.card.summary.includes('[1]'), JSON.stringify(evidence.card));
  check('summaryKind ai keeps source links, [n] citations and warnings', evidence.card.sources === 1
    && evidence.card.citations === 1 && evidence.card.hrefs.every(link => /^https:/.test(link.href) && link.text.includes('深圳历史'))
    && evidence.card.text.includes('请核对原始链接'), JSON.stringify(evidence.card));
  check('server-tier AI bubble claims AI generation, carries the AI badge and still promises original-site media',
    aiBubble.badge === 'AI 生成'
    && aiBubble.text.includes('AI 已基于公开来源总结') && aiBubble.text.includes('请对照原始链接核实')
    // 只有服务端 fan-out 会带回 image/video 条目，所以这一层才有权承诺影像跳转原站。
    && aiBubble.text.includes('图片和视频会跳转原站')
    && !/浏览器直连/.test(aiBubble.text), JSON.stringify(aiBubble));

  await page.click('[data-agent-tool="search"]');
  await page.evaluate(() => { window.__searchMode = 'browser'; });
  await page.$eval('#agent-search-form', form => form.requestSubmit());
  await page.waitForFunction(() => window.__lastCard()?.summary.includes('浏览器直连证据'), { timeout: 5000 });
  const browserEvidence = await page.evaluate(() => ({
    card: window.__lastCard(), snap: window.__snapshot(), body: window.__searchBodies.at(-1),
  }));
  const browserBubble = await page.evaluate(() => window.__settleAssistant());
  check('an evidenceOrigin browser search keeps exactly one dock card and one three-source round per stage',
    browserEvidence.snap.cards === 1 && browserEvidence.snap.calls === 2 && browserEvidence.snap.localCalls === 6
    && browserEvidence.snap.timeouts === 6 && browserEvidence.card.summary.includes('浏览器直连证据'),
  JSON.stringify(browserEvidence.snap));
  check('evidenceOrigin browser with summaryKind ai keeps the AI 生成 card badges',
    browserEvidence.card.badge === 'AI 生成 · 仅基于下列证据'
    && browserEvidence.card.summaryBadge === 'AI 生成 · 仅基于下列证据', JSON.stringify(browserEvidence.card));
  check('evidenceOrigin browser card carries the browser-direct evidence warning',
    browserEvidence.card.warning.includes(BROWSER_EVIDENCE_WARNING), JSON.stringify({ warning: browserEvidence.card.warning }));
  check('evidenceOrigin browser bubble credits anonymous browser-direct collection without promising media it cannot have',
    browserBubble.badge === 'AI 生成' && browserBubble.text.includes('公开来源由浏览器直连采集')
    && browserBubble.text.includes('AI 已基于这些来源总结') && browserBubble.text.includes('请对照原始链接核实')
    && !/OpenAlex|DOAJ|Crossref/.test(browserBubble.text)
    && !/AI 已基于公开来源总结/.test(browserBubble.text)
    // 诚实修正：浏览器直连取证只会返回 type:'history' 的文献条目，
    // 影像永远拿不到，所以这句不能再以「图片和视频会跳转原站」收尾。
    && !/图片和视频|视频会跳转原站|影像会跳转/.test(browserBubble.text), JSON.stringify(browserBubble));
  check('the browser-direct card renders no media grid, matching the copy that no longer promises one',
    browserEvidence.card.mediaGrids === 0 && browserEvidence.card.mediaLinks === 0
    && !browserEvidence.card.text.includes('原站观看'), JSON.stringify({
      mediaGrids: browserEvidence.card.mediaGrids, mediaLinks: browserEvidence.card.mediaLinks,
    }));

  await page.click('[data-agent-tool="search"]');
  await page.evaluate(() => { window.__searchMode = 'degraded'; });
  await page.$eval('#agent-search-form', form => form.requestSubmit());
  await page.waitForFunction(() => window.__lastCard()?.summary.includes('回退摘要'), { timeout: 5000 });
  const degradedCard = await page.evaluate(() => ({ ...window.__lastCard(), snap: window.__snapshot() }));
  const degradedBubble = await page.evaluate(() => window.__settleAssistant());
  check('a degraded aiError search still yields exactly one card and one three-source round', degradedCard.snap.cards === 1
    && degradedCard.snap.calls === 3 && degradedCard.snap.localCalls === 9 && degradedCard.snap.timeouts === 9
    && degradedCard.summary.includes('回退摘要'), JSON.stringify(degradedCard.snap));
  check('aiError degrades the badge to AI 总结未完成 on head and summary', degradedCard.badge === '来源摘要 · AI 总结未完成'
    && degradedCard.summaryBadge === '来源摘要 · AI 总结未完成', JSON.stringify(degradedCard));
  check('degraded summary still renders extractive text and verifiable source links', degradedCard.summary.includes('前海由滩涂逐步建设为新区')
    && degradedCard.sources === 1 && degradedCard.citations === 1 && /^https:/.test(degradedCard.hrefs[0].href), JSON.stringify(degradedCard));
  check('degraded bubble never claims AI was used and carries the renamed 公开来源 badge', degradedBubble.badge === '公开来源'
    && !/AI 已基于公开来源总结|AI 生成/.test(degradedBubble.text) && degradedBubble.text.includes('AI 总结未完成')
    && degradedBubble.text.includes('回退为来源摘录')
    && !degradedBubble.text.includes('浏览器直连'), JSON.stringify(degradedBubble));

  await page.click('[data-agent-tool="search"]');
  await page.evaluate(() => { window.__searchMode = 'extractive'; });
  await page.$eval('#agent-search-form', form => form.requestSubmit());
  await page.waitForFunction(() => window.__lastCard()?.summary.includes('来源摘要：'), { timeout: 5000 });
  const noErrorCard = await page.evaluate(() => window.__lastCard());
  const noErrorBubble = await page.evaluate(() => window.__settleAssistant());
  check('extractive without aiError is labelled 未调用 AI and never claims AI', noErrorCard.badge === '来源摘要 · 未调用 AI'
    && noErrorCard.summaryBadge === '来源摘要 · 未调用 AI' && noErrorCard.summary.includes('[1]')
    && noErrorBubble.badge === '公开来源' && !/AI 已基于公开来源总结|AI 生成/.test(noErrorBubble.text), JSON.stringify({ noErrorCard, noErrorBubble }));

  // The function itself being unreachable must fall back to the items stage a already
  // collected: one extra card, honest extractive labelling, and no second collection round.
  const beforeUnreachable = await page.evaluate(() => window.__snapshot());
  await page.click('[data-agent-tool="search"]');
  await page.evaluate(() => { window.__searchMode = 'unreachable'; });
  await page.$eval('#agent-search-form', form => form.requestSubmit());
  await page.waitForFunction(() => window.__lastCard()?.hrefs.some(link => link.href === 'https://arxiv.org/abs/1'), { timeout: 5000 });
  const unreachable = await page.evaluate(() => ({ card: window.__lastCard(), snap: window.__snapshot() }));
  const unreachableBubble = await page.evaluate(() => window.__settleAssistant());
  check('an unreachable function reuses stage-a items without a second collection round',
    unreachable.snap.cards === 1 && unreachable.snap.localCalls === beforeUnreachable.localCalls + 3
    && unreachable.snap.calls === beforeUnreachable.calls + 1 && unreachable.card.hrefs[0].href === 'https://arxiv.org/abs/1',
  JSON.stringify({ beforeUnreachable, ...unreachable.snap }));
  check('the unreachable-function fallback card is honestly extractive and keeps the OpenAlex publisher link',
    unreachable.card.badge === '来源摘要 · AI 总结未完成' && unreachable.card.summaryBadge === '来源摘要 · AI 总结未完成'
    && unreachable.card.sources === 1 && unreachable.card.hrefs[0].href === 'https://arxiv.org/abs/1'
    && unreachable.card.text.includes('OpenAlex 深圳前海研究 1')
    && unreachable.card.warning.includes('服务端与 AI 总结暂不可用')
    && !/AI 生成/.test(unreachable.card.text), JSON.stringify(unreachable.card));
  // collectBrowserEvidence 现在只把「真的返回过条目」的源放进 collected：
  // DOAJ/Crossref 空答既不算采到也不算失败。兜底文案拼接的就是 collected，
  // 所以这一轮只有一个源命中时，文案必须只点名 OpenAlex。
  check('the unreachable-function fallback bubble names only the single source that actually answered',
    unreachableBubble.badge === '公开来源' && unreachableBubble.text.includes('OpenAlex')
    && !/DOAJ|Crossref/.test(unreachableBubble.text)
    && unreachableBubble.text.includes('服务端 AI 总结不可用')
    && unreachableBubble.text.includes('未生成 AI 摘要')
    && !/AI 已基于公开来源总结|AI 生成/.test(unreachableBubble.text), JSON.stringify(unreachableBubble));
  check('the unreachable-function fallback card lists only OpenAlex as the browser-direct provider',
    unreachable.card.text.includes('OpenAlex 深圳前海研究 1')
    && !/DOAJ|Crossref/.test(unreachable.card.warning), JSON.stringify({ warning: unreachable.card.warning }));
  await page.evaluate(() => { window.__searchMode = 'ai'; window.__localMode = 'success'; });

  // An empty stage-a collection leaves the evidence key out of the POST body entirely.
  await page.click('[data-agent-tool="search"]');
  await page.evaluate(() => { window.__searchMode = 'ai'; window.__localMode = 'empty'; });
  await page.$eval('#agent-search-form', form => form.requestSubmit());
  await page.waitForFunction(() => window.__lastCard()?.summary.includes('AI 摘要'), { timeout: 5000 });
  const noEvidence = await page.evaluate(() => ({
    body: window.__searchBodies.at(-1), snap: window.__snapshot(),
  }));
  check('an empty browser-direct collection sends no evidence key at all',
    !('evidence' in noEvidence.body) && noEvidence.snap.cards === 1 && noEvidence.snap.localCalls === 18
    && noEvidence.snap.calls === 6 && noEvidence.body.end === '2026-10-29', JSON.stringify(noEvidence));
  await page.evaluate(() => { window.__localMode = 'success'; });

  const beforeDate = await page.evaluate(() => ({ center: window.__app.map.getCenter(), mode: window.__app.state.mode }));
  // Let the search's assistant bubble finish typing first: its typewriter re-places the
  // stack each frame, so clicking a card action mid-animation misses the moving button.
  await page.evaluate(() => window.__settleAssistant());
  await page.click('.agent-evidence [data-action="date"]');
  await page.waitForFunction(() => document.getElementById('agent-bubbles').textContent.includes('地点未改变'), { timeout: 5000 });
  const afterDate = await page.evaluate(() => ({ center: window.__app.map.getCenter(), mode: window.__app.state.mode, text: document.getElementById('agent-bubbles').textContent, button: document.querySelector('.agent-evidence [data-action="date"]').textContent }));
  check('apply time only changes image version and never claims relocation', afterDate.button === '应用影像版本' && afterDate.text.includes('地点未改变') && !afterDate.text.includes('已定位到') && Math.abs(afterDate.center.lng - beforeDate.center.lng) < 1e-9 && Math.abs(afterDate.center.lat - beforeDate.center.lat) < 1e-9, JSON.stringify({ beforeDate, afterDate }));

  await page.evaluate(() => window.__app.showTheater('aral'));
  await page.waitForFunction(() => window.__app.state.activeTheater === 'aral' && Math.abs(window.__app.map.getCenter().lng - 113.89) > 1, { timeout: 5000 });
  const beforeLocate = await page.evaluate(() => window.__app.map.getCenter());
  await page.evaluate(() => window.__settleAssistant());
  await page.click('.agent-evidence [data-action="locate"]');
  await page.waitForFunction(() => window.__app.state.activeTheater === 'shenzhen' && document.getElementById('agent-bubbles').textContent.includes('已定位到「深圳'), { timeout: 5000 });
  const located = await page.evaluate(() => ({ theater: window.__app.state.activeTheater, center: window.__app.map.getCenter(), text: document.getElementById('agent-bubbles').textContent.includes('已定位到「深圳') }));
  check('locate action performs real navigation before claiming success', located.theater === 'shenzhen' && located.text && Math.abs(located.center.lng - beforeLocate.lng) > 0.01, JSON.stringify({ beforeLocate, located }));

  const beforeFailure = await page.evaluate(() => ({ cards: window.__cardCount(), localCalls: window.__localCalls }));
  await page.click('[data-agent-tool="search"]');
  await page.evaluate(() => { window.__searchMode = 'failure'; });
  await page.$eval('#agent-search-form', form => form.requestSubmit());
  await page.waitForFunction(() => [...document.querySelectorAll('.agent-evidence')].some(card => card.textContent.includes('失败后仍可读的深圳史料')), { timeout: 5000 });
  await sleep(200);
  const failure = await page.evaluate(() => {
    const card = [...document.querySelectorAll('.agent-evidence')].find(node => node.textContent.includes('失败后仍可读的深圳史料'));
    return {
      cards: window.__cardCount(), localCalls: window.__localCalls,
      sources: card.querySelectorAll('.agent-evidence-source').length,
      text: card.textContent,
      warning: card.textContent.includes('仍保留已取得的来源'), summary: card.querySelector('.agent-evidence-summary')?.textContent,
      lastIsFailureCard: window.__lastCard().text.includes('失败后仍可读的深圳史料'),
    };
  });
  const failureBubble = await page.evaluate(() => window.__settleAssistant());
  check('a failed-but-sourced search adds exactly one card and skips the stage-a extractive fallback',
    failure.cards === 1 && failure.cards === beforeFailure.cards
    && failure.localCalls === beforeFailure.localCalls + 3
    && failure.lastIsFailureCard && !failure.text.includes('服务端与 AI 总结暂不可用')
    && !failure.text.includes('arxiv.org'), JSON.stringify({ beforeFailure, ...failure }));
  check('failed search still renders returned sources and labels the summary as degraded', failure.sources === 1 && failure.warning
    && failure.summary.includes('AI 总结未完成') && !/未调用 AI/.test(failure.summary), JSON.stringify(failure));
  check('a partial failure bubble keeps the honest 部分失败 wording', failureBubble.badge === '本地向导'
    && failureBubble.text.includes('扩展搜索部分失败，已保留可展示的来源。'), JSON.stringify(failureBubble));

  const beforeCancel = await page.evaluate(() => window.__snapshot());
  await page.click('[data-agent-tool="search"]');
  await page.evaluate(() => { window.__searchMode = 'pending'; });
  await page.$eval('#agent-search-form', form => form.requestSubmit());
  await page.waitForFunction(() => !!window.__pendingSearch, { timeout: 5000 });
  await page.evaluate(() => document.querySelector('#agent-quick-form button[type="button"]').click());
  const cancelled = await page.evaluate(() => ({
    serverAborted: window.__pendingSearch.signal.aborted,
    // The server POST only starts after stage a settled; completed browser sources
    // have already detached their listeners, so stop only needs to abort the POST.
    thisRoundKinds: window.__localRequests.slice(-3).map(req => req.url.includes('api.openalex.org') ? 'OpenAlex'
      : req.url.includes('doaj.org') ? 'DOAJ' : 'Crossref').sort().join(','),
  }));
  check('stop action aborts the active server request after the browser stage has completed',
    cancelled.serverAborted === true && cancelled.thisRoundKinds === 'Crossref,DOAJ,OpenAlex',
  JSON.stringify(cancelled));
  await page.evaluate(() => {
    window.__pendingSearch.resolve(window.__jsonResponse({
      ok: true, summaryKind: 'ai', aiError: null, evidenceOrigin: 'server', summary: '迟到的旧结果', query: { place: '旧地点' },
      items: [window.__source('迟到旧来源', 'https://example.com/late')], sources: [],
    }));
  });
  await sleep(400);
  const lateIgnored = await page.evaluate(() => ({
    staleBubble: document.getElementById('agent-bubbles').textContent.includes('迟到旧来源'),
    staleCard: [...document.querySelectorAll('.agent-evidence')].some(card => card.textContent.includes('迟到的旧结果')),
    snap: window.__snapshot(),
    busy: document.getElementById('agent-quick-form').getAttribute('aria-busy'),
  }));
  check('late AI response after cancellation cannot render a stale card or bubble and leaves busy cleared',
    !lateIgnored.staleBubble && !lateIgnored.staleCard && lateIgnored.busy === 'false'
    && lateIgnored.snap.cards === beforeCancel.cards
    && lateIgnored.snap.localCalls === beforeCancel.localCalls + 3
    && lateIgnored.snap.calls === beforeCancel.calls + 1, JSON.stringify({ beforeCancel, lateIgnored }));

  // Cancelling inside stage a must abort the browser-direct request and never reach the POST.
  const beforeLocalStop = await page.evaluate(() => window.__snapshot());
  await page.click('[data-agent-tool="search"]');
  await page.evaluate(() => { window.__searchMode = 'ai'; window.__localMode = 'slow'; });
  await page.$eval('#agent-search-form', form => form.requestSubmit());
  await page.waitForFunction(() => !!window.__pendingLocal, { timeout: 5000 });
  await page.evaluate(() => document.querySelector('#agent-quick-form button[type="button"]').click());
  await sleep(300);
  const stoppedLocal = await page.evaluate(() => ({
    localAborted: window.__pendingLocal.signal.aborted, snap: window.__snapshot(),
    busy: document.getElementById('agent-quick-form').getAttribute('aria-busy'),
    text: document.getElementById('agent-bubbles').textContent,
  }));
  check('stopping during the browser-direct stage aborts it and never arms the server stage',
    stoppedLocal.localAborted === true && stoppedLocal.snap.calls === beforeLocalStop.calls
    && stoppedLocal.snap.localCalls === beforeLocalStop.localCalls + 3 && stoppedLocal.snap.cards === beforeLocalStop.cards
    // Only the 26s budget and the 6s stage deadline are armed: the 18s server timer never exists.
    && stoppedLocal.snap.timeouts === beforeLocalStop.timeouts + 2
    && stoppedLocal.busy === 'false', JSON.stringify({ beforeLocalStop, ...stoppedLocal.snap }));
  await page.evaluate(() => window.__pendingLocal.resolve(window.__pendingLocal.reply()));
  await sleep(400);
  const lateLocal = await page.evaluate(() => ({
    snap: window.__snapshot(),
    stale: document.getElementById('agent-bubbles').textContent.includes('AI 已基于公开来源总结'),
    lastCardIsStillTheFailureCard: window.__lastCard().text.includes('失败后仍可读的深圳史料'),
    busy: document.getElementById('agent-quick-form').getAttribute('aria-busy'),
  }));
  check('a late stage-a response after stop issues no POST, no card and no success claim',
    lateLocal.snap.calls === beforeLocalStop.calls && lateLocal.snap.cards === beforeLocalStop.cards
    && lateLocal.snap.timeouts === beforeLocalStop.timeouts + 2
    && !lateLocal.stale && lateLocal.lastCardIsStillTheFailureCard && lateLocal.busy === 'false',
  JSON.stringify({ beforeLocalStop, ...lateLocal.snap }));
  await page.evaluate(() => { window.__localMode = 'success'; window.__pendingLocal = null; });

  const callsBeforeSearchClose = await page.evaluate(() => window.__snapshot());
  await page.click('[data-agent-tool="search"]');
  await page.evaluate(() => {
    document.getElementById('agent-search-form').requestSubmit();
    document.getElementById('agent-search-close').click();
  });
  await sleep(700);
  const searchClosePending = await page.evaluate(() => ({
    snap: window.__snapshot(),
    searchHidden: document.getElementById('agent-search-form').classList.contains('hidden'),
    stackHidden: document.getElementById('agent-stack').classList.contains('hidden'),
  }));
  check('closing immediately after submit cancels debounce with zero stage-a and server calls after 700ms',
    searchClosePending.snap.calls === callsBeforeSearchClose.calls
    && searchClosePending.snap.localCalls === callsBeforeSearchClose.localCalls
    && searchClosePending.snap.timeouts === callsBeforeSearchClose.timeouts
    && searchClosePending.searchHidden && !searchClosePending.stackHidden,
  JSON.stringify({ callsBeforeSearchClose, after: searchClosePending.snap }));

  const callsBeforeStackClose = await page.evaluate(() => window.__snapshot());
  await page.click('[data-agent-tool="search"]');
  await page.evaluate(() => {
    document.getElementById('agent-search-form').requestSubmit();
    document.getElementById('agent-chat-close').click();
  });
  await sleep(700);
  const stackClosePending = await page.evaluate(() => ({
    snap: window.__snapshot(), stackHidden: document.getElementById('agent-stack').classList.contains('hidden'),
  }));
  check('closing chat immediately after submit cancels debounce and cannot reopen it',
    stackClosePending.snap.calls === callsBeforeStackClose.calls
    && stackClosePending.snap.localCalls === callsBeforeStackClose.localCalls
    && stackClosePending.snap.timeouts === callsBeforeStackClose.timeouts && stackClosePending.stackHidden,
  JSON.stringify({ callsBeforeStackClose, after: stackClosePending.snap }));
  await page.click('#agent-ball');
  await sleep(300);

  await page.focus('.agent-quick-send');
  await page.keyboard.down('Shift');
  await page.keyboard.press('Tab');
  await page.keyboard.up('Shift');
  const focusStyle = await page.$eval('#agent-quick-input', input => ({ outline: getComputedStyle(input).outlineWidth, style: getComputedStyle(input).outlineStyle, focused: document.activeElement === input }));
  check('keyboard-focused quick input has a visible focus ring', focusStyle.focused && focusStyle.outline === '2px' && focusStyle.style === 'solid', JSON.stringify(focusStyle));

  await page.setViewport({ width: 390, height: 844 });
  await page.evaluate(() => window.__app.agent.openBubbles(false));
  await sleep(350);
  await page.click('[data-agent-tool="search"]');
  await sleep(200);
  const mobile = await page.evaluate(() => {
    const ids = ['agent-stack', 'agent-search-form', 'agent-search-submit', 'agent-quick-input'];
    return ids.map(id => {
      const node = document.getElementById(id);
      const r = node.getBoundingClientRect();
      return { id, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    });
  });
  check('mobile search dock and visible controls stay within viewport', mobile.every(r => r.left >= 0 && r.right <= 390 && r.top >= 0 && r.bottom <= 844), JSON.stringify(mobile));
  await page.click('#agent-search-close');
  const mobileFocus = await page.evaluate(() => document.activeElement?.id);
  check('mobile search close restores quick input focus', mobileFocus === 'agent-quick-input', mobileFocus);
  await page.click('#agent-chat-close');
  const chatCloseFocus = await page.evaluate(() => document.activeElement?.id);
  check('chat close returns focus to agent ball', chatCloseFocus === 'agent-ball', chatCloseFocus);

  // 第二轮改动把「无摘要证据卡」的说明行收敛成三条可达文案（src/agent.js:601-607）。
  // 旧的「AI 生成 · 依据下列…」永远渲染不出来：只有 result.summary 为空才会走到这句，
  // 而那条分支本身就不可能标注 AI 生成，属于死代码已被删除，所以这里钉住真正出现的三种说法。
  await page.setViewport({ width: 1440, height: 900 });
  const summaryLessCases = [
    { mode: 'internalEx', badge: '站内精选资料', bubble: '站内资料', meta: '站内精选资料摘录 · 条目来自本站编辑内容，没有外部原始链接。', anchors: 0, statics: 1 },
    { mode: 'aiErrorNoSummary', badge: '公开来源检索', bubble: '公开来源', meta: 'AI 总结未完成 · 以下为来源摘要与原始链接。', anchors: 1, statics: 0 },
    { mode: 'noAi', badge: '公开来源检索', bubble: '公开来源', meta: '未调用 AI · 以下为来源摘要与原始链接。', anchors: 1, statics: 0 },
  ];
  for (const testCase of summaryLessCases) {
    const before = await page.evaluate(() => window.__snapshot());
    // 上一轮的搜索列可能还开着，用 openBubbles 而不是点球：点球是 toggle，会把栈关掉。
    await page.evaluate(() => window.__app.agent.openBubbles(false));
    await sleep(300);
    await page.click('[data-agent-tool="search"]');
    await page.evaluate(mode => { window.__searchMode = mode; }, testCase.mode);
    await page.$eval('#agent-search-form', form => form.requestSubmit());
    await page.waitForFunction(expected => (window.__lastCard()?.metas || []).includes(expected), { timeout: 5000 }, testCase.meta);
    const summaryLess = await page.evaluate(meta => ({
      card: window.__lastCard(), snap: window.__snapshot(),
      // 一次检索只出一张卡：气泡列会被裁到 4 条，所以按说明行来数这一轮新增了几张卡。
      matching: [...document.querySelectorAll('.agent-evidence')].filter(node => node.textContent.includes(meta)).length,
    }), testCase.meta);
    const summaryLessBubble = await page.evaluate(() => window.__settleAssistant());
    check(`a summary-less ${testCase.mode} card uses the reachable meta copy instead of the removed AI 生成 · 依据下列 dead string`,
      summaryLess.card.badge === testCase.badge && summaryLess.card.summaryBadge === undefined
      && summaryLess.card.metas.includes(testCase.meta) && !/AI 生成 · 依据下列/.test(summaryLess.card.text)
      && !/AI 生成/.test(summaryLess.card.text) && summaryLess.card.mediaGrids === 0
      && summaryLess.matching === 1, JSON.stringify(summaryLess.card));
    check(`a summary-less ${testCase.mode} search costs exactly one three-source round and one POST`,
      summaryLess.snap.calls === before.calls + 1 && summaryLess.snap.localCalls === before.localCalls + 3
      && summaryLess.snap.timeouts === before.timeouts + 3, JSON.stringify({ before, ...summaryLess.snap }));
    check(`the summary-less ${testCase.mode} bubble carries the renamed ${testCase.bubble} badge and never claims AI`,
      summaryLessBubble.badge === testCase.bubble && !/AI 已基于公开来源总结|AI 生成/.test(summaryLessBubble.text),
    JSON.stringify(summaryLessBubble));
    // 站内条目没有 url：绝不把它伪装成可核对的原始链接，这是必须保住的诚实不变量。
    check(`a summary-less ${testCase.mode} card renders ${testCase.anchors} verifiable links and ${testCase.statics} link-less entries`,
      summaryLess.card.anchorSources === testCase.anchors && summaryLess.card.staticEntries === testCase.statics,
    JSON.stringify({ anchors: summaryLess.card.anchorSources, statics: summaryLess.card.staticEntries }));
  }

  await finish(browser, errs);
} catch (error) {
  console.error(error);
  console.error('DEBUG', await page.evaluate(() => ({
    calls: window.__searchCalls,
    mode: window.__searchMode,
    status: document.getElementById('agent-search-status')?.textContent,
    searchHidden: document.getElementById('agent-search-form')?.classList.contains('hidden'),
    stackHidden: document.getElementById('agent-stack')?.classList.contains('hidden'),
    bubbles: document.getElementById('agent-bubbles')?.textContent,
    busy: document.getElementById('agent-quick-form')?.getAttribute('aria-busy'),
  })).catch(() => null));
  await browser.close();
  process.exit(1);
}
