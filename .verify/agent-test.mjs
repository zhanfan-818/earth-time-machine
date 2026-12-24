// Agent 主线回归：真实浏览器点击、精确 DOM 状态与对话内容断言。
// 用法：node .verify/agent-test.mjs [url]
import { launch, gotoApp, reporter, sleep } from './harness.mjs';

const { browser, page, errs } = await launch();
const { check, finish } = reporter();

async function openChat() {
  await page.click('#agent-ball');
  await sleep(450);
}
async function closeChat() {
  await page.click('#agent-chat-close');
}
async function waitForOptions(count = 2) {
  await page.waitForFunction(min => {
    const stack = document.getElementById('agent-stack');
    return !stack.classList.contains('hidden') && stack.querySelectorAll('button.agent-bub.opt').length >= min;
  }, { timeout: 8000 }, count);
}

try {
  await gotoApp(page);
  await page.evaluate(() => {
    Object.assign(window.__app.agent.timings, {
      idleMs: 60000, nudgeMs: 60000, fadeMs: 60000, edgeMs: 60000,
    });
    window.__chatCalls = 0;
    const original = window.fetch.bind(window);
    window.fetch = (url, options) => {
      const mode = String(url).includes('/functions/v1/app') ? JSON.parse(options?.body || '{}').mode : '';
      if (mode === 'chat') window.__chatCalls += 1;
      if (mode === 'chat' || mode === 'tts') {
        return Promise.resolve(new Response(JSON.stringify({ ok: false, error: 'service_not_configured' }), {
          status: 503, headers: { 'Content-Type': 'application/json' },
        }));
      }
      return original(url, options);
    };
  });

  const ball = await page.$eval('#agent-ball', node => {
    const r = node.getBoundingClientRect();
    return { visible: r.width > 0 && r.height > 0, logo: node.querySelector('img')?.src.includes('qwen-logo'), x: r.left, y: r.top };
  });
  check('qwen ball is visible with logo', ball.visible && ball.logo, JSON.stringify(ball));

  const box = await (await page.$('#agent-ball')).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(300, 200, { steps: 12 });
  await page.mouse.up();
  await sleep(200);
  const dragged = await page.$eval('#agent-ball', node => {
    const r = node.getBoundingClientRect();
    return { x: r.left, y: r.top, right: r.right, bottom: r.bottom };
  });
  check('ball drags across screen and remains clamped', Math.abs(dragged.x - ball.x) > 100 && Math.abs(dragged.y - ball.y) > 100
    && dragged.x >= 0 && dragged.y >= 0 && dragged.right <= 1440 && dragged.bottom <= 900, JSON.stringify(dragged));

  await page.click('#agent-ball');
  const rollState = await page.evaluate(() => ({
    panelHidden: document.getElementById('agent-panel').classList.contains('hidden'),
    stackVisible: !document.getElementById('agent-stack').classList.contains('hidden'),
    quickVisible: !document.getElementById('agent-quick-form').classList.contains('hidden'),
    rolling: document.getElementById('agent-stack').classList.contains('rolling'),
  }));
  check('left click opens bubble mode, not legacy panel', rollState.panelHidden && rollState.stackVisible && rollState.quickVisible, JSON.stringify(rollState));
  check('left click plays roll-out animation from ball', rollState.rolling, JSON.stringify(rollState));
  await sleep(450);
  const opened = await page.evaluate(() => ({
    stack: !document.getElementById('agent-stack').classList.contains('hidden'),
    composer: document.getElementById('agent-stack').contains(document.getElementById('agent-quick-form')),
    panelHidden: document.getElementById('agent-panel').classList.contains('hidden'),
    expanded: document.getElementById('agent-ball').getAttribute('aria-expanded'),
  }));
  check('bubble chat keeps its dock composer and expanded state', opened.stack && opened.composer && opened.panelHidden && opened.expanded === 'true', JSON.stringify(opened));

  await page.type('#agent-quick-input', '我想去看深圳的变迁');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__app.state.activeTheater === 'shenzhen' && window.__app.state.mode === 'compare', { timeout: 15000 });
  await page.waitForFunction(() => [...document.querySelectorAll('#agent-bubbles .agent-bub.agent p')].some(node => node.textContent.includes('岸线')), { timeout: 15000 });
  const shenzhen = await page.evaluate(() => ({
    theater: window.__app.state.activeTheater,
    mode: window.__app.state.mode,
    user: [...document.querySelectorAll('#agent-bubbles .agent-bub.user')].some(node => node.textContent.includes('我想去看深圳的变迁')),
    agent: [...document.querySelectorAll('#agent-bubbles .agent-bub.agent')].some(node => node.textContent.includes('深圳')),
    reply: [...document.querySelectorAll('#agent-bubbles .agent-bub.agent p')].map(node => node.textContent).find(text => text.includes('岸线')) || '',
    tails: document.querySelectorAll('#agent-bubbles .agent-bub.tail').length,
    compareVisible: !document.getElementById('compare-controls').classList.contains('hidden'),
  }));
  check('Shenzhen chat records exact request and enters compare with grounded reply', shenzhen.theater === 'shenzhen' && shenzhen.mode === 'compare'
    && shenzhen.user && shenzhen.agent && shenzhen.reply.includes('前海') && shenzhen.compareVisible, JSON.stringify(shenzhen));
  check('latest reply has one tail pointing at ball', shenzhen.tails === 1, String(shenzhen.tails));
  await closeChat();
  const chatClose = await page.evaluate(() => ({ hidden: document.getElementById('agent-stack').classList.contains('hidden'), focus: document.activeElement?.id }));
  check('chat close hides stack and returns focus to ball', chatClose.hidden && chatClose.focus === 'agent-ball', JSON.stringify(chatClose));

  await page.evaluate(() => { window.__app.agent.timings.nudgeMs = 500; window.__app.showTheater('pudong'); });
  await waitForOptions(4);
  const options = await page.$$eval('#agent-bubbles button.agent-bub.opt', nodes => nodes.map(node => node.textContent));
  check('proactive scene nudge exposes multiple actionable option bubbles', options.some(text => text.includes('知识点'))
    && options.some(text => text.includes('换个剧场')) && options.some(text => text.includes('先不用')), JSON.stringify(options));
  await page.evaluate(() => [...document.querySelectorAll('#agent-bubbles button.agent-bub.opt')].find(node => node.textContent.includes('知识点')).click());
  await page.waitForFunction(() => [...document.querySelectorAll('#agent-bubbles .agent-bub.agent p')].some(node => node.textContent.includes('功能置换')), { timeout: 15000 });
  const knowledge = await page.evaluate(() => ({
    reply: [...document.querySelectorAll('#agent-bubbles .agent-bub.agent p')].map(node => node.textContent).find(text => text.includes('城市空间结构')) || '',
    badge: [...document.querySelectorAll('#agent-bubbles .agent-badge')].some(node => node.textContent.includes('内置卡片')),
    quick: !document.getElementById('agent-quick-form').classList.contains('hidden'),
    panelHidden: document.getElementById('agent-panel').classList.contains('hidden'),
  }));
  check('knowledge shortcut executes and renders its card reply in bubble mode', knowledge.quick && knowledge.panelHidden
    && knowledge.badge && knowledge.reply.includes('功能置换') && !knowledge.reply.includes('AI 暂不可用') && knowledge.reply.length > 20, JSON.stringify(knowledge));

  await closeChat();
  await page.evaluate(() => window.__app.showTheater('aral'));
  await waitForOptions();
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('#agent-bubbles button.agent-bub.opt')].find(node => node.textContent.includes('先不用'));
    button.focus();
    button.click();
  });
  const dismissed = await page.evaluate(() => ({
    hidden: document.getElementById('agent-stack').classList.contains('hidden'),
    options: document.querySelectorAll('#agent-bubbles button.agent-bub.opt').length,
    focus: document.activeElement?.id,
  }));
  check('dismiss removes the focused nudge group and returns focus to ball', dismissed.hidden && dismissed.options === 0
    && dismissed.focus === 'agent-ball', JSON.stringify(dismissed));
  await page.evaluate(() => window.__app.showTheater('aral'));
  await sleep(900);
  const staysDismissed = await page.evaluate(() => ({ hidden: document.getElementById('agent-stack').classList.contains('hidden'), options: document.querySelectorAll('#agent-bubbles button.agent-bub.opt').length }));
  check('dismissed scene does not immediately re-nudge', staysDismissed.hidden && staysDismissed.options === 0, JSON.stringify(staysDismissed));

  await page.evaluate(() => window.__app.showTheater('pudong'));
  await waitForOptions(4);
  await page.click('#agent-ball', { button: 'right' });
  const panelRoll = await page.evaluate(() => ({
    visible: !document.getElementById('agent-panel').classList.contains('hidden'),
    rolling: document.getElementById('agent-panel').classList.contains('rolling'),
    stackHidden: document.getElementById('agent-stack').classList.contains('hidden'),
    history: document.getElementById('agent-messages').textContent,
  }));
  check('right click opens full chat, hides stack and preserves Shenzhen history', panelRoll.visible && panelRoll.stackHidden && panelRoll.history.includes('深圳'), JSON.stringify({ visible: panelRoll.visible, stackHidden: panelRoll.stackHidden, hasShenzhen: panelRoll.history.includes('深圳') }));
  check('full chat plays roll-to-center animation', panelRoll.rolling, JSON.stringify(panelRoll));
  await sleep(500);
  const center = await page.$eval('#agent-panel', node => {
    const r = node.getBoundingClientRect();
    return { dx: Math.abs(r.left + r.width / 2 - innerWidth / 2), dy: Math.abs(r.top + r.height / 2 - innerHeight / 2) };
  });
  check('full chat rests at screen center', center.dx < 4 && center.dy < 4, JSON.stringify(center));
  await page.evaluate(() => { window.__app.agent.timings.nudgeMs = 500; });
  await page.click('#agent-close');
  const panelClose = await page.evaluate(() => ({ hidden: document.getElementById('agent-panel').classList.contains('hidden'), focus: document.activeElement?.id }));
  check('full chat close returns focus to ball', panelClose.hidden && panelClose.focus === 'agent-ball', JSON.stringify(panelClose));
  await waitForOptions(4);
  check('closing full chat re-arms proactive bubbles', await page.$eval('#agent-stack', node => node.textContent.includes('注意到你在看') && node.textContent.includes('浦东')), 'Pudong nudge restored');

  await closeChat();
  await openChat();
  const callsBeforeGuide = await page.evaluate(() => window.__chatCalls);
  await page.type('#agent-quick-input', '时间轴怎么操作');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => [...document.querySelectorAll('#agent-bubbles .agent-bub.agent p')].some(node => node.textContent.includes('拍摄日期')), { timeout: 5000 });
  const guideAnswer = await page.evaluate(() => ({
    reply: [...document.querySelectorAll('#agent-bubbles .agent-bub.agent p')].map(node => node.textContent).find(text => text.includes('拍摄日期')) || '',
    calls: window.__chatCalls,
  }));
  check('operation question gets a local guide answer without model call', guideAnswer.reply.includes('影像版本发布日期')
    && guideAnswer.reply.includes('拍摄日期') && guideAnswer.calls === callsBeforeGuide, JSON.stringify({ reply: guideAnswer.reply, calls: guideAnswer.calls }));

  await closeChat();
  await openChat();
  await page.type('#agent-quick-input', '我想看侏罗纪');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__app.state.mode === 'deeptime' && document.getElementById('deep-name')?.textContent === '侏罗纪', { timeout: 15000 });
  await page.waitForFunction(() => [...document.querySelectorAll('#agent-bubbles .agent-bub.agent p')].some(node => node.textContent.includes('好，回到「侏罗纪」')), { timeout: 5000 });
  const jurassic = await page.evaluate(() => ({
    mode: window.__app.state.mode,
    period: document.getElementById('deep-name').textContent,
    reply: [...document.querySelectorAll('#agent-bubbles .agent-bub.agent p')].map(node => node.textContent).find(text => text.includes('侏罗纪')) || '',
  }));
  check('Jurassic chat enters deep time and records the period reply', jurassic.mode === 'deeptime' && jurassic.period === '侏罗纪' && jurassic.reply.includes('侏罗纪'), JSON.stringify(jurassic));
  await page.evaluate(() => { window.__app.agent.timings.nudgeMs = 600; });
  await closeChat();
  await page.click('#deep-next');
  await page.waitForFunction(() => {
    const stack = document.getElementById('agent-stack');
    return !stack.classList.contains('hidden') && stack.textContent.includes('白垩纪') && stack.querySelectorAll('button.agent-bub.opt').length >= 3;
  }, { timeout: 8000 });
  check('deep-time nudge follows period switch through real next control', await page.$eval('#agent-stack', node => node.textContent.includes('现在是「白垩纪」')), 'Cretaceous nudge');
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('#agent-bubbles button.agent-bub.opt')].find(node => node.textContent.includes('先不用'));
    button.focus();
    button.click();
  });
  const deepDismissed = await page.evaluate(() => ({ hidden: document.getElementById('agent-stack').classList.contains('hidden'), focus: document.activeElement?.id }));
  check('deep-time dismiss clears nudge and restores ball focus', deepDismissed.hidden && deepDismissed.focus === 'agent-ball', JSON.stringify(deepDismissed));
  await page.click('#deep-exit');
  await page.waitForFunction(() => window.__app.state.mode === 'explore');
  check('deep exit returns to explore', true, 'explore');

  await page.evaluate(() => window.__app.showTheater('aral'));
  await page.waitForFunction(() => window.__app.state.activeTheater === 'aral', { timeout: 8000 });
  check('theater API still enters Aral theater', await page.evaluate(() => __app.state.activeTheater === 'aral'), 'aral');
  check('compare controls visible in theater', await page.$eval('#compare-controls', node => !node.classList.contains('hidden')), 'compare controls');
  await page.click('#btn-compare');
  await page.waitForFunction(() => window.__app.state.mode === 'explore', { timeout: 8000 });
  check('compare toggle exits back to explore', true, 'explore');
  check('timeline visible after leaving compare', await page.$eval('#timeline-bar', node => !node.classList.contains('hidden')), 'timeline');

  await page.evaluate(() => { window.__app.agent.timings.idleMs = 1200; window.__app.agent.resetGreeting(); });
  await waitForOptions();
  check('idle greeting bubble group offers options', await page.$eval('#agent-stack', node => node.textContent.includes('你好，我是千问时光向导')), 'greeting');

  await page.evaluate(() => {
    const node = document.querySelector('.brand-text');
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.waitForSelector('#agent-ask:not(.hidden)', { timeout: 5000 });
  check('selected text surfaces ask-Qwen chip', true, '#agent-ask');
  await page.click('#agent-ask');
  await page.waitForFunction(() => {
    const asked = [...document.querySelectorAll('#agent-bubbles .agent-bub.user')].some(node => node.textContent.includes('地球时光机'));
    return asked && document.querySelectorAll('#agent-bubbles .agent-bub.agent').length >= 2;
  }, { timeout: 15000 });
  check('ask chip sends selection as a bubble question and renders reply', await page.evaluate(() => {
    const quick = !document.getElementById('agent-quick-form').classList.contains('hidden');
    const asked = [...document.querySelectorAll('#agent-bubbles .agent-bub.user')].some(node => node.textContent.includes('地球时光机'));
    return quick && asked && document.querySelectorAll('#agent-bubbles .agent-bub.agent').length >= 2;
  }), 'selection question answered');
  await page.waitForFunction(() => document.getElementById('agent-quick-form').getAttribute('aria-busy') === 'false'
    && [...document.querySelectorAll('#agent-bubbles .agent-bub.agent p')].at(-1)?.textContent.includes('检查连接后'), { timeout: 15000 });

  await page.evaluate(() => document.getElementById('agent-quick-input').focus());
  const focusRing = await page.$eval('#agent-quick-input', node => {
    const style = getComputedStyle(node);
    return { style: style.outlineStyle, width: style.outlineWidth, color: style.outlineColor };
  });
  check('quick input uses a controlled focus treatment', focusRing.style === 'none' || focusRing.width === '2px', JSON.stringify(focusRing));

  await page.evaluate(() => {
    const input = document.getElementById('agent-quick-input');
    input.value = '你好';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  });
  await page.evaluate(() => {
    window.__typeLengths = [];
    const sample = () => {
      const nodes = [...document.getElementById('agent-bubbles').children];
      const userIndex = nodes.findIndex(node => node.classList.contains('user') && node.textContent.trim() === '你好');
      const reply = nodes.slice(userIndex + 1).find(node => node.classList.contains('agent') && node.querySelector('p'));
      if (reply) window.__typeLengths.push(reply.querySelector('p').textContent.length);
    };
    window.__typeObserver = new MutationObserver(sample);
    window.__typeObserver.observe(document.getElementById('agent-bubbles'), { childList: true, characterData: true, subtree: true });
  });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => {
    const nodes = [...document.getElementById('agent-bubbles').children];
    const userIndex = nodes.findIndex(node => node.classList.contains('user') && node.textContent.trim() === '你好');
    const reply = nodes.slice(userIndex + 1).find(node => node.classList.contains('agent') && node.querySelector('p'));
    return reply?.querySelector('p')?.textContent.includes('检查连接后')
      && document.getElementById('agent-quick-form').getAttribute('aria-busy') === 'false';
  }, { timeout: 15000 });
  const typeLengths = await page.evaluate(() => {
    window.__typeObserver.disconnect();
    return window.__typeLengths;
  });
  check('reply reveals char-by-char with typewriter', typeLengths.some((length, index) => index > 0 && length > typeLengths[index - 1])
    && new Set(typeLengths).size >= 3, JSON.stringify(typeLengths));
  await sleep(6200);
  const idleState = await page.evaluate(() => {
    const stack = document.getElementById('agent-stack');
    const quick = document.getElementById('agent-quick-form');
    const visible = node => {
      const style = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
    };
    return {
      stackVisible: visible(stack) && !stack.classList.contains('hidden'),
      quickVisible: visible(quick) && !quick.classList.contains('hidden'),
      fading: stack.classList.contains('fading'),
      expanded: document.getElementById('agent-ball').getAttribute('aria-expanded'),
    };
  });
  check('bubbles stay visible after idle beyond the old fade cycle', idleState.stackVisible && idleState.quickVisible
    && !idleState.fading && idleState.expanded === 'true', JSON.stringify(idleState));

  const stackBox = await (await page.$('#agent-stack')).boundingBox();
  await page.mouse.move(stackBox.x + stackBox.width / 2, stackBox.y + 10);
  await sleep(6200);
  const hoverState = await page.evaluate(() => {
    const stack = document.getElementById('agent-stack');
    const quick = document.getElementById('agent-quick-form');
    const visible = node => {
      const style = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
    };
    return {
      stackVisible: visible(stack) && !stack.classList.contains('hidden'),
      quickVisible: visible(quick) && !quick.classList.contains('hidden'),
      fading: stack.classList.contains('fading'),
      expanded: document.getElementById('agent-ball').getAttribute('aria-expanded'),
    };
  });
  check('bubbles stay visible after hover beyond the old fade cycle', hoverState.stackVisible && hoverState.quickVisible
    && !hoverState.fading && hoverState.expanded === 'true', JSON.stringify(hoverState));
  await page.mouse.move(10, 10);
  await closeChat();

  await page.evaluate(() => { window.__app.agent.timings.edgeMs = 600; });
  const edgeBox = await (await page.$('#agent-ball')).boundingBox();
  await page.mouse.move(edgeBox.x + edgeBox.width / 2, edgeBox.y + edgeBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(720, 400, { steps: 10 });
  await page.mouse.up();
  await sleep(2600);
  const edge = await page.$eval('#agent-ball', node => {
    const r = node.getBoundingClientRect();
    return { left: r.left, right: r.right, width: innerWidth };
  });
  check('ball glides back to screen edge after conversation', edge.left <= 24 || edge.right >= edge.width - 24, JSON.stringify(edge));

  const compareBox = await (await page.$('#btn-compare')).boundingBox();
  await page.mouse.move(compareBox.x + compareBox.width / 2, compareBox.y + compareBox.height / 2);
  await page.mouse.down();
  await sleep(120);
  const pressed = await page.$eval('#btn-compare', node => getComputedStyle(node).scale);
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await sleep(300);
  const released = await page.$eval('#btn-compare', node => getComputedStyle(node).scale);
  check('press scales button to 0.96', Math.abs(parseFloat(pressed) - 0.96) < 0.02, pressed);
  check('button springs back to 1', Math.abs((released === 'none' ? 1 : parseFloat(released)) - 1) < 0.02, released);

  const radii = await page.evaluate(() => ({
    panel: parseFloat(getComputedStyle(document.getElementById('agent-panel')).borderRadius),
    bubble: parseFloat(getComputedStyle(document.querySelector('#agent-bubbles .agent-bub')).borderRadius),
    sidebar: parseFloat(getComputedStyle(document.getElementById('sidebar')).borderRadius),
  }));
  check('rounded panel, bubbles and sidebar retain their visual hierarchy', radii.panel >= 24 && radii.bubble >= 18 && radii.sidebar >= 18, JSON.stringify(radii));
  await page.evaluate(() => window.__app.stopVoice());
  const life = await page.evaluate(() => ({
    orbit: getComputedStyle(document.getElementById('agent-ball'), '::before').animationName,
    idle: getComputedStyle(document.querySelector('#agent-ball img')).animationName,
    spark: !!document.querySelector('#agent-ball .agent-ball-spark'),
  }));
  check('ball has orbit ring, idle life and spark', life.orbit === 'agent-orbit' && life.idle === 'agent-idle' && life.spark, JSON.stringify(life));

  await page.evaluate(() => {
    const previousFetch = window.fetch;
    const originalAudio = window.Audio;
    const originalSetTimeout = window.setTimeout.bind(window);
    const originalClearTimeout = window.clearTimeout.bind(window);
    window.__voiceTimeouts = [];
    window.__voiceSignals = [];
    window.__audioPlays = 0;
    window.setTimeout = (fn, ms, ...args) => {
      const id = originalSetTimeout(fn, ms, ...args);
      if (ms === 20000) window.__voiceTimeouts.push({ id, fn });
      return id;
    };
    window.fetch = (url, options) => {
      const mode = String(url).includes('/functions/v1/app') ? JSON.parse(options?.body || '{}').mode : '';
      if (mode === 'tts') {
        window.__voiceSignals.push(options.signal);
        return Promise.resolve(new Response(JSON.stringify({ ok: true, url: 'data:audio/wav;base64,' }), {
          headers: { 'Content-Type': 'application/json' },
        }));
      }
      return previousFetch(url, options);
    };
    window.Audio = class {
      play() { window.__audioPlays += 1; return new Promise(() => {}); }
      pause() {}
      removeAttribute() {}
      setAttribute() {}
    };
    window.__app.stopVoice();
    window.__app.speak('第一段朗读');
    window.__restoreVoiceTest = () => {
      window.__app.stopVoice();
      for (const item of window.__voiceTimeouts) originalClearTimeout(item.id);
      window.fetch = previousFetch;
      window.Audio = originalAudio;
      window.setTimeout = originalSetTimeout;
      window.clearTimeout = originalClearTimeout;
    };
  });
  await page.waitForFunction(() => window.__audioPlays === 1 && window.__voiceTimeouts.length === 1 && window.__voiceSignals.length === 1, { timeout: 5000 });
  await page.evaluate(() => window.__app.speak('第二段朗读'));
  await page.waitForFunction(() => window.__audioPlays === 2 && window.__voiceTimeouts.length === 2 && window.__voiceSignals.length === 2, { timeout: 5000 });
  const voiceRace = await page.evaluate(() => {
    const [oldRequest, newRequest] = window.__voiceTimeouts;
    oldRequest.fn();
    return {
      oldAborted: window.__voiceSignals[0].aborted,
      newAbortedByOldTimeout: window.__voiceSignals[1].aborted,
      newAbortedByOwnTimeout: (newRequest.fn(), window.__voiceSignals[1].aborted),
    };
  });
  check('old audio.play timeout cannot abort a newer voice request', voiceRace.oldAborted
    && !voiceRace.newAbortedByOldTimeout && voiceRace.newAbortedByOwnTimeout, JSON.stringify(voiceRace));
  await page.evaluate(() => window.__restoreVoiceTest());

  await page.evaluate(() => Object.assign(window.__app.agent.timings, { fadeMs: 60000, edgeMs: 60000, nudgeMs: 60000, idleMs: 60000 }));
  await page.setViewport({ width: 390, height: 844 });
  await sleep(350);
  await page.evaluate(() => window.__app.agent.openBubbles(false));
  await sleep(450);
  const mobile = await page.evaluate(() => ['agent-ball', 'agent-stack', 'agent-quick-input'].map(id => {
    const node = document.getElementById(id), style = getComputedStyle(node), r = node.getBoundingClientRect();
    return { id, visible: style.display !== 'none' && style.visibility !== 'hidden' && r.width > 0 && r.height > 0,
      left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  }));
  check('mobile ball, chat and composer are visible and inside viewport', mobile.every(r => r.visible
    && r.left >= 0 && r.right <= 390 && r.top >= 0 && r.bottom <= 844), JSON.stringify(mobile));
  await closeChat();
  await page.click('#agent-ball', { button: 'right' });
  await sleep(500);
  const mobilePanel = await page.$eval('#agent-panel', node => {
    const style = getComputedStyle(node), r = node.getBoundingClientRect();
    return { visible: style.display !== 'none' && style.visibility !== 'hidden' && r.width > 0 && r.height > 0,
      left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  });
  check('mobile full chat is visible and inside viewport', mobilePanel.visible && mobilePanel.left >= 0
    && mobilePanel.right <= 390 && mobilePanel.top >= 0 && mobilePanel.bottom <= 844, JSON.stringify(mobilePanel));

  await finish(browser, errs);
} catch (error) {
  console.error(error);
  console.error('DEBUG', await page.evaluate(() => ({
    input: document.getElementById('agent-quick-input')?.value,
    busy: document.getElementById('agent-quick-form')?.getAttribute('aria-busy'),
    focus: document.activeElement?.id,
    bubbles: [...document.getElementById('agent-bubbles')?.children || []].map(node => ({ cls: node.className, text: node.textContent })),
  })).catch(() => null));
  await browser.close();
  process.exit(1);
}
