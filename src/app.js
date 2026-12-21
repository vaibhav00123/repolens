'use strict';
/**
 * RepoLens HTTP server (Node built-ins only, no dependencies).
 * Projects are kept in memory for the MVP; restarting clears them.
 * Imported code is analysed statically and never executed.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  analyzeProject, searchProject, impactOf, explainFile, askDeterministic,
  documentationReport, generatedMarkdown,
} = require('./analyzer');
const { parseZip, MAX_ZIP_BYTES } = require('./zip');
const { fetchPublicRepo } = require('./github');
const { askWithAi } = require('./ai');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const DEMO_DIR = path.join(__dirname, '..', 'demo', 'sample-repo');
const projects = new Map();

function readDemoFiles(dir = DEMO_DIR, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...readDemoFiles(path.join(dir, entry.name), rel));
    else out.push({ path: rel, content: fs.readFileSync(path.join(dir, entry.name), 'utf8') });
  }
  return out;
}

function storeProject(analysis) {
  const id = crypto.randomUUID();
  projects.set(id, analysis);
  return id;
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) });
  res.end(data);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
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

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const route = url.pathname;
  try {
    if (route === '/health') return sendJson(res, 200, { ok: true, app: 'RepoLens', aiConfigured: Boolean(process.env.GEMINI_API_KEY) });

    if (route === '/api/demo' && req.method === 'POST') {
      const analysis = analyzeProject(readDemoFiles(), { name: 'clinic-booking-demo', source: 'demo' });
      return sendJson(res, 200, { id: storeProject(analysis), analysis });
    }

    if (route === '/api/import/github' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req, 64 * 1024)).toString() || '{}');
      const { files, meta, truncatedTree } = await fetchPublicRepo(body.url);
      const analysis = analyzeProject(files, meta);
      if (truncatedTree) analysis.truncated = true;
      return sendJson(res, 200, { id: storeProject(analysis), analysis });
    }

    if (route === '/api/import/zip' && req.method === 'POST') {
      const buffer = await readBody(req, MAX_ZIP_BYTES);
      const { files, rejected } = parseZip(buffer);
      if (!files.length) throw new Error('ZIP contained no readable files.');
      const analysis = analyzeProject(files, { name: req.headers['x-filename'] || 'Uploaded ZIP', source: 'zip' });
      analysis.rejectedZipEntries = rejected;
      return sendJson(res, 200, { id: storeProject(analysis), analysis });
    }

    const projectMatch = route.match(/^\/api\/projects\/([\w-]+)\/(search|ask|impact|explain|docs|generated\.md)$/);
    if (projectMatch) {
      const analysis = projects.get(projectMatch[1]);
      if (!analysis) return sendJson(res, 404, { error: 'Project not found. It may have been cleared by a server restart — import it again.' });
      const action = projectMatch[2];
      if (action === 'search') return sendJson(res, 200, { results: searchProject(analysis, url.searchParams.get('q') || '') });
      if (action === 'impact') {
        const result = impactOf(analysis, url.searchParams.get('path') || '');
        return sendJson(res, 200, result);
      }
      if (action === 'explain') {
        const result = explainFile(analysis, url.searchParams.get('path') || '');
        if (!result) return sendJson(res, 404, { error: 'File not found in this project.' });
        return sendJson(res, 200, result);
      }
      if (action === 'docs') return sendJson(res, 200, documentationReport(analysis));
      if (action === 'generated.md') {
        const md = generatedMarkdown(analysis);
        res.writeHead(200, { 'Content-Type': 'text/markdown', 'Content-Disposition': 'attachment; filename="repolens-generated.md"' });
        return res.end(md);
      }
      if (action === 'ask' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req, 64 * 1024)).toString() || '{}');
        const ai = await askWithAi(analysis, body.question || '').catch(() => null);
        return sendJson(res, 200, ai || askDeterministic(analysis, body.question || ''));
      }
    }

    // Static frontend.
    const file = route === '/' ? 'index.html' : route.slice(1);
    if (!/^[\w.-]+$/.test(file)) return sendJson(res, 404, { error: 'Not found' });
    const full = path.join(PUBLIC_DIR, file);
    if (!fs.existsSync(full)) return sendJson(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'text/plain' });
    return res.end(fs.readFileSync(full));
  } catch (err) {
    return sendJson(res, 400, { error: err.message || 'Something went wrong. Check the input and retry.' });
  }
}

function createServer() { return http.createServer(handle); }

module.exports = { createServer, readDemoFiles, projects };
