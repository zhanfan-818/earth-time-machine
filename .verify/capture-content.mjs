import fs from 'node:fs/promises';
import { ERAS, PERIODS, LIFE_EVENTS, DEEP_META } from '../src/deeptime-data.js';
import { TEXTURES, ART_TEXTURES, PALEO_ATTRIBUTION, PALEO_CITATION } from '../src/deeptime-textures.js';
const read = async n => JSON.parse(await fs.readFile(`src/data/${n}.json`, 'utf8'));
const content = { releases: await read('releases'), theaters: await read('theaters'), routes: await read('routes'), gazetteer: await read('gazetteer'), ERAS, PERIODS, LIFE_EVENTS, DEEP_META, TEXTURES, ART_TEXTURES, PALEO_ATTRIBUTION, PALEO_CITATION };
await fs.writeFile('.verify/content-baseline.json', JSON.stringify(content, null, 2), { flag: 'wx' });
let text = '\n### 剧场全目录\n\n| ID | 名称 | 知识点 | 任务 |\n|---|---|---|---|\n';
for (const t of content.theaters.theaters) text += `| ${t.id} | ${t.name} | ${t.knowledge.title} | ${t.task.prompt} |\n`;
text += '\n### 航线、站点与全部细读\n';
for (const r of content.routes.routes) {
  text += `\n#### ${r.name}（${r.id} / ${r.grade} / ${r.period}）\n\n`;
  for (const [i,s] of r.stops.entries()) { text += `${i+1}. ${s.name} · ${s.year} · ${s.compare ? '对比':'叙事单图'}\n`; for (const c of s.chapters || []) text += `   - ${c.name} · ${c.year} · ${c.compare ? '对比':'叙事单图'}\n`; }
}
text += '\n### 89地名及全部别名\n\n| 地名 | 别名 |\n|---|---|\n';
for(const p of content.gazetteer.places) text += `| ${p.name} | ${p.alias.join('、')} |\n`;
text += '\n### 15时期、39生命项与31关键事件\n\n| 时期 | 生命条目 | 关键事件 |\n|---|---|---|\n';
for(const p of PERIODS) text += `| ${p.name} | ${p.life.map(l=>l.name).join('；')} | ${p.events.map(e=>e.title).join('；')} |\n`;
text += '\n### 20生命事件\n\n| 事件 | 所属时期 | 年代（Ma） | 类型 |\n|---|---|---|---|\n';
for(const e of LIFE_EVENTS) text += `| ${e.name} | ${e.period} | ${e.ma} | ${e.kind} |\n`;
await fs.appendFile('BASELINE.md', text);
console.log('原始完整内容快照与全文目录已生成；该脚本为一次性基线捕获，不可覆盖重跑。');
