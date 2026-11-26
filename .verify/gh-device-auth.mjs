// GitHub device-flow auth via Node TLS (gh's Go TLS is fingerprint-blocked on this network).
// Token goes only into git credential manager; never printed or written to disk.
import { spawn } from 'node:child_process';

const CLIENT_ID = '178c6fc778ccc68e1d6a'; // gh CLI public OAuth client id
const SCOPE = 'repo read:org';
const json = { 'Content-Type': 'application/json', Accept: 'application/json' };

async function post(url, body) {
  const r = await fetch(url, {
    method: 'POST',
    headers: json,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  return r.json();
}

const code = await post('https://github.com/login/device/code', { client_id: CLIENT_ID, scope: SCOPE });
if (!code.device_code) { console.log('DEVICE_CODE_FAIL', JSON.stringify(code)); process.exit(1); }
console.log('USER_CODE=' + code.user_code);
console.log('VERIFY_URI=' + code.verification_uri);
console.log('EXPIRES_IN=' + code.expires_in);
console.log('waiting for browser authorization...');

const interval = Math.max(5, code.interval || 5) * 1000;
const deadline = Date.now() + (code.expires_in || 900) * 1000;
let token = null;
while (Date.now() < deadline) {
  await new Promise(r => setTimeout(r, interval));
  const t = await post('https://github.com/login/oauth/access_token', {
    client_id: CLIENT_ID,
    device_code: code.device_code,
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
  });
  if (t.access_token) { token = t.access_token; break; }
  if (t.error === 'authorization_pending' || t.error === 'slow_down') continue;
  console.log('TOKEN_FAIL', t.error || JSON.stringify(t));
  process.exit(1);
}
if (!token) { console.log('TOKEN_FAIL expired'); process.exit(1); }

const me = await fetch('https://api.github.com/user', {
  headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token },
  signal: AbortSignal.timeout(30000),
}).then(r => r.json());
if (!me.login) { console.log('USER_FAIL', JSON.stringify(me)); process.exit(1); }
console.log('LOGIN=' + me.login);

await new Promise((resolve, reject) => {
  const p = spawn('git', ['credential', 'approve'], { stdio: ['pipe', 'inherit', 'inherit'] });
  p.on('exit', c => (c === 0 ? resolve() : reject(new Error('credential approve exit ' + c))));
  p.stdin.end(`protocol=https\nhost=github.com\nusername=${me.login}\npassword=${token}\n\n`);
});
console.log('CREDENTIAL_STORED');
console.log('DONE');