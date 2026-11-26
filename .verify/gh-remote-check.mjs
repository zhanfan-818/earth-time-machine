import { spawn } from 'node:child_process';
const OWNER = 'zhanfan-818', REPO = 'earth-timemachine';
const tok = await new Promise((res, rej) => {
  const p = spawn('git', ['credential', 'fill'], {
    stdio: ['pipe', 'pipe', 'inherit'],
    env: { ...process.env, GCM_INTERACTIVE: 'never' },
  });
  let o = ''; p.stdout.on('data', d => (o += d));
  p.on('exit', c => c === 0 ? res((o.match(/^password=(.+)$/m) || [])[1]) : rej(new Error('fill ' + c)));
  p.stdin.end(`protocol=https\nhost=github.com\nusername=${OWNER}\n\n`);
});
const h = { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + tok, 'User-Agent': 'node' };
const r = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/git/ref/heads/main`, { headers: h });
const j = await r.json();
console.log('http', r.status);
if (r.ok) console.log('remote main =', j.object?.sha, 'forced=', j.forced);
else console.log('body', JSON.stringify(j).slice(0, 200));
const c = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/commits?per_page=3`, { headers: h });
if (c.ok) for (const x of await c.json()) console.log('  ', x.sha.slice(0, 7), (x.commit?.message || '').split('\n')[0].slice(0, 60));
const repo = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}`, { headers: h });
if (repo.ok) { const rj = await repo.json(); console.log('repo private=', rj.private, 'default_branch=', rj.default_branch, 'size_kb=', rj.size); }
