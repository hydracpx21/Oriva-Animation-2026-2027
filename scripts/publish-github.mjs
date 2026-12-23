#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

function readToken() {
  if (process.env.GITHUB_WRITE_TOKEN) return process.env.GITHUB_WRITE_TOKEN;
  const credsPath = path.join(os.homedir(), '.git-credentials');
  if (!fs.existsSync(credsPath)) return null;
  const line = fs.readFileSync(credsPath, 'utf8').split('\n')
    .find((l) => /^https:\/\/[^:]+:[^@]+@github\.com\/?$/.test(l.trim()));
  if (!line) return null;
  const match = line.trim().match(/^https:\/\/[^:]+:([^@]+)@github\.com\/?$/);
  return match ? decodeURIComponent(match[1]) : null;
}

const remote = git('remote', 'get-url', 'origin');
const repoMatch = remote.match(/github\.com[:/]([^/]+)\/(.+?)(?:\.git)?$/);
if (!repoMatch) throw new Error(`Remote não é do GitHub: ${remote}`);
const owner = repoMatch[1];
const repo = repoMatch[2].replace(/\.git$/, '');
const token = readToken();
if (!token) throw new Error('Defina GITHUB_WRITE_TOKEN ou configure ~/.git-credentials.');

const headers = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'User-Agent': 'over-studio-publisher',
  'X-GitHub-Api-Version': '2022-11-28',
};

async function api(endpoint, options = {}) {
  const res = await fetch(`https://api.github.com${endpoint}`, { ...options, headers });
  const text = await res.text();
  let body;
  try { body = text ? JSON.parse(text) : {}; } catch { body = { message: text }; }
  if (!res.ok) throw new Error(`${options.method ?? 'GET'} ${endpoint} → ${res.status}: ${body.message ?? text}`);
  return body;
}

if (git('status', '--porcelain')) {
  throw new Error('Há alterações não commitadas. Faça o commit antes de publicar.');
}

const localHead = git('rev-parse', 'HEAD');
const ref = await api(`/repos/${owner}/${repo}/git/ref/heads/main`);
const remoteHead = ref.object.sha;
if (remoteHead === localHead) {
  console.log(`Já publicado: ${remoteHead.slice(0, 7)}`);
  process.exit(0);
}

try {
  git('merge-base', '--is-ancestor', remoteHead, localHead);
} catch {
  throw new Error('O remoto tem commits que não estão no local. Faça pull/rebase antes de publicar.');
}

const baseCommit = await api(`/repos/${owner}/${repo}/git/commits/${remoteHead}`);
const changed = git('diff', '--name-only', remoteHead, localHead).split('\n').filter(Boolean);
const deleted = new Set(git('diff', '--name-only', '--diff-filter=D', remoteHead, localHead).split('\n').filter(Boolean));
if (!changed.length) {
  console.log('Nenhum arquivo alterado.');
  process.exit(0);
}

const tree = [];
for (const rel of changed) {
  if (deleted.has(rel)) {
    tree.push({ path: rel, mode: '100644', type: 'blob', sha: null });
    continue;
  }
  const content = fs.readFileSync(path.join(root, rel));
  const blob = await api(`/repos/${owner}/${repo}/git/blobs`, {
    method: 'POST',
    body: JSON.stringify({ content: content.toString('base64'), encoding: 'base64' }),
  });
  tree.push({ path: rel, mode: '100644', type: 'blob', sha: blob.sha });
}

const newTree = await api(`/repos/${owner}/${repo}/git/trees`, {
  method: 'POST',
  body: JSON.stringify({ base_tree: baseCommit.tree.sha, tree }),
});
const message = git('log', '-1', '--pretty=%B');
const authorName = git('log', '-1', '--pretty=%an');
const authorEmail = git('log', '-1', '--pretty=%ae');
const commit = await api(`/repos/${owner}/${repo}/git/commits`, {
  method: 'POST',
  body: JSON.stringify({
    message,
    tree: newTree.sha,
    parents: [remoteHead],
    author: { name: authorName, email: authorEmail },
    committer: { name: authorName, email: authorEmail },
  }),
});
await api(`/repos/${owner}/${repo}/git/refs/heads/main`, {
  method: 'PATCH',
  body: JSON.stringify({ sha: commit.sha, force: false }),
});

git('fetch', 'origin', 'main');
git('reset', '--hard', 'origin/main');
console.log(`Publicado: ${commit.sha.slice(0, 7)}`);
console.log(`https://github.com/${owner}/${repo}/commit/${commit.sha}`);
