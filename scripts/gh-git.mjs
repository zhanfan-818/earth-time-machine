#!/usr/bin/env node
// 非交互式 git <-> GitHub 通道封装：绕开本机两处卡点
//   1) git 默认 openssl TLS 到 github.com 被 RST  -> Windows 上改用 schannel 后端
//   2) GCM 里存了多个账号会弹「选择账号」框卡住   -> 凭据请求里钉住 username，全程非交互
// token 只在子进程运行时流转，不打印、不落盘、不改任何 git config。
//
// 用法（任意 agent 软件 / bash / cmd 均可）：
//   node scripts/gh-git.mjs push [refspec...] [--repo <url|owner/name>] [--cwd <dir>] [--user <gh-user>]
//   node scripts/gh-git.mjs fetch refs/heads/main:refs/remotes/origin/main
//   node scripts/gh-git.mjs ls-remote refs/heads/main
//   node scripts/gh-git.mjs status        # 本地/远端 main SHA、是否 fast-forward、待推提交数
//   node scripts/gh-git.mjs doctor        # 自检 TLS + 凭据是否可用（只报长度，不报内容）
//   node scripts/gh-git.mjs raw -c foo=bar status   # 直接把参数交给 git（仍注入 TLS/凭据修复）

import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { writeFile, rm } from 'node:fs/promises';

const HOST = 'github.com';
const TIMEOUT = 600_000;

function parseArgs(argv) {
  const opts = { repo: null, cwd: process.cwd(), user: process.env.GH_USERNAME || null, sub: null, rest: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') opts.repo = argv[++i];
    else if (a === '--cwd') opts.cwd = resolve(argv[++i]);
    else if (a === '--user') opts.user = argv[++i];
    else if (a === '--help' || a === '-h') { console.log(usage()); process.exit(0); }
    else if (!opts.sub && !a.startsWith('--')) opts.sub = a;
    else opts.rest.push(a);
  }
  return opts;
}

function usage() {
  return [
    'gh-git — 非交互 git/GitHub 通道（TLS + 凭据自动修复）',
    '',
    '  push [refspec]   推送到解析出的仓库 URL（fast-forward 安全，不加 --force）',
    '  fetch [refspec]  拉取（如 refs/heads/main:refs/remotes/origin/main）',
    '  ls-remote [ref]  列远端引用',
    '  status           本地 HEAD / 远端 main / 祖先关系 / 待推提交数',
    '  doctor           TLS 与凭据自检',
    '  raw [git args]   注入修复参数后原样执行 git',
    '',
    '  通用选项 --repo <url|owner/name> --cwd <dir> --user <gh-user>',
  ].join('\n');
}

function normalizeRepo(input) {
  if (!input) return null;
  const ssh = input.match(/^(?:git@|ssh:\/\/git@)([^:]+):(.+?)(?:\.git)?$/);
  if (ssh) return { host: ssh[1], path: ssh[2] };
  const http = input.match(/^(?:https?):\/\/(?:[^@/]+@)?([^/]+)\/(.+?)(?:\.git)?$/);
  if (http) return { host: http[1], path: http[2] };
  const short = input.match(/^([\w.-]+)\/([\w.-]+)$/);
  if (short) return { host: HOST, path: `${short[1]}/${short[2]}` };
  return null;
}

async function run(gitArgs, { cwd = process.cwd(), env = {}, timeout = TIMEOUT } = {}) {
  const res = await new Promise((done) => {
    const p = spawn('git', gitArgs, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', killed = false;
    const t = setTimeout(() => { killed = true; p.kill(); }, timeout);
    p.stdout.on('data', d => (out += d));
    p.stderr.on('data', d => (err += d));
    p.on('exit', code => { clearTimeout(t); done({ code: killed ? 124 : code, out, err }); });
  });
  return res;
}

async function originRepo(cwd) {
  const r = await run(['remote', 'get-url', 'origin'], { cwd });
  if (r.code !== 0) return null;
  return normalizeRepo(r.out.trim());
}

// Windows: openssl 后端会被中间设备 RST，schannel 实测可用；其他平台保持 git 默认。
function tlsFixups() {
  return process.platform === 'win32' ? ['-c', 'http.sslBackend=schannel'] : [];
}

function authFixups() {
  return ['-c', 'credential.interactive=false'];
}

async function fillCredential(username) {
  const input = `protocol=https\nhost=${HOST}\n${username ? `username=${username}\n` : ''}\n`;
  const r = await new Promise((done) => {
    const p = spawn('git', ['credential', 'fill'], {
      env: { ...process.env, GCM_INTERACTIVE: 'never' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '', err = '';
    const t = setTimeout(() => { p.kill(); done({ code: 124, out, err }); }, 20_000);
    p.stdout.on('data', d => (out += d));
    p.stderr.on('data', d => (err += d));
    p.on('exit', c => { clearTimeout(t); done({ code: c, out, err }); });
    p.stdin.end(input);
  });
  if (r.code !== 0) return null;
  const get = (k) => (r.out.match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1];
  const user = get('username') || username;
  const pass = get('password');
  return user && pass ? { username: user, password: pass } : null;
}

// 兜底通道：凭据只走子进程环境变量，askpass 助手按提示词回显变量值；token 不进命令行、不进磁盘。
async function withAskpass(cred, fn) {
  const dir = tmpdir();
  const helper = join(dir, `gh-git-askpass-${process.pid}.cmd`);
  const reader = join(dir, `gh-git-askpass-${process.pid}.mjs`);
  await writeFile(reader, "const p=process.argv[2]||'';process.stdout.write((/username/i.test(p)?process.env.GH_GIT_USER:process.env.GH_GIT_PASS)||'');\n", 'ascii');
  await writeFile(helper, `@echo off\r\nnode "${reader}" %*\r\n`, 'ascii');
  try {
    return await fn({
      GIT_ASKPASS: helper,
      SSH_ASKPASS: helper,
      DISPLAY: process.env.DISPLAY || 'localhost:0',
      GH_GIT_USER: cred.username,
      GH_GIT_PASS: cred.password,
    });
  } finally {
    await rm(helper, { force: true });
    await rm(reader, { force: true });
  }
}

function authedUrl(repo, user) {
  const u = user || repo.path.split('/')[0];
  return `https://${u}@${repo.host}/${repo.path}.git`;
}

const baseEnv = () => ({ GCM_INTERACTIVE: 'never', GIT_TERMINAL_PROMPT: '0' });

// 显式 URL 推送不会自动更新 remote-tracking ref，这里手动对齐，避免后续 status 误报分叉。
async function syncTrackingRefs(repo, cwd, refspecs) {
  const remotes = await run(['remote', '-v'], { cwd });
  const names = new Map();
  for (const line of remotes.out.split('\n')) {
    const m = line.match(/^(\S+)\t(\S+)\s/);
    if (!m) continue;
    const r = normalizeRepo(m[2]);
    if (r && r.host === repo.host && r.path === repo.path) names.set(m[1], true);
  }
  for (const spec of refspecs.filter(s => !s.startsWith('-'))) {
    const [srcRaw, dstRaw] = spec.includes(':') ? spec.split(':') : [spec, spec];
    const src = srcRaw || dstRaw;
    const dst = dstRaw || srcRaw;
    if (!dst.startsWith('refs/heads/')) continue;
    const sha = (await run(['rev-parse', `${src}^{commit}`], { cwd })).out.trim();
    if (!/^[0-9a-f]{40}$/.test(sha)) continue;
    for (const name of names.keys()) {
      await run(['update-ref', `refs/remotes/${name}/${dst.slice('refs/heads/'.length)}`, sha], { cwd });
    }
  }
}

const TLS_ERR = /SSL|TLS|schannel|Recv failure|Connection was reset|handshake|shutdown/i;
const AUTH_ERR = /prompt|interactivity|could not read|Authentication failed|401|403/i;

// 依次尝试 schannel 与 git 默认 TLS 后端（本机两种都出现过单边不通），返回生效的后端参数。
async function transport(mode, repo, opts, user, extraCfg = []) {
  const backends = process.platform === 'win32' ? [['-c', 'http.sslBackend=schannel'], []] : [[]];
  let res = null;
  for (const tls of backends) {
    const r = await run([...tls, ...extraCfg, ...authFixups(), mode, authedUrl(repo, user), ...opts.rest],
      { cwd: opts.cwd, env: baseEnv() });
    res = { r, tls };
    if (r.code === 0) break;
    if (!TLS_ERR.test(`${r.err}\n${r.out}`)) break;
    if (tls !== backends[backends.length - 1]) console.error(`（${tls.length ? 'schannel' : 'git 默认'} TLS 后端不通，换后端重试）`);
  }
  return res;
}

async function cmdTransmit(opts, mode) {
  const repo = normalizeRepo(opts.repo) || await originRepo(opts.cwd);
  if (!repo) { console.error('无法解析仓库地址：请在 git 仓库内运行（或用 --cwd 指向仓库根），也可用 --repo <url|owner/name>'); process.exitCode = 2; return; }
  const owner = repo.path.split('/')[0];
  let { r, tls } = await transport(mode, repo, opts, opts.user);
  // 调用方显式给的 --user 与凭据库账号不一致时，回退到仓库归属账号再试（仍全程非交互）。
  if (r.code !== 0 && opts.user && opts.user !== owner && AUTH_ERR.test(r.err)) {
    console.error(`（--user ${opts.user} 认证失败，改用仓库归属账号 ${owner} 重试）`);
    ({ r, tls } = await transport(mode, repo, opts, owner));
  }
  // 仍失败（例如凭据管理器不可用/无 manager）：从凭据存储取一次凭据，用 askpass 环境变量注入重试。
  if (r.code !== 0 && AUTH_ERR.test(r.err)) {
    for (const u of [...new Set([owner, opts.user])]) {
      const cred = await fillCredential(u);
      if (!cred) continue;
      r = (await withAskpass(cred, env => run(
        [...tls, '-c', 'credential.helper=', mode, authedUrl(repo, cred.username), ...opts.rest],
        { cwd: opts.cwd, env: { ...baseEnv(), ...env } },
      )));
      if (r.code === 0) break;
    }
  }
  process.stdout.write(r.out);
  process.stderr.write(r.err);
  if (mode === 'push' && r.code === 0 && !opts.rest.includes('--dry-run')) {
    let specs = opts.rest.filter(s => !s.startsWith('-'));
    if (!specs.length) {
      const b = await run(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: opts.cwd });
      const branch = b.out.trim();
      if (branch && branch !== 'HEAD') specs = [`HEAD:refs/heads/${branch}`];
    }
    await syncTrackingRefs(repo, opts.cwd, specs);
  }
  process.exitCode = r.code === 124 ? 124 : r.code;
  if (r.code === 124) console.error('超时被终止：远端可能仍在处理，先用 status/ls-remote 核实再重试。');
}

async function cmdStatus(opts) {
  const repo = normalizeRepo(opts.repo) || await originRepo(opts.cwd);
  if (!repo) { console.error('无法解析仓库地址'); process.exitCode = 2; return; }
  const local = await run(['rev-parse', 'HEAD'], { cwd: opts.cwd });
  const branch = await run(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: opts.cwd });
  const { r: remote } = await transport('ls-remote', repo, { cwd: opts.cwd, rest: ['refs/heads/main'] }, opts.user);
  const remoteSha = (remote.out.match(/^([0-9a-f]{40})/) || [])[1];
  console.log('branch       =', branch.out.trim());
  console.log('local HEAD   =', local.out.trim().slice(0, 7));
  console.log('remote main  =', remoteSha ? remoteSha.slice(0, 7) : `读取失败 rc=${remote.code} ${remote.err.trim().slice(0, 120)}`);
  if (remoteSha) {
    const anc = await run(['merge-base', '--is-ancestor', remoteSha, 'HEAD'], { cwd: opts.cwd });
    console.log('push 安全性  =', anc.code === 0 ? 'fast-forward（可直接 push，无需 force）' : '分叉（先 fetch+merge/rebase，禁止 force push）');
    const ahead = await run(['rev-list', '--count', `${remoteSha}..HEAD`], { cwd: opts.cwd });
    const behind = await run(['cat-file', '-t', remoteSha], { cwd: opts.cwd });
    console.log('待推提交数   =', (ahead.out.trim() || '?') + (behind.code === 0 ? '' : '（远端对象未取回，计数以本地历史为准）'));
  }
  const dirty = await run(['status', '--porcelain'], { cwd: opts.cwd });
  console.log('工作树       =', dirty.out.trim() ? `${dirty.out.trim().split('\n').length} 项未提交` : 'clean');
}

async function cmdDoctor(opts) {
  const v = await run(['--version'], { cwd: opts.cwd });
  const helper = await run(['config', '--get-all', 'credential.helper'], { cwd: opts.cwd });
  const repo = normalizeRepo(opts.repo) || await originRepo(opts.cwd);
  const user = opts.user || repo?.path.split('/')[0];
  console.log('git            =', v.out.trim());
  console.log('platform       =', process.platform, process.platform === 'win32' ? '(schannel → git 默认 双后端自动回退)' : '(使用 git 默认 TLS 后端)');
  console.log('cred.helper    =', (helper.out.trim() || '(未配置)').replace(/\s+/g, ' '));
  console.log('repo           =', repo ? `${repo.host}/${repo.path}` : '(未解析到，请在仓库内运行或用 --repo)');
  console.log('username       =', user || '(未解析到)');

  if (repo) {
    const target = authedUrl(repo, user);
    const openssl = await run(['-c', 'http.sslBackend=openssl', 'ls-remote', target, 'HEAD'], { cwd: opts.cwd, env: baseEnv(), timeout: 40_000 });
    console.log('openssl TLS    =', openssl.code === 0 ? '通（该平台可用）' : `不通 rc=${openssl.code} ${(openssl.err.match(/(?:Recv|SSL|failure)[^\n]*/)?.[0] || openssl.err.split('\n')[0]).trim().slice(0, 90)}`);
    const fixed = await run([...tlsFixups(), 'ls-remote', target, 'HEAD'], { cwd: opts.cwd, env: baseEnv(), timeout: 40_000 });
    console.log('本脚本通道      =', fixed.code === 0 ? `通（远端 HEAD=${(fixed.out.match(/^[0-9a-f]{7,40}/) || ['?'])[0].slice(0, 7)}）` : `不通 rc=${fixed.code} ${fixed.err.trim().split('\n')[0].slice(0, 110)}`);
  }

  const cred = await fillCredential(user);
  console.log('credential     =', cred
    ? `可得（username=${cred.username}, token 长度 ${cred.password.length}，内容不显示）`
    : `不可得${user ? '' : '（缺少 username：给 --user 或在带 origin 的仓库内运行）'}`);
}

async function cmdRaw(opts) {
  const r = await run([...tlsFixups(), ...authFixups(), ...opts.rest], { cwd: opts.cwd, env: baseEnv() });
  process.stdout.write(r.out);
  process.stderr.write(r.err);
  process.exitCode = r.code;
}

const opts = parseArgs(process.argv.slice(2));
switch (opts.sub) {
  case 'push': case 'fetch': case 'pull': case 'ls-remote': await cmdTransmit(opts, opts.sub); break;
  case 'status': await cmdStatus(opts); break;
  case 'doctor': await cmdDoctor(opts); break;
  case 'raw': await cmdRaw(opts); break;
  default: console.log(usage()); process.exitCode = opts.sub ? 2 : 0;
}
