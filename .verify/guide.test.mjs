import test from 'node:test';
import assert from 'node:assert/strict';
import { GUIDE_STEPS, guideStepAt, guideReply } from '../src/guide.js';

// 第二轮产品改动把「扩展搜索」拆成两层：浏览器并行直连三源取证，都没采到时
// 服务端还会自己再查一轮境外源，所以指引不能再把链路说成只有浏览器一层。
test('guide has four ordered beginner steps with actionable copy', () => {
  assert.deepEqual(GUIDE_STEPS.map(step => step.id), ['find', 'time', 'compare', 'explore']);
  for (const step of GUIDE_STEPS) {
    assert.ok(step.title.length > 0);
    assert.ok(step.text.length > 12);
    assert.ok(step.tip.length > 8);
  }
  assert.equal(GUIDE_STEPS[3].tip, '扩展搜索先在浏览器内并行直连 OpenAlex、DOAJ、Crossref 取证，都没采到时再由服务端自查境外源；AI 只总结真正拿到的公开来源并保留原始链接，摘要可能有偏差，视频跳到原站观看。');
  // 三个浏览器直连源必须点名，用户才知道取证来自哪里。
  assert.match(GUIDE_STEPS[3].tip, /先在浏览器内并行直连 OpenAlex、DOAJ、Crossref 取证/);
  // 服务端兜底层确实会跑：文案必须承认浏览器没采到时服务端还自查一轮境外源。
  assert.match(GUIDE_STEPS[3].tip, /都没采到时再由服务端自查境外源/);
  assert.match(GUIDE_STEPS[3].tip, /AI 只总结真正拿到的公开来源并保留原始链接/);
  assert.match(GUIDE_STEPS[3].tip, /摘要可能有偏差/);
  assert.match(GUIDE_STEPS[3].tip, /视频跳到原站观看/);
  // The paid-model behaviour changed: the guide must no longer claim AI was not called.
  assert.doesNotMatch(GUIDE_STEPS[3].tip, /未调用(?:付费)?\s?AI/);
  // 浏览器层拿不到媒体，所以「只在浏览器里查」这种排他说法不能回来。
  assert.doesNotMatch(GUIDE_STEPS[3].tip, /仅(?:在|由)浏览器|全部不可达时才会改用站内/);
});

test('guideStepAt clamps invalid and out-of-range navigation', () => {
  assert.equal(guideStepAt(-1).id, 'find');
  assert.equal(guideStepAt(0).id, 'find');
  assert.equal(guideStepAt(2).id, 'compare');
  assert.equal(guideStepAt(99).id, 'explore');
  assert.equal(guideStepAt('not-a-number').id, 'find');
});

test('guideReply answers operation questions locally and accurately', () => {
  assert.match(guideReply('第一次来，怎么操作？'), /顶部搜索地点/);
  assert.match(guideReply('时间轴怎么用'), /影像版本发布日期/);
  assert.match(guideReply('双时对比如何使用'), /右上角「对比」/);
  assert.match(guideReply('深时模式是什么'), /地球演化/);
  const extension = guideReply('扩展搜索在哪里');
  assert.equal(extension, '打开千问聊天，点击「扩展搜索」，它会自动带上当前地点和时间，也可手动修改。先在浏览器内并行直连 OpenAlex、DOAJ、Crossref 取证，都没采到时再由服务端自查境外源，然后让 AI 总结真正拿到的公开来源并保留原始链接。');
  assert.match(extension, /点击「扩展搜索」/);
  assert.match(extension, /先在浏览器内并行直连 OpenAlex、DOAJ、Crossref 取证/);
  // 与服务端两层链路口径一致：浏览器没采到时服务端仍会自查境外源。
  assert.match(extension, /都没采到时再由服务端自查境外源/);
  assert.match(extension, /让 AI 总结真正拿到的公开来源并保留原始链接/);
  assert.doesNotMatch(extension, /未调用(?:付费)?\s?AI/);
  assert.doesNotMatch(extension, /才会改用站内精选资料/);
  assert.equal(guideReply('带我去深圳'), null);
  assert.equal(guideReply('深圳为什么会扩张？'), null);
});
