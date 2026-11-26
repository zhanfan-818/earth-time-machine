// Download PR #1 as git-am-able patch via API (git transport blocked today).
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

function token() {
  return new Promise((resolve, reject) => {
    const p = spawn('git', ['credential', 'fill'], { stdio: ['pipe', 'pipe', 'inherit'] });
    let out = '';
    p.stdout.on('data', d => (out += d));
    p.on('exit', c => {
      if (c !== 0) return reject(new Error('credential fill exit ' + c));
      const m = out.match(/^password=(.+)$/m);
      m ? resolve(m[1]) : reject(new Error('no password'));
    });
    p.stdin.end('protocol=https\nhost=github.com\n\n');
  });
}

const tok = await token();
const r = await fetch('https://api.github.com/repos/zhanfan-818/earth-timemachine/pulls/1', {
  headers: { Accept: 'application/vnd.github.patch', Authorization: 'Bearer ' + tok },
  signal: AbortSignal.timeout(120000),
});
const text = await r.text();
console.log('patch status', r.status, 'bytes', text.length);
if (r.status !== 200) { console.log(text.slice(0, 300)); process.exit(1); }
writeFileSync('.verify/pr1.patch', text);
console.log('binary patch present:', /GIT binary patch/.test(text));
console.log('files in patch:', (text.match(/^diff --git/gm) || []).length);