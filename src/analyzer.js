'use strict';
/**
 * RepoLens static analysis engine.
 * Static analysis first, AI second: everything here is deterministic and
 * derived from the actual repository contents. Imported code is never
 * executed and .env values are never read.
 */

const MAX_FILES = 400;
const MAX_FILE_BYTES = 200 * 1024;

const LANGUAGES = {
  '.js': 'JavaScript', '.mjs': 'JavaScript', '.cjs': 'JavaScript', '.jsx': 'JavaScript',
  '.ts': 'TypeScript', '.tsx': 'TypeScript', '.py': 'Python', '.java': 'Java',
  '.html': 'HTML', '.css': 'CSS', '.json': 'JSON', '.md': 'Markdown',
  '.yml': 'YAML', '.yaml': 'YAML', '.toml': 'TOML', '.sql': 'SQL', '.sh': 'Shell',
  '.go': 'Go', '.rb': 'Ruby', '.php': 'PHP', '.c': 'C', '.cpp': 'C++', '.rs': 'Rust',
};
const BINARY_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.exe', '.dll', '.so', '.class', '.woff', '.woff2', '.mp3', '.mp4', '.lock']);
const EXCLUDED_DIRS = ['node_modules/', '.git/', 'dist/', 'build/', 'vendor/', '__pycache__/', '.next/', 'coverage/', 'target/'];

function extOf(p) { const m = p.toLowerCase().match(/\.[a-z0-9]+$/); return m ? m[0] : ''; }
function baseOf(p) { return p.split('/').pop(); }

function isExcluded(path) {
  const p = path.replace(/\\/g, '/');
  if (EXCLUDED_DIRS.some((d) => p.includes(d) || p.startsWith(d))) return 'excluded directory';
  if (BINARY_EXT.has(extOf(p))) return 'binary file';
  if (/\.min\.(js|css)$/.test(p)) return 'minified file';
  if (baseOf(p) === 'package-lock.json' || baseOf(p) === 'yarn.lock') return 'lockfile';
  return null;
}
function isEnvFile(path) {
  const b = baseOf(path);
  return b === '.env' || (b.startsWith('.env.') && b !== '.env.example');
}

function extractSymbols(path, content) {
  const symbols = [];
  const lines = content.split('\n');
  const lang = LANGUAGES[extOf(path)];
  lines.forEach((line, i) => {
    let m;
    if (lang === 'JavaScript' || lang === 'TypeScript') {
      if ((m = line.match(/^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/))) symbols.push({ name: m[1], type: 'function', line: i + 1 });
      else if ((m = line.match(/^\s*(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/))) symbols.push({ name: m[1], type: 'class', line: i + 1 });
      else if ((m = line.match(/^\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/))) symbols.push({ name: m[1], type: 'function', line: i + 1 });
    } else if (lang === 'Python') {
      if ((m = line.match(/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/))) symbols.push({ name: m[1], type: 'function', line: i + 1 });
      else if ((m = line.match(/^\s*class\s+([A-Za-z_]\w*)/))) symbols.push({ name: m[1], type: 'class', line: i + 1 });
    } else if (lang === 'Java') {
      if ((m = line.match(/\bclass\s+([A-Z]\w*)/))) symbols.push({ name: m[1], type: 'class', line: i + 1 });
      else if ((m = line.match(/^\s*(?:public|private|protected)\s+(?:static\s+)?[\w<>\[\]]+\s+([a-z]\w*)\s*\(/))) symbols.push({ name: m[1], type: 'method', line: i + 1 });
    }
  });
  return symbols;
}

function extractImports(path, content) {
  const imports = [];
  const lang = LANGUAGES[extOf(path)];
  const lines = content.split('\n');
  lines.forEach((line, i) => {
    let m;
    if (lang === 'JavaScript' || lang === 'TypeScript') {
      if ((m = line.match(/from\s+['"]([^'"]+)['"]/)) || (m = line.match(/require\(\s*['"]([^'"]+)['"]\s*\)/)) || (m = line.match(/^\s*import\s+['"]([^'"]+)['"]/))) {
        imports.push({ specifier: m[1], line: i + 1 });
      }
    } else if (lang === 'Python') {
      if ((m = line.match(/^\s*from\s+([\w.]+)\s+import/)) || (m = line.match(/^\s*import\s+([\w.]+)/))) {
        imports.push({ specifier: m[1], line: i + 1 });
      }
    } else if (lang === 'Java') {
      if ((m = line.match(/^\s*import\s+([\w.]+);/))) imports.push({ specifier: m[1], line: i + 1 });
    }
  });
  return imports;
}

function extractEndpoints(path, content) {
  const endpoints = [];
  content.split('\n').forEach((line, i) => {
    let m;
    if ((m = line.match(/\b(?:app|router)\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/i))) {
      endpoints.push({ method: m[1].toUpperCase(), route: m[2], kind: 'server', file: path, line: i + 1 });
    } else if ((m = line.match(/\bfetch\(\s*['"`](\/[^'"`]+)['"`]/))) {
      endpoints.push({ method: 'FETCH', route: m[1], kind: 'client', file: path, line: i + 1 });
    } else if ((m = line.match(/@(?:app|router)\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/i))) {
      endpoints.push({ method: m[1].toUpperCase(), route: m[2], kind: 'server', file: path, line: i + 1 });
    }
  });
  return endpoints;
}

function resolveImport(fromPath, specifier, fileSet) {
  if (!specifier.startsWith('.')) {
    // Python relative-ish module: try matching a file by module path suffix.
    const asPath = specifier.replace(/\./g, '/') + '.py';
    for (const f of fileSet) if (f === asPath || f.endsWith('/' + asPath)) return f;
    return null; // external package
  }
  const dir = fromPath.split('/').slice(0, -1);
  for (const part of specifier.split('/')) {
    if (part === '.') continue;
    if (part === '..') dir.pop(); else dir.push(part);
  }
  const base = dir.join('/');
  const candidates = [base, base + '.js', base + '.ts', base + '.jsx', base + '.tsx', base + '.py', base + '.json',
    base + '/index.js', base + '/index.ts', base + '/__init__.py'];
  return candidates.find((c) => fileSet.has(c)) || null;
}

function componentType(path) {
  const p = path.toLowerCase();
  if (/(^|\/)(test|tests|__tests__|spec)\//.test(p) || /\.(test|spec)\./.test(p)) return 'test';
  if (p.includes('/routes/') || p.includes('router') || p.includes('/controllers/')) return 'api';
  if (p.includes('/services/') || p.includes('service')) return 'service';
  if (p.includes('/models/') || p.includes('model') || p.includes('schema')) return 'model';
  if (p.includes('frontend') || p.includes('/components/') || p.endsWith('.html') || p.endsWith('.css')) return 'frontend';
  if (p.endsWith('.md')) return 'docs';
  if (/(package\.json|requirements\.txt|pom\.xml|dockerfile|\.env\.example|config)/.test(p)) return 'config';
  if (/(^|\/)(index|main|app|server)\.[a-z]+$/.test(p)) return 'entry';
  return 'module';
}

function detectFrameworks(files) {
  const found = new Set();
  const deps = {};
  for (const f of files) {
    if (baseOf(f.path) === 'package.json') {
      try {
        const pkg = JSON.parse(f.content);
        Object.assign(deps, pkg.dependencies || {}, pkg.devDependencies || {});
      } catch { /* invalid JSON is reported via parse note, not invented */ }
    }
    if (baseOf(f.path) === 'requirements.txt') {
      f.content.split('\n').forEach((l) => { const n = l.trim().split(/[=<>~ ]/)[0]; if (n) deps[n.toLowerCase()] = ''; });
    }
  }
  const known = { express: 'Express', react: 'React', next: 'Next.js', vue: 'Vue', '@angular/core': 'Angular', fastapi: 'FastAPI', flask: 'Flask', django: 'Django', mongoose: 'Mongoose', prisma: 'Prisma', '@prisma/client': 'Prisma', pg: 'PostgreSQL (pg)', mysql2: 'MySQL', redis: 'Redis', jsonwebtoken: 'JWT', bcrypt: 'bcrypt', dotenv: 'dotenv' };
  for (const [dep, label] of Object.entries(known)) if (dep in deps) found.add(label);
  return { frameworks: [...found], dependencies: Object.keys(deps).sort() };
}

function buildSetupGuide(files) {
  const steps = [];
  const envNames = [];
  let scripts = {};
  for (const f of files) {
    if (baseOf(f.path) === '.env.example') {
      f.content.split('\n').forEach((l) => { const m = l.match(/^\s*([A-Z][A-Z0-9_]*)\s*=/); if (m) envNames.push(m[1]); });
    }
    if (baseOf(f.path) === 'package.json') {
      try { scripts = JSON.parse(f.content).scripts || {}; } catch { scripts = {}; }
    }
  }
  const has = (name) => files.some((f) => baseOf(f.path) === name);
  if (has('package.json')) {
    steps.push({ title: 'Install prerequisites', detail: 'Node.js (LTS) and npm.', verified: true });
    steps.push({ title: 'Install dependencies', detail: 'npm install', verified: true });
    if (envNames.length) steps.push({ title: 'Configure environment', detail: `Copy .env.example to .env and set: ${envNames.join(', ')} (values are never read by RepoLens).`, verified: true });
    if (scripts.dev) steps.push({ title: 'Start development server', detail: 'npm run dev', verified: true });
    else if (scripts.start) steps.push({ title: 'Start the app', detail: 'npm start', verified: true });
    if (scripts.test) steps.push({ title: 'Run tests', detail: 'npm test', verified: true });
  } else if (has('requirements.txt')) {
    steps.push({ title: 'Install prerequisites', detail: 'Python 3.10+.', verified: true });
    steps.push({ title: 'Install dependencies', detail: 'pip install -r requirements.txt', verified: true });
    if (envNames.length) steps.push({ title: 'Configure environment', detail: `Set: ${envNames.join(', ')}`, verified: true });
    steps.push({ title: 'Start the app', detail: 'Entry point not declared in a manifest — verify manually from README/entry file.', verified: false });
  } else if (has('pom.xml')) {
    steps.push({ title: 'Build with Maven', detail: 'mvn package', verified: true });
    steps.push({ title: 'Run', detail: 'Verify the main class / spring-boot plugin in pom.xml manually.', verified: false });
  } else {
    steps.push({ title: 'Manual verification needed', detail: 'No package.json, requirements.txt or pom.xml found, so setup commands could not be verified from configuration.', verified: false });
  }
  if (has('Dockerfile') || has('docker-compose.yml') || has('docker-compose.yaml')) {
    steps.push({ title: 'Docker alternative', detail: 'A Dockerfile/compose file exists in this repo; see it for container setup.', verified: true });
  }
  return { steps, envNames, scripts };
}

const FLOW_DEFS = [
  { id: 'auth', label: 'Authentication flow', keywords: ['auth', 'login', 'register', 'token', 'password', 'session'] },
  { id: 'api', label: 'API request flow', keywords: ['route', 'controller', 'endpoint', 'fetch(', 'axios'] },
  { id: 'database', label: 'Database interaction', keywords: ['model', 'database', 'query', 'mongoose', 'prisma', 'sql'] },
  { id: 'upload', label: 'File upload flow', keywords: ['upload', 'multer', 'multipart'] },
  { id: 'payment', label: 'Payment flow', keywords: ['payment', 'stripe', 'razorpay', 'checkout'] },
];

function detectFlows(files, dependencies) {
  const flows = [];
  for (const def of FLOW_DEFS) {
    const hits = files.filter((f) => def.keywords.some((k) => (f.path + '\n' + f.content.slice(0, 4000)).toLowerCase().includes(k)));
    if (hits.length < 2) continue;
    // Order: frontend/entry first, then api, service, model — labelled inferred ordering.
    const order = { frontend: 0, entry: 1, api: 2, module: 3, service: 4, model: 5, config: 6, test: 7, docs: 8 };
    const steps = hits
      .filter((f) => componentType(f.path) !== 'test' && componentType(f.path) !== 'docs')
      .sort((a, b) => (order[componentType(a.path)] ?? 3) - (order[componentType(b.path)] ?? 3))
      .slice(0, 6)
      .map((f) => ({ file: f.path, type: componentType(f.path), confidence: 'inferred' }));
    if (steps.length >= 2) flows.push({ id: def.id, label: def.label, steps, note: 'Step order is inferred from component types and keyword evidence, not a runtime trace.' });
  }
  return flows;
}

/**
 * Analyse a list of {path, content} files. Returns the full analysis object.
 */
function analyzeProject(inputFiles, meta = {}) {
  const excluded = [];
  const kept = [];
  let truncated = false;
  for (const f of inputFiles) {
    const path = String(f.path).replace(/\\/g, '/').replace(/^\.\//, '');
    if (isEnvFile(path)) { excluded.push({ path, reason: '.env values are never read' }); continue; }
    const reason = isExcluded(path);
    if (reason) { excluded.push({ path, reason }); continue; }
    const content = typeof f.content === 'string' ? f.content : '';
    if (Buffer.byteLength(content) > MAX_FILE_BYTES) { excluded.push({ path, reason: `larger than ${MAX_FILE_BYTES / 1024}KB limit` }); continue; }
    if (kept.length >= MAX_FILES) { truncated = true; excluded.push({ path, reason: `${MAX_FILES}-file limit reached` }); continue; }
    kept.push({ path, content });
  }

  const fileSet = new Set(kept.map((f) => f.path));
  const languages = {};
  const files = kept.map((f) => {
    const language = LANGUAGES[extOf(f.path)] || 'Other';
    languages[language] = (languages[language] || 0) + 1;
    return {
      path: f.path, language, type: componentType(f.path),
      lines: f.content ? f.content.split('\n').length : 0,
      size: Buffer.byteLength(f.content),
      symbols: extractSymbols(f.path, f.content),
      imports: extractImports(f.path, f.content),
      content: f.content,
    };
  });

  const dependencies = [];
  for (const f of files) {
    for (const imp of f.imports) {
      const target = resolveImport(f.path, imp.specifier, fileSet);
      if (target && target !== f.path) {
        dependencies.push({ source: f.path, target, line: imp.line, evidence: `import '${imp.specifier}'`, confidence: 'verified' });
      }
    }
  }
  const endpoints = files.flatMap((f) => extractEndpoints(f.path, f.content));
  // Client fetch -> server route matching is inferred, and labelled so.
  for (const c of endpoints.filter((e) => e.kind === 'client')) {
    const server = endpoints.find((e) => e.kind === 'server' && c.route.startsWith(e.route.split(':')[0]));
    if (server && server.file !== c.file) {
      dependencies.push({ source: c.file, target: server.file, line: c.line, evidence: `fetch('${c.route}') matches ${server.method} ${server.route}`, confidence: 'inferred' });
    }
  }

  const { frameworks, dependencies: packageDeps } = detectFrameworks(kept);
  const entryPoints = files.filter((f) => f.type === 'entry').map((f) => f.path);
  const folders = new Set(files.map((f) => f.path.split('/').slice(0, -1).join('/')).filter(Boolean));
  const primaryLanguage = Object.entries(languages).sort((a, b) => b[1] - a[1])[0]?.[0] || 'Unknown';
  const setup = buildSetupGuide(kept);
  const flows = detectFlows(kept, dependencies);
  const docs = files.filter((f) => extOf(f.path) === '.md').map((f) => f.path);

  return {
    name: meta.name || 'Imported project', owner: meta.owner || null,
    branch: meta.branch || null, source: meta.source || 'upload',
    primaryLanguage, languages, frameworks, packageDependencies: packageDeps,
    totalFiles: files.length, totalFolders: folders.size,
    entryPoints, endpoints, dependencies, flows, docs, setup,
    excluded, truncated,
    limits: { maxFiles: MAX_FILES, maxFileKB: MAX_FILE_BYTES / 1024, maxZipMB: 15, publicReposOnly: true },
    files,
  };
}

function searchProject(analysis, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const results = [];
  for (const f of analysis.files) {
    if (f.path.toLowerCase().includes(q)) results.push({ kind: 'file', file: f.path, line: 1, text: f.path });
    for (const s of f.symbols) if (s.name.toLowerCase().includes(q)) results.push({ kind: s.type, file: f.path, line: s.line, text: `${s.type} ${s.name}` });
    f.content.split('\n').forEach((line, i) => {
      if (line.toLowerCase().includes(q) && results.length < 200) {
        results.push({ kind: 'text', file: f.path, line: i + 1, text: line.trim().slice(0, 160) });
      }
    });
  }
  for (const e of analysis.endpoints) {
    if ((e.method + ' ' + e.route).toLowerCase().includes(q)) results.push({ kind: 'endpoint', file: e.file, line: e.line, text: `${e.method} ${e.route}` });
  }
  return results.slice(0, 200);
}

function impactOf(analysis, path) {
  const directImports = analysis.dependencies.filter((d) => d.source === path);
  const directImporters = analysis.dependencies.filter((d) => d.target === path);
  const seen = new Set([path]);
  const queue = [path];
  const blast = [];
  while (queue.length) {
    const cur = queue.shift();
    for (const d of analysis.dependencies.filter((x) => x.target === cur)) {
      if (!seen.has(d.source)) { seen.add(d.source); blast.push(d.source); queue.push(d.source); }
    }
  }
  const base = baseOf(path).replace(/\.[a-z]+$/i, '').toLowerCase();
  const relatedTests = analysis.files.filter((f) => f.type === 'test' && f.path.toLowerCase().includes(base)).map((f) => f.path);
  const relatedEndpoints = analysis.endpoints.filter((e) => e.file === path || blast.includes(e.file));
  return {
    file: path, directImports, directImporters, blastRadius: blast, relatedTests, relatedEndpoints,
    checklist: [
      `Review ${directImporters.length} direct importer(s) of ${path}`,
      ...blast.slice(0, 8).map((f) => `Check downstream file ${f}`),
      ...(relatedTests.length ? relatedTests.map((t) => `Run related test ${t}`) : ['No related test file detected — consider adding one before changing this file']),
      'Static analysis cannot see dynamic/runtime callers — verify manually before merging',
    ],
    note: 'Direct edges are verified from imports; blast radius is transitive static reach, not guaranteed runtime impact.',
  };
}

function explainFile(analysis, path) {
  const f = analysis.files.find((x) => x.path === path);
  if (!f) return null;
  const imports = analysis.dependencies.filter((d) => d.source === path);
  const importers = analysis.dependencies.filter((d) => d.target === path);
  return {
    file: path, type: f.type, language: f.language, lines: f.lines,
    summary: `${path} is a ${f.type} file written in ${f.language} (${f.lines} lines). ` +
      (f.symbols.length ? `It defines ${f.symbols.map((s) => `${s.type} ${s.name} (line ${s.line})`).join(', ')}. ` : 'No top-level functions/classes were detected. ') +
      (imports.length ? `It depends on ${imports.map((d) => d.target).join(', ')}. ` : 'It has no resolved internal imports. ') +
      (importers.length ? `It is used by ${importers.map((d) => d.source).join(', ')}.` : 'No other analysed file imports it.'),
    symbols: f.symbols, imports, importers, confidence: 'verified from static analysis',
  };
}

/** Deterministic retrieval for Ask RepoLens: keyword scoring with citations. */
function retrieve(analysis, question, limit = 6) {
  const stop = new Set(['the', 'is', 'are', 'where', 'what', 'how', 'does', 'do', 'in', 'of', 'to', 'a', 'an', 'this', 'that', 'which', 'file', 'files', 'explain', 'show', 'me', 'module', 'work', 'works', 'function', 'code', 'implemented', 'implementation']);
  const terms = String(question).toLowerCase().replace(/[^a-z0-9_ ]/g, ' ').split(/\s+/).filter((t) => t.length > 2 && !stop.has(t));
  const scored = [];
  for (const f of analysis.files) {
    const lines = f.content.split('\n');
    lines.forEach((line, i) => {
      const lower = line.toLowerCase();
      let score = 0;
      // Light stemming: "authentication" should match "authenticateUser".
      for (const t of terms) if (lower.includes(t) || (t.length > 8 && lower.includes(t.slice(0, 7)))) score += 1;
      if (score > 0) scored.push({ file: f.path, line: i + 1, text: line.trim().slice(0, 200), score });
    });
    for (const t of terms) if (f.path.toLowerCase().includes(t)) scored.push({ file: f.path, line: 1, text: `File path matches "${t}"`, score: 2 });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

function askDeterministic(analysis, question) {
  const hits = retrieve(analysis, question);
  if (!hits.length) {
    return {
      answer: "I couldn't verify this from the available repository content. No indexed file, symbol or endpoint matched your question, so I will not invent an answer. Try naming a feature, file or function that exists in this repo.",
      citations: [], confidence: 'insufficient evidence',
    };
  }
  const byFile = [...new Set(hits.map((h) => h.file))];
  return {
    answer: `Based on the indexed repository, the most relevant evidence is in ${byFile.join(', ')}. ` +
      hits.slice(0, 4).map((h) => `In ${h.file} (line ${h.line}): "${h.text}"`).join(' ') +
      ' Open the cited lines to see the full implementation in context.',
    citations: hits.map((h) => ({ file: h.file, line: h.line, text: h.text })),
    confidence: 'evidence retrieved; deterministic summary (no AI key configured)',
  };
}

function documentationReport(analysis) {
  const warnings = [];
  const fileSet = new Set(analysis.files.map((f) => f.path));
  for (const docPath of analysis.docs) {
    const doc = analysis.files.find((f) => f.path === docPath);
    const pathRefs = doc.content.match(/`((?:src|backend|frontend|docs|tests?)\/[\w./-]+)`/g) || [];
    for (const ref of pathRefs) {
      const p = ref.replace(/`/g, '');
      if (!fileSet.has(p)) warnings.push({ doc: docPath, issue: `References \`${p}\` which was not found in the analysed files (may be outdated, or excluded by limits).` });
    }
    const scriptRefs = doc.content.match(/npm run ([\w:-]+)/g) || [];
    for (const ref of scriptRefs) {
      const name = ref.replace('npm run ', '');
      if (analysis.setup.scripts && Object.keys(analysis.setup.scripts).length && !(name in analysis.setup.scripts)) {
        warnings.push({ doc: docPath, issue: `Documents \`npm run ${name}\` but package.json has no such script.` });
      }
    }
  }
  return { docs: analysis.docs, warnings };
}

function generatedMarkdown(analysis) {
  const lines = [
    `# ${analysis.name} — generated by RepoLens`,
    '',
    '> Generated documentation. Verify against the source repository before relying on it.',
    '',
    `Primary language: ${analysis.primaryLanguage}. Files analysed: ${analysis.totalFiles}. Frameworks detected: ${analysis.frameworks.join(', ') || 'none detected'}.`,
    '',
    '## Entry points', ...(analysis.entryPoints.length ? analysis.entryPoints.map((e) => `- \`${e}\``) : ['- None detected']),
    '', '## API endpoints',
    ...(analysis.endpoints.length ? analysis.endpoints.map((e) => `- ${e.method} ${e.route} — \`${e.file}:${e.line}\``) : ['- None detected']),
    '', '## Setup',
    ...analysis.setup.steps.map((s, i) => `${i + 1}. **${s.title}** — ${s.detail}${s.verified ? '' : ' (manual verification needed)'}`),
    '', '## Important files',
    ...analysis.files.filter((f) => ['entry', 'api', 'service', 'model', 'config'].includes(f.type)).slice(0, 30).map((f) => `- \`${f.path}\` (${f.type}, ${f.lines} lines)`),
  ];
  return lines.join('\n');
}

module.exports = {
  analyzeProject, searchProject, impactOf, explainFile, retrieve, askDeterministic,
  documentationReport, generatedMarkdown, extractSymbols, extractImports,
  resolveImport, isExcluded, isEnvFile, MAX_FILES, MAX_FILE_BYTES,
};
