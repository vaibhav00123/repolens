'use strict';
/**
 * Public GitHub repository fetching.
 * Uses the GitHub REST API (tree) + raw file download. Public repos only:
 * private repositories return a clear error and are never accessed with
 * user tokens. SSRF guard: only github.com URLs with owner/repo shape.
 */
const { MAX_FILES } = require('./analyzer');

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

async function fetchPublicRepo(input, fetchImpl = fetch) {
  const { owner, repo } = parseGithubUrl(input);
  const headers = { 'User-Agent': 'RepoLens', Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const metaRes = await fetchImpl(`https://api.github.com/repos/${owner}/${repo}`, { headers });
  if (metaRes.status === 404) throw new Error('Repository not found. It may be private (private repos are not supported yet), deleted, or the URL is wrong.');
  if (metaRes.status === 403) throw new Error('GitHub API rate limit reached. Wait a while and retry, or upload a ZIP instead.');
  if (!metaRes.ok) throw new Error(`GitHub returned HTTP ${metaRes.status} for this repository.`);
  const meta = await metaRes.json();
  const branch = meta.default_branch || 'main';
  const treeRes = await fetchImpl(`https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`, { headers });
  if (!treeRes.ok) throw new Error(`Could not list repository files (HTTP ${treeRes.status}).`);
  const tree = await treeRes.json();
  const blobs = (tree.tree || []).filter((t) => t.type === 'blob').slice(0, MAX_FILES + 200);
  const files = [];
  for (const blob of blobs) {
    if (blob.size > 200 * 1024) { files.push({ path: blob.path, content: '', oversized: true }); continue; }
    const raw = await fetchImpl(`https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${blob.path.split('/').map(encodeURIComponent).join('/')}`, { headers });
    if (!raw.ok) continue;
    files.push({ path: blob.path, content: await raw.text() });
  }
  return { files, meta: { name: repo, owner, branch, source: 'github' }, truncatedTree: Boolean(tree.truncated) };
}

module.exports = { parseGithubUrl, fetchPublicRepo };
