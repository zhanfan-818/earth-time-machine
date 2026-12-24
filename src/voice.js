import { el, toast } from './ui.js';

const ENDPOINT = '/functions/v1/app';
const ON_KEY = 'etm-voice-on';
const VOICE_KEY = 'etm-voice-id';

// DashScope qwen3-tts-flash 预置音色库
export const VOICES = [
  { id: 'Cherry', label: 'Cherry · 亲切女声' },
  { id: 'Serena', label: 'Serena · 沉稳女声' },
  { id: 'Ethan', label: 'Ethan · 阳光男声' },
  { id: 'Chelsie', label: 'Chelsie · 活泼女声' },
  { id: 'Dylan', label: 'Dylan · 北京男声' },
  { id: 'Jada', label: 'Jada · 上海女声' },
  { id: 'Sunny', label: 'Sunny · 四川女声' },
];

const ICON_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6"/><path d="M18 6.8a7.4 7.4 0 0 1 0 10.4"/></svg>';
const ICON_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>';

export function initVoice(app) {
  let on = localStorage.getItem(ON_KEY) !== '0';
  let voice = VOICES.some(v => v.id === localStorage.getItem(VOICE_KEY)) ? localStorage.getItem(VOICE_KEY) : 'Cherry';
  let seq = 0, audio = null, controller = null, utter = null;
  let speaking = false, engine = 'idle', source = 'agent';

  const ball = document.getElementById('agent-ball');
  const panel = document.getElementById('agent-panel');
  const stack = document.getElementById('agent-stack');
  const voiceTools = document.getElementById('agent-voice-tools');

  const makeToggle = mini => el('button', {
    class: 'agent-voice-toggle' + (mini ? ' mini' : ''), type: 'button',
    onclick: () => setOn(!on)
  });
  const makeSelect = () => {
    const node = el('select', {
      class: 'agent-voice-select', 'aria-label': '千问语音音色',
      onchange: () => { voice = node.value; localStorage.setItem(VOICE_KEY, voice); sync(); }
    }, VOICES.map(v => el('option', { value: v.id, text: v.label })));
    node.value = voice;
    return node;
  };
  const toggle = makeToggle(false), miniToggle = makeToggle(true), widgetToggle = makeToggle(false);
  const select = makeSelect(), widgetSelect = makeSelect();
  const note = el('span', { class: 'agent-voice-note' });
  const miniNote = el('span', { class: 'agent-voice-note' });
  const widgetNote = el('span', { class: 'agent-voice-note' });

  panel.querySelector('.agent-head').insertAdjacentElement('afterend',
    el('div', { class: 'agent-voicebar', role: 'group', 'aria-label': '语音朗读控制' }, [toggle, select, note]));
  stack.querySelector('.agent-chat-head').insertAdjacentElement('afterend',
    el('div', { class: 'agent-voicebar mini', role: 'group', 'aria-label': '语音朗读控制' }, [miniToggle, miniNote]));
  voiceTools.appendChild(el('div', { class: 'agent-voicebar', role: 'group', 'aria-label': '语音朗读控制' }, [widgetToggle, widgetSelect, widgetNote]));

  function sync() {
    for (const b of [toggle, miniToggle, widgetToggle]) {
      b.innerHTML = (on ? ICON_ON : ICON_OFF) + (b.classList.contains('mini') ? '' : `<span>${on ? '语音开' : '静音'}</span>`);
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', on ? '关闭语音朗读' : '开启语音朗读');
      b.title = on ? '点击静音（立即停止朗读）' : '点击开启语音朗读';
      b.classList.toggle('muted', !on);
    }
    for (const node of [select, widgetSelect]) {
      node.value = voice;
      node.disabled = !on;
    }
    const label = speaking
      ? (engine === 'qwen' ? '千问语音朗读中…' : '浏览器本地语音朗读中…')
      : (on ? (engine === 'unavailable' ? '语音暂不可用' : '千问 TTS 音色库 · 7 音色') : '已静音');
    note.textContent = label;
    widgetNote.textContent = label;
    miniNote.textContent = speaking ? (engine === 'qwen' ? '朗读中…' : '本地语音…') : (on ? '语音开' : '静音');
    ball.classList.toggle('speaking', speaking);
    ball.setAttribute('aria-label', speaking ? '千问时光向导：正在语音朗读' : '千问时光向导：左键气泡对话，右键完整聊天框，可拖动到任意位置');
  }

  function finish(my) {
    if (my !== seq) return;
    speaking = false; engine = 'idle'; audio = null; utter = null;
    sync();
  }

  function stop() {
    seq++;
    controller?.abort(); controller = null;
    if (audio) { audio.onended = null; audio.onerror = null; audio.pause(); audio.removeAttribute('src'); audio = null; }
    if (utter) { utter.onend = null; utter.onerror = null; window.speechSynthesis?.cancel(); utter = null; }
    speaking = false; engine = 'idle'; source = 'agent';
    sync();
  }

  function speakLocal(text, my) {
    const synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
      if (my === seq) { speaking = false; engine = 'unavailable'; sync(); }
      return;
    }
    utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'zh-CN'; utter.rate = 1.02;
    const zh = synth.getVoices?.().find(v => /^zh|Chinese/i.test(v.lang || ''));
    if (zh) { try { utter.voice = zh; } catch { /* 合成器拒绝外部 voice 对象时沿用 utter.lang */ } }
    utter.onend = () => finish(my);
    utter.onerror = () => finish(my);
    engine = 'local'; speaking = true; sync();
    try { synth.speak(utter); } catch { finish(my); }
  }

  function speak(text, src = 'agent') {
    const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 600);
    if (!on || !clean) return;
    stop();
    const my = ++seq;
    source = src;
    speaking = true; engine = 'qwen'; sync();
    const requestController = new AbortController();
    const { signal } = requestController;
    controller = requestController;
    const timer = setTimeout(() => {
      if (my === seq) requestController.abort();
    }, 20000);
    (async () => {
      try {
        const res = await fetch(ENDPOINT, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
          body: JSON.stringify({ mode: 'tts', text: clean, voice }), signal,
        });
        const j = await res.json();
        if (my !== seq) return;
        if (!res.ok || j?.ok !== true || typeof j.url !== 'string') throw new Error('tts_unavailable');
        audio = new Audio(j.url);
        audio.onended = () => finish(my);
        audio.onerror = () => { if (my === seq) { audio = null; speakLocal(clean, my); } };
        await audio.play();
      } catch {
        if (my !== seq) return;
        audio = null;
        speakLocal(clean, my);
      } finally { clearTimeout(timer); }
    })();
  }

  function setOn(v) {
    on = v;
    localStorage.setItem(ON_KEY, v ? '1' : '0');
    if (!v) { stop(); toast('语音已静音'); } else { sync(); toast('语音已开启：千问音色库朗读'); }
  }

  app.speak = speak;
  // 带来源过滤：cancelAI 只停解说朗读，不打断向导自己的导航答复
  app.stopVoice = filter => { if (filter && source !== filter) return; stop(); };
  app.voiceState = () => ({ on, voice, speaking, engine, source });
  sync();
}