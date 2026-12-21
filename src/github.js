'use strict';
/**
 * Public GitHub importing: metadata + recursive tree (with per-directory
 * fallback when truncated), controlled-concurrency raw downloads with
 * timeout/retry/cancellation. GitHub hosts only (SSRF guard); redirects to
 * unexpected hosts are rejected. Public repos only; no user tokens asked.
 */
const config = require('./config');
const { exclusionOf } = require('./analyzer/utils/text');

function parseGithubUrl(input) {
  let url;
  try { url = new URL(String(input).trim()); } catch { throw new Error('That is not a valid URL. Example: https://github.com/username/project-name'); }
  if (url.protocol !== 'https:' || url.hostname !== 'github.com') {
    throw new Error('Only https://github.com/owner/repo URLs are supported.');
  }
  const parts = url.pathname.replace(/\.git$/, '').split('/').filter(Boolean);
  if (parts.length < 2 || !/^[\w.-]+$/.test(parts[0]) || !/^[\w.-]+$/.test(parts[1])) {
    throw new Error('URL must look like https://github.com/owner/repo');
  }
  return { owner: parts[0], repo: parts[1] };
}
const ALLOWED_HOSTS = new Set(['api.github.com', 'raw.githubusercontent.com']);
async function fetchGuarded(url, opts, fetchImpl) {
  const u = new URL(url);
  if (!ALLOWED_HOSTS.has(u.hostname)) throw new Error(`Blocked unexpected host: ${u.hostname}`);
  const res = await fetchImpl(url, { ...opts, redirect: 'manual' });
  if (res.status >= 300 && res.status < 400) {
    const loc = res.headers?.get?.('location');
    if (!loc || !ALLOWED_HOSTS.has(new URL(loc, url).hostname)) {
      throw new Error('GitHub redirected to an unexpected host; import aborted for safety.');
    }
    return fetchGuarded(new URL(loc, url).href, opts, fetchImpl);
  }
  return res;
}
async function fetchWithRetry(url, opts, fetchImpl, signal) {
  let lastErr;
  for (let attempt = 0; attempt <= config.githubRetries; attempt++) {
    try {
      const timeout = AbortSignal.timeout(config.githubTimeoutMs);
      const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
      const res = await fetchGuarded(url, { ...opts, signal: combined }, fetchImpl);
      if ((res.status === 429 || res.status >= 500) && attempt < config.githubRetries) {
        await new Promise((r) => setTimeout(r, 300 * 2 ** attempt)); continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (signal?.aborted) throw new Error('Import cancelled.');
      if (attempt < config.githubRetries) await new Promise((r) => setTimeout(r, 300 * 2 ** attempt));
    }
  }
  throw lastErr || new Error('GitHub request failed.');
}

async function fetchPublicRepo(input, fetchImpl = fetch, signal = null, onProgress = null) {
  const { owner, repo } = parseGithubUrl(input);
  const headers = { 'User-Agent': 'RepoLens', Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const stage = (s) => { try { onProgress?.(s); } catch { /* progress is best-effort */ } };
  stage('discovery');
  const metaRes = await fetchWithRetry(`https://api.github.com/repos/${owner}/${repo}`, { headers }, fetchImpl, signal);
  if (metaRes.status === 404) throw new Error('Repository not found. It may be private (private repos are not supported yet), deleted, or the URL is wrong.');
  if (metaRes.status === 403 || metaRes.status === 429) throw new Error('GitHub API rate limit reached. Wait a while and retry, or upload a ZIP instead.');
  if (!metaRes.ok) throw new Error(`GitHub returned HTTP ${metaRes.status} for this repository.`);
  const meta = await metaRes.json();
  const branch = meta.default_branch || 'main';
  let commit = null;
  try {
    const commitRes = await fetchWithRetry(`https://api.github.com/repos/${owner}/${repo}/commits/${encodeURIComponent(branch)}`, { headers }, fetchImpl, signal);
    if (commitRes.ok) commit = (await commitRes.json()).sha || null;
  } catch { /* commit hash is metadata, not fatal */ }

  stage('retrieval');
  const treeRes = await fetchWithRetry(
    `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`, { headers }, fetchImpl, signal);
  if (!treeRes.ok) throw new Error(`Could not list repository files (HTTP ${treeRes.status}).`);
  const tree = await treeRes.json();
  let blobs = (tree.tree || []).filter((t) => t.type === 'blob');
  let truncatedTree = Boolean(tree.truncated);
  if (truncatedTree) {
    // Fallback: walk top-level directories non-recursively, then each subtree.
    const dirs = (tree.tree || []).filter((t) => t.type === 'tree' && !t.path.includes('/'));
    const seen = new Set(blobs.map((b) => b.path));
    for (const d of dirs) {
      try {
        const sub = await fetchWithRetry(`https://api.github.com/repos/${owner}/${repo}/git/trees/${d.sha}?recursive=1`, { headers }, fetchImpl, signal);
        if (!sub.ok) continue;
        const subTree = await sub.json();
        for (const t of subTree.tree || []) {
          if (t.type !== 'blob') continue;
          const full = `${d.path}/${t.path}`;
          if (!seen.has(full)) { seen.add(full); blobs.push({ ...t, path: full }); }
        }
        if (subTree.truncated) truncatedTree = true; else truncatedTree = truncatedTree && dirs.length > 0 ? truncatedTree : false;
      } catch { /* keep partial, reported via truncatedTree */ }
    }
  }

  // Download only eligible files; excluded/oversized are still reported so
  // ingestion counts reconcile with the discovered tree.
  const files = []; const queue = [];
  for (const blob of blobs) {
    if (exclusionOf(blob.path) || (blob.size || 0) > config.maxFileBytes) {
      files.push({ path: blob.path, content: '', oversized: (blob.size || 0) > config.maxFileBytes && !exclusionOf(blob.path) });
    } else queue.push(blob);
  }
  let cursor = 0;
  async function worker() {
    while (cursor < queue.length) {
      if (signal?.aborted) throw new Error('Import cancelled.');
      const blob = queue[cursor++];
      const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/${blob.path.split('/').map(encodeURIComponent).join('/')}`;
      try {
        const raw = await fetchWithRetry(rawUrl, { headers }, fetchImpl, signal);
        if (!raw.ok) { files.push({ path: blob.path, content: '', fetchFailed: `download failed (HTTP ${raw.status})` }); continue; }
        files.push({ path: blob.path, content: await raw.text() });
      } catch (err) {
        if (signal?.aborted) throw err;
        files.push({ path: blob.path, content: '', fetchFailed: `download failed (${err.message})` });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(config.githubConcurrency, Math.max(queue.length, 1)) }, worker));
  files.sort((a, b) => a.path.localeCompare(b.path));
  return {
    files,
    meta: { name: repo, owner, branch, commit, description: meta.description || null,
      visibility: meta.private ? 'private' : 'public', repoUrl: `https://github.com/${owner}/${repo}`,
      source: 'github', truncatedTree },
    truncatedTree, discovered: blobs.length,
  };
}
module.exports = { parseGithubUrl, fetchPublicRepo, fetchGuarded };
