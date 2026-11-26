import { cpSync, mkdirSync } from 'node:fs';
import { resolve, sep } from 'node:path';

// 每次更新后运行：node scripts/backup.mjs
// 将当前项目（除 node_modules、.verify/shots 截图与 .verify/downloads 原始数据集）快照到 E:/quoder/backups/earth-timemachine-<时间戳>
// 备份放在工作区(E:/quoder/work)之外，避免 Sites 插件把备份里的 .qoder.site 描述符当成第二个站点扫描
const root = resolve(import.meta.dirname, '..');
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const dest = resolve(root, '..', '..', 'backups', `earth-timemachine-${stamp}`);

const skipDir = src => {
  const parts = src.split(sep);
  const i = parts.indexOf('.verify');
  if (parts.includes('node_modules')) return true;
  if (i >= 0 && (parts[i + 1] === 'shots' || parts[i + 1] === 'downloads')) return true;
  return false;
};

mkdirSync(dest, { recursive: true });
cpSync(root, dest, { recursive: true, filter: src => src === root || !skipDir(src) });
console.log('backup ->', dest);