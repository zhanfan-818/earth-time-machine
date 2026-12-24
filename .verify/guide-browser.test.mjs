import { launch, URL, reporter, sleep } from './harness.mjs';

const { browser, page, errs } = await launch();
const { check, finish } = reporter();

// 与 src/guide.js:24 / :37 逐字对齐：文案回归只在浏览器里核对才有意义，
// 因为打包后的 dist 才是用户实际读到的东西。
const GUIDE_TIP_EXPLORE = '扩展搜索先在浏览器内并行直连 OpenAlex、DOAJ、Crossref 取证，都没采到时再由服务端自查境外源；AI 只总结真正拿到的公开来源并保留原始链接，摘要可能有偏差，视频跳到原站观看。';
const GUIDE_REPLY_EXPLORE = '打开千问聊天，点击「扩展搜索」，它会自动带上当前地点和时间，也可手动修改。先在浏览器内并行直连 OpenAlex、DOAJ、Crossref 取证，都没采到时再由服务端自查境外源，然后让 AI 总结真正拿到的公开来源并保留原始链接。';

async function bootFirstVisit(entry = 'intro-start') {
  await page.evaluateOnNewDocument(() => {
    localStorage.removeItem('etm-guide-seen-v1');
    sessionStorage.removeItem('etm-first-visit-test');
  });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('#loading.hidden', { timeout: 20000 });
  await page.click(`#${entry}`);
  await sleep(500);
}

async function exitHitState() {
  return page.evaluate(() => {
    const exit = document.getElementById('deep-exit');
    const r = exit.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { containsHit: exit === hit || exit.contains(hit), hitId: hit?.closest('button')?.id || hit?.id || hit?.tagName };
  });
}

async function guideState() {
  return page.evaluate(() => {
    const widget = document.getElementById('agent-guide-widget');
    const next = document.getElementById('agent-guide-next');
    const measure = node => {
      const style = getComputedStyle(node), r = node.getBoundingClientRect();
      const visible = style.display !== 'none' && style.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      return {
        visible,
        inside: visible && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
        rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height },
      };
    };
    return {
      display: getComputedStyle(widget).display,
      hiddenClass: widget.classList.contains('hidden'),
      widget: measure(widget),
      next: measure(next),
      focus: document.activeElement?.id || document.activeElement?.tagName,
      title: document.getElementById('agent-guide-title').textContent,
      count: document.getElementById('agent-guide-count').textContent,
      seen: localStorage.getItem('etm-guide-seen-v1'),
      viewport: { width: innerWidth, height: innerHeight },
    };
  });
}

async function clickDeepExit() {
  const exit = await page.$eval('#deep-exit', node => {
    const r = node.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.click(exit.x, exit.y);
  await page.waitForFunction(() => window.__app.state.mode === 'explore');
  await page.waitForFunction(() => {
    const widget = document.getElementById('agent-guide-widget');
    const r = widget.getBoundingClientRect();
    return getComputedStyle(widget).display !== 'none' && r.width > 0 && r.height > 0
      && document.activeElement?.id === 'agent-guide-next';
  }, { timeout: 5000 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

try {
  // 真实入口先进入深时，再启动 guide；CSS 隐藏期间不能按 0 尺寸定位。
  await bootFirstVisit('intro-deeptime');
  await page.waitForFunction(() => document.body.classList.contains('deeptime') && window.__app.state.mode === 'deeptime');
  const desktopHidden = await guideState();
  check('real deep-time entry preserves a hidden first guide step', desktopHidden.display === 'none'
    && !desktopHidden.hiddenClass && desktopHidden.count === '1 / 4' && desktopHidden.seen === null
    && !desktopHidden.widget.visible, JSON.stringify(desktopHidden));
  const desktopEntryHit = await exitHitState();
  check('hidden-entry guide does not cover the desktop deep exit', desktopEntryHit.containsHit && desktopEntryHit.hitId === 'deep-exit', JSON.stringify(desktopEntryHit));
  await clickDeepExit();
  const desktopRestored = await guideState();
  check('desktop real entry restores visible in-bounds guide and focuses next', desktopRestored.widget.inside
    && desktopRestored.next.inside && desktopRestored.focus === 'agent-guide-next'
    && desktopRestored.count === '1 / 4' && desktopRestored.title === desktopHidden.title
    && desktopRestored.seen === null && desktopRestored.focus !== 'body', JSON.stringify(desktopRestored));

  await page.click('#agent-guide-close');
  const desktopClosed = await page.evaluate(() => ({
    hidden: document.getElementById('agent-guide-widget').classList.contains('hidden'),
    seen: localStorage.getItem('etm-guide-seen-v1'),
    focus: document.activeElement?.id,
  }));
  check('explicit guide close stores completion and returns focus to ball', desktopClosed.hidden
    && desktopClosed.seen === '1' && desktopClosed.focus === 'agent-ball', JSON.stringify(desktopClosed));

  await bootFirstVisit();
  const initial = await guideState();
  check('first visit opens visible guide and focuses guideNext', initial.widget.visible && initial.next.visible
    && initial.focus === 'agent-guide-next', JSON.stringify(initial));
  check('first guide does not mark completion', initial.seen === null, String(initial.seen));

  await page.click('#agent-guide-next');
  await page.click('#agent-guide-next');
  const beforeDeep = await page.$eval('#agent-guide-title', node => node.textContent);
  await page.evaluate(() => window.__app.enterDeepTime('jurassic'));
  await page.waitForFunction(() => document.body.classList.contains('deeptime') && !document.getElementById('deeptime-bar').classList.contains('hidden'));
  const hidden = await guideState();
  check('desktop deep mode hides guide without completing or resetting it', hidden.display === 'none'
    && !hidden.hiddenClass && hidden.title === beforeDeep && hidden.count === '3 / 4'
    && hidden.seen === null && !hidden.widget.visible, JSON.stringify(hidden));
  const desktopHit = await exitHitState();
  check('desktop deep exit is the topmost hit target', desktopHit.containsHit && desktopHit.hitId === 'deep-exit', JSON.stringify(desktopHit));
  await clickDeepExit();
  const restored = await guideState();
  check('desktop exit restores the same visible, in-bounds guide step', restored.widget.inside && restored.next.inside
    && restored.focus === 'agent-guide-next' && restored.title === beforeDeep
    && restored.count === '3 / 4' && restored.seen === null, JSON.stringify(restored));

  await page.setViewport({ width: 390, height: 844 });
  await page.evaluate(() => window.__app.agent.startGuide(2));
  await sleep(500);
  const mobile = await guideState();
  check('mobile guide, next and voice controls are visible and inside viewport', mobile.widget.inside && mobile.next.inside
    && await page.$eval('#agent-guide-widget', node => {
      const voice = node.querySelector('.agent-voice-toggle');
      const style = getComputedStyle(voice), r = voice.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && r.width > 0 && r.height > 0
        && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
    }) && mobile.focus === 'agent-guide-next', JSON.stringify(mobile));

  await page.evaluate(() => window.__app.enterDeepTime('jurassic'));
  await page.waitForFunction(() => document.body.classList.contains('deeptime'));
  const mobileHidden = await guideState();
  const mobileHit = await exitHitState();
  check('mobile deep mode hides guide and leaves exit clickable', mobileHidden.display === 'none'
    && !mobileHidden.widget.visible && mobileHit.containsHit && mobileHit.hitId === 'deep-exit', JSON.stringify({ mobileHidden, mobileHit }));
  await clickDeepExit();
  const mobileRestored = await guideState();
  check('mobile exit restores compare step visibly and in bounds', mobileRestored.widget.inside
    && mobileRestored.next.inside && mobileRestored.focus === 'agent-guide-next'
    && mobileRestored.title === mobile.title && mobileRestored.count === '3 / 4', JSON.stringify(mobileRestored));

  // 手机横屏也走真实入口，隐藏后的 0 尺寸矩形不得伪装成边界通过。
  await page.setViewport({ width: 844, height: 390, isMobile: true, hasTouch: true });
  await bootFirstVisit('intro-deeptime');
  await page.waitForFunction(() => document.body.classList.contains('deeptime') && window.__app.state.mode === 'deeptime');
  const landscapeHidden = await guideState();
  const landscapeHit = await exitHitState();
  check('mobile landscape real entry hides guide and keeps deep exit reachable', landscapeHidden.display === 'none'
    && !landscapeHidden.widget.visible && landscapeHidden.count === '1 / 4' && landscapeHidden.seen === null
    && landscapeHit.containsHit && landscapeHit.hitId === 'deep-exit', JSON.stringify({ landscapeHidden, landscapeHit }));
  await clickDeepExit();
  const landscapeRestored = await guideState();
  check('mobile landscape exit restores positive-size guide, step and focus inside viewport', landscapeRestored.widget.visible
    && landscapeRestored.widget.inside && landscapeRestored.next.visible && landscapeRestored.next.inside
    && landscapeRestored.focus === 'agent-guide-next' && landscapeRestored.focus !== 'body'
    && landscapeRestored.title === landscapeHidden.title && landscapeRestored.count === '1 / 4'
    && landscapeRestored.seen === null, JSON.stringify(landscapeRestored));

  // 引导文案是用户唯一能看到「扩展搜索」链路说明的地方，第二轮产品改动把它改成
  // 「浏览器直连三源 + 服务端自查境外源」两层，所以必须在真实 DOM 里核对渲染出来的
  // 是新文案，而不是只在 Node 层比对模块常量（打包漂移只有浏览器能发现）。
  await page.setViewport({ width: 1440, height: 900 });
  await page.evaluate(() => window.__app.agent.startGuide(3));
  await sleep(400);
  const exploreStep = await page.evaluate(() => {
    const tip = document.getElementById('agent-guide-tip');
    const style = getComputedStyle(tip), r = tip.getBoundingClientRect();
    return {
      text: tip.textContent,
      rendered: style.display !== 'none' && style.visibility !== 'hidden' && r.width > 0 && r.height > 0,
      count: document.getElementById('agent-guide-count').textContent,
      next: document.getElementById('agent-guide-next').textContent,
    };
  });
  check('rendered explore tip names all three browser sources and admits the server fan-out stage',
    exploreStep.rendered && exploreStep.count === '4 / 4' && exploreStep.next === '开始探索'
    && exploreStep.text === GUIDE_TIP_EXPLORE
    && /先在浏览器内并行直连 OpenAlex、DOAJ、Crossref 取证/.test(exploreStep.text)
    && /都没采到时再由服务端自查境外源/.test(exploreStep.text)
    && /AI 只总结真正拿到的公开来源并保留原始链接/.test(exploreStep.text)
    && /摘要可能有偏差/.test(exploreStep.text) && /视频跳到原站观看/.test(exploreStep.text)
    // 旧口径已经过时：站内精选不再是「三源全挂」的唯一兜底，也不能谎称没调用 AI。
    && !/三个公开源全部不可达时.*站内精选/.test(exploreStep.text)
    && !/未调用/.test(exploreStep.text), JSON.stringify(exploreStep));

  // 向导问答走本地 guideReply：真实聊天里问「扩展搜索是什么」必须拿到同一句新文案，
  // 且不能因此发起任何检索（扩展搜索的取证链路只在用户显式提交搜索时才跑）。
  await page.evaluate(() => { document.getElementById('agent-guide-close').click(); });
  await sleep(200);
  await page.click('#agent-ball');
  await sleep(450);
  const guideAnswer = await page.evaluate(async () => {
    const read = () => {
      const node = [...document.querySelectorAll('#agent-bubbles .agent-bub.agent')]
        .find(candidate => !window.__guideSeenBubbles.has(candidate) && candidate.textContent.includes('打开千问聊天'));
      return node ? { text: node.querySelector('p')?.textContent || '', badge: node.querySelector('.agent-badge')?.textContent || '' } : null;
    };
    window.__guideSeenBubbles = new Set(document.querySelectorAll('#agent-bubbles .agent-bub.agent'));
    const input = document.getElementById('agent-quick-input');
    input.value = '扩展搜索是什么';
    document.getElementById('agent-quick-form').requestSubmit();
    // 助手气泡逐字打字，读全文要等它停止变长。
    let previous = null;
    for (let i = 0; i < 90; i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
      const current = read();
      if (current && previous && current.text === previous.text && current.text.length > 40) return current;
      previous = current;
    }
    return read();
  });
  check('chat answer for the extension-search question is the new two-tier copy served locally',
    !!guideAnswer && guideAnswer.badge === '内置向导' && guideAnswer.text === GUIDE_REPLY_EXPLORE
    && /先在浏览器内并行直连 OpenAlex、DOAJ、Crossref 取证/.test(guideAnswer.text)
    && /都没采到时再由服务端自查境外源/.test(guideAnswer.text)
    && /让 AI 总结真正拿到的公开来源并保留原始链接/.test(guideAnswer.text)
    && !/未调用 AI|三个公开源全部不可达/.test(guideAnswer.text), JSON.stringify(guideAnswer));

  await finish(browser, errs);
} catch (error) {
  console.error(error);
  await browser.close();
  process.exit(1);
}
