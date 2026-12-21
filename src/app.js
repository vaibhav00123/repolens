'use strict';
/**
 * RepoLens HTTP server. Persistent SQLite storage, lean APIs (file content
 * on demand — initial load never ships every file), security headers,
 * rate limiting, request limits, safe errors. Single-user local mode:
 * no auth/ownership yet, labelled honestly; do not expose publicly as
 * multi-tenant. Imported code is never executed.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');
const { analyzeProject, searchProject, impactOf, explainFile, askDeterministic,
  documentationReport, generatedMarkdown } = require('./analyzer');
const { parseZip } = require('./zip');
const { fetchPublicRepo } = require('./github');
const { askWithAi } = require('./ai');
const { openStore } = require('./store');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const DEMO_DIR = path.join(__dirname, '..', 'demo', 'sample-repo');

function readDemoFiles(dir = DEMO_DIR, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...readDemoFiles(path.join(dir, entry.name), rel));
    else out.push({ path: rel, content: fs.readFileSync(path.join(dir, entry.name), 'utf8') });
  }
  return out;
}
/** Overview payload: everything except file contents. */
function overviewOf(analysis) {
  const { files, _chunks, ...rest } = analysis;
  return { ...rest, files: files.map(({ content, calls, ...f }) => f) };
}
function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) });
  res.end(data);
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('Request body too large.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };

function createServer(opts = {}) {
  const store = opts.store || openStore(opts.dataDir);
  const hits = new Map(); // ip -> [timestamps]
  function rateLimited(req) {
    const ip = req.socket.remoteAddress || 'local';
    const now = Date.now();
    const arr = (hits.get(ip) || []).filter((t) => now - t < 60000);
    arr.push(now); hits.set(ip, arr);
    return arr.length > config.rateLimitPerMinute;
  }
  async function handle(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'");
    const url = new URL(req.url, 'http://localhost');
    const route = url.pathname;
    try {
      if (route.startsWith('/api/') && rateLimited(req)) {
        return sendJson(res, 429, { error: 'Too many requests. Wait a minute and retry.' });
      }
      if (route === '/health') return sendJson(res, 200, { ok: true, app: 'RepoLens', version: '2.0.0',
        aiConfigured: Boolean(process.env.GEMINI_API_KEY), singleUser: true, limits: config.publicLimits() });

      if (route === '/api/projects' && req.method === 'GET') return sendJson(res, 200, { projects: store.listProjects() });

      if (route === '/api/demo' && req.method === 'POST') {
        const analysis = analyzeProject(readDemoFiles(), { name: 'clinic-booking-demo', source: 'demo' });
        const id = store.saveProject(analysis);
        return sendJson(res, 200, { id, analysis: overviewOf(analysis) });
      }
      if (route === '/api/import/github' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req, config.requestBodyBytes)).toString() || '{}');
        const ac = new AbortController();
        req.on('close', () => ac.abort());
        const { files, meta } = await fetchPublicRepo(body.url, fetch, ac.signal);
        const analysis = analyzeProject(files, meta);
        const id = store.saveProject(analysis);
        return sendJson(res, 200, { id, analysis: overviewOf(analysis) });
      }
      if (route === '/api/import/zip' && req.method === 'POST') {
        const buffer = await readBody(req, config.maxZipBytes);
        const { files, rejected } = parseZip(buffer);
        if (!files.length) throw new Error('ZIP contained no readable files. Rejected entries: ' +
          rejected.map((r) => `${r.path} (${r.reason})`).join('; '));
        const all = [...files, ...rejected.map((r) => ({ path: r.path, content: '', fetchFailed: `ZIP entry rejected: ${r.reason}` }))];
        const analysis = analyzeProject(all, { name: String(req.headers['x-filename'] || 'Uploaded ZIP').slice(0, 120), source: 'zip' });
        analysis.rejectedZipEntries = rejected;
        const id = store.saveProject(analysis);
        return sendJson(res, 200, { id, analysis: overviewOf(analysis) });
      }

      const m = route.match(/^\/api\/projects\/([\w-]+)(?:\/(overview|files|file|architecture|search|ask|impact|explain|docs|generated\.md))?$/);
      if (m) {
        const [, id, action] = m;
        if (!action && req.method === 'DELETE') {
          return sendJson(res, store.deleteProject(id) ? 200 : 404, { deleted: true });
        }
        const analysis = store.getProject(id);
        if (!analysis) return sendJson(res, 404, { error: 'Project not found. Import it again.' });
        if (!action || action === 'overview') return sendJson(res, 200, { id, analysis: overviewOf(analysis) });
        if (action === 'files') {
          const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
          const perPage = Math.min(200, Math.max(1, Number(url.searchParams.get('perPage')) || 100));
          const all = analysis.files.map(({ content, calls, ...f }) => f);
          return sendJson(res, 200, { total: all.length, page, perPage, files: all.slice((page - 1) * perPage, page * perPage) });
        }
        if (action === 'file') {
          const f = analysis.files.find((x) => x.path === url.searchParams.get('path'));
          if (!f) return sendJson(res, 404, { error: 'File not found in this project.' });
          return sendJson(res, 200, { path: f.path, language: f.language, type: f.type, lines: f.lines,
            symbols: f.symbols, imports: f.imports, parseStatus: f.parseStatus, content: f.content });
        }
        if (action === 'architecture') {
          const view = url.searchParams.get('view') || 'files';
          const limit = Math.min(500, Math.max(10, Number(url.searchParams.get('limit')) || 200));
          if (view === 'functions') {
            return sendJson(res, 200, { view, nodes: analysis.files.flatMap((f) => f.symbols.map((s) => ({
              id: `${f.path}#${s.name}`, label: s.name, type: s.type, file: f.path, line: s.startLine }))).slice(0, limit),
              edges: analysis.callGraph.filter((c) => c.calleeFile).slice(0, limit).map((c) => ({
                source: `${c.callerFile}#${c.caller}`, target: `${c.calleeFile}#${c.callee}`, confidence: c.confidence, line: c.line })) });
          }
          if (view === 'api') {
            return sendJson(res, 200, { view, endpoints: analysis.endpoints,
              edges: analysis.dependencies.filter((d) => d.relationshipType === 'http-request') });
          }
          const nodes = analysis.files.filter((f) => f.type !== 'docs')
            .map((f) => ({ id: f.path, label: f.path.split('/').pop(), type: f.type, file: f.path, language: f.language }));
          return sendJson(res, 200, { view, totalNodes: nodes.length, truncated: nodes.length > limit,
            nodes: nodes.slice(0, limit), edges: analysis.dependencies.slice(0, limit * 3) });
        }
        if (action === 'search') {
          const filters = { language: url.searchParams.get('language') || '', extension: url.searchParams.get('extension') || '',
            directory: url.searchParams.get('directory') || '', symbolType: url.searchParams.get('symbolType') || '' };
          return sendJson(res, 200, { results: searchProject(analysis, url.searchParams.get('q') || '', filters) });
        }
        if (action === 'impact') return sendJson(res, 200, impactOf(analysis, url.searchParams.get('path') || ''));
        if (action === 'explain') {
          const result = explainFile(analysis, url.searchParams.get('path') || '', url.searchParams.get('symbol') || null);
          if (!result) return sendJson(res, 404, { error: 'File not found in this project.' });
          return sendJson(res, 200, result);
        }
        if (action === 'docs') return sendJson(res, 200, documentationReport(analysis, url.searchParams.get('q') || ''));
        if (action === 'generated.md') {
          res.writeHead(200, { 'Content-Type': 'text/markdown', 'Content-Disposition': 'attachment; filename="repolens-generated.md"' });
          return res.end(generatedMarkdown(analysis));
        }
        if (action === 'ask' && req.method === 'POST') {
          const body = JSON.parse((await readBody(req, config.requestBodyBytes)).toString() || '{}');
          const question = String(body.question || '').slice(0, 2000);
          if (!question.trim()) return sendJson(res, 400, { error: 'Ask a question about this repository.' });
          const ai = await askWithAi(analysis, question).catch(() => null);
          const result = ai || askDeterministic(analysis, question);
          const conversationId = store.saveMessage(id, body.conversationId || null, 'user', question, []);
          store.saveMessage(id, conversationId, 'assistant', result.answer, result.citations);
          return sendJson(res, 200, { ...result, conversationId, history: store.listMessages(id, conversationId) });
        }
      }
      const file = route === '/' ? 'index.html' : route.slice(1);
      if (!/^[\w.-]+$/.test(file)) return sendJson(res, 404, { error: 'Not found' });
      const full = path.join(PUBLIC_DIR, file);
      if (!fs.existsSync(full)) return sendJson(res, 404, { error: 'Not found' });
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'text/plain' });
      return res.end(fs.readFileSync(full));
    } catch (err) {
      const status = /cancelled/i.test(err.message || '') ? 499 : 400;
      return sendJson(res, status, { error: err.message || 'Something went wrong. Check the input and retry.' });
    }
  }
  const server = http.createServer(handle);
  server.store = store;
  return server;
}
module.exports = { createServer, readDemoFiles, overviewOf };
