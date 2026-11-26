// GitHub repo ops via Node TLS (gh's Go TLS is fingerprint-blocked on this network).
// Usage: node gh-repo-ops.mjs create|verify|invite <username>
// Token is read at runtime from git credential manager; never printed or written to disk.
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

async function api(method, path, body, tok) {
  const r = await fetch('https://api.github.com' + path, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + tok,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch {}
  return { status: r.status, data };
}

const [mode, arg] = process.argv.slice(2);
const tok = await token();

if (mode === 'create') {
  const existing = await api('GET', `/repos/${OWNER}/${REPO}`, null, tok);
  if (existing.status === 200) {
    console.log('EXISTS', JSON.stringify({ private: existing.data.private, url: existing.data.html_url }));
    process.exit(2);
  }
  const r = await api('POST', '/user/repos', {
    name: REPO,
    private: true,
    description: '地球时光机 Earth Time Machine — StudyHack 学习科研赛道参赛作品（教学演示用途）',
    homepage: 'https://earth-time-machine-jr8j745q9pi.qoder.zone',
  }, tok);
  if (r.status !== 201) { console.log('CREATE_FAIL', r.status, JSON.stringify(r.data)); process.exit(1); }
  console.log('CREATED', r.data.html_url, 'private=' + r.data.private);
} else if (mode === 'verify') {
  const r = await api('GET', `/repos/${OWNER}/${REPO}`, null, tok);
  if (r.status !== 200) { console.log('VERIFY_FAIL', r.status, JSON.stringify(r.data)); process.exit(1); }
  console.log('REPO', JSON.stringify({ url: r.data.html_url, private: r.data.private, default_branch: r.data.default_branch, size_kb: r.data.size }));
  const c = await api('GET', `/repos/${OWNER}/${REPO}/commits?per_page=10`, null, tok);
  console.log('REMOTE_COMMITS', (c.data || []).map(x => x.sha.slice(0, 7) + ' ' + x.commit.message.split('\n')[0]).join(' | '));
  const t = await api('GET', `/repos/${OWNER}/${REPO}/git/trees/${r.data.default_branch}?recursive=1`, null, tok);
  const paths = (t.data?.tree || []).map(x => x.path);
  const bad = paths.filter(p => /submission\/|tianchi-post|\.zip$|qoder\.site|paleo-src|life-src|node_modules/.test(p));
  console.log('TRACKED_FILES', paths.length, 'PII_OR_SCRATCH_LEAK', bad.length ? bad.join(',') : 'none');
} else if (mode === 'invite') {
  if (!arg) { console.log('invite needs username'); process.exit(1); }
  const r = await api('PUT', `/repos/${OWNER}/${REPO}/collaborators/${encodeURIComponent(arg)}`, { permission: 'push' }, tok);
  if (r.status === 201) console.log('INVITED', arg, '(invitation sent, awaiting accept)');
  else if (r.status === 204) console.log('ALREADY_COLLABORATOR', arg);
  else { console.log('INVITE_FAIL', r.status, JSON.stringify(r.data)); process.exit(1); }
} else {
  console.log('unknown mode'); process.exit(1);
}