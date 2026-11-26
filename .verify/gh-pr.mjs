// GitHub PR ops via Node TLS (gh CLI blocked on this network).
// Usage: node gh-pr.mjs list | view <n> | diff <n> | merge <n> [commit-title]
// Token read at runtime from git credential manager; never printed or written to disk.
import { spawn } from 'node:child_process';

const OWNER = 'zhanfan-818';
const REPO = 'earth-timemachine';

function token() {
  return new Promise((resolve, reject) => {
    const p = spawn('git', ['credential', 'fill'], { stdio: ['pipe', 'pipe', 'inherit'] });
    let out = '';
    p.stdout.on('data', d => (out += d));
    p.on('exit', c => {
      if (c !== 0) return reject(new Error('credential fill exit ' + c));
      const m = out.match(/^password=(.+)$/m);
      m ? resolve(m[1]) : reject(new Error('no password in credential fill'));
    });
    p.stdin.end('protocol=https\nhost=github.com\n\n');
  });
}

async function api(method, path, body, tok, accept) {
  const r = await fetch('https://api.github.com' + path, {
    method,
    headers: {
      Accept: accept || 'application/vnd.github+json',
      Authorization: 'Bearer ' + tok,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60000),
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch {}
  return { status: r.status, data, text };
}

const [mode, arg, arg2] = process.argv.slice(2);
const tok = await token();
const base = `/repos/${OWNER}/${REPO}`;

if (mode === 'list') {
  const r = await api('GET', `${base}/pulls?state=all&per_page=30`, null, tok);
  if (r.status !== 200) { console.log('LIST_FAIL', r.status, JSON.stringify(r.data)); process.exit(1); }
  for (const p of r.data) {
    console.log(JSON.stringify({
      number: p.number, state: p.state, merged: p.merged, draft: p.draft,
      title: p.title, user: p.user.login,
      head: p.head.label + ' @ ' + p.head.sha.slice(0, 7),
      base: p.base.ref, created: p.created_at, updated: p.updated_at,
      mergeable_state: p.mergeable_state, body: (p.body || '').slice(0, 600),
    }));
  }
  if (!r.data.length) console.log('NO_PRS');
} else if (mode === 'view') {
  const r = await api('GET', `${base}/pulls/${arg}`, null, tok);
  if (r.status !== 200) { console.log('VIEW_FAIL', r.status, JSON.stringify(r.data)); process.exit(1); }
  const p = r.data;
  console.log(JSON.stringify({
    number: p.number, state: p.state, merged: p.merged, title: p.title,
    user: p.user.login, body: p.body,
    head: p.head.label + ' @ ' + p.head.sha, base: p.base.ref,
    commits: p.commits, additions: p.additions, deletions: p.deletions,
    changed_files: p.changed_files, mergeable: p.mergeable, mergeable_state: p.mergeable_state,
  }, null, 2));
  const f = await api('GET', `${base}/pulls/${arg}/files?per_page=100`, null, tok);
  console.log('FILES:');
  for (const x of f.data || []) console.log(` ${x.status} +${x.additions}/-${x.deletions} ${x.filename}`);
  const c = await api('GET', `${base}/pulls/${arg}/commits?per_page=100`, null, tok);
  console.log('COMMITS:');
  for (const x of c.data || []) console.log(' ' + x.sha.slice(0, 7) + ' ' + x.commit.author.name + ' ' + x.commit.message.split('\n')[0]);
} else if (mode === 'diff') {
  const r = await api('GET', `${base}/pulls/${arg}`, null, tok, 'application/vnd.github.diff');
  if (r.status !== 200) { console.log('DIFF_FAIL', r.status, r.text.slice(0, 300)); process.exit(1); }
  console.log(r.text);
} else if (mode === 'merge') {
  const body = { merge_method: 'merge' };
  if (arg2) body.commit_title = arg2;
  const r = await api('PUT', `${base}/pulls/${arg}/merge`, body, tok);
  if (r.status === 200) console.log('MERGED', r.data.sha, r.data.message);
  else { console.log('MERGE_FAIL', r.status, JSON.stringify(r.data)); process.exit(1); }
} else {
  console.log('unknown mode'); process.exit(1);
}