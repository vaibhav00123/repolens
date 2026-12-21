'use strict';
/**
 * RepoLens analysis engine 2.0.
 * Static analysis first, AI second. Imported code is never executed and
 * .env values are never read. Every dependency carries evidence + status:
 * verified (parsed+resolved), inferred (plausible, labelled), unresolved,
 * external, or builtin. No edge is created from filename/keyword matching.
 */
const config = require('../config');
const { extOf, baseOf, languageOf, exclusionOf, isEnvFile, isExcluded, maskSecrets } = require('./utils/text');
const { parseFile, COVERAGE } = require('./parserRegistry');
const { resolveImport, readTsConfig } = require('./resolvers/resolve');
const { componentType, detectFrameworks, buildSetupGuide } = require('./extractors/project');

const MAX_FILES = config.maxFiles;
const MAX_FILE_BYTES = config.maxFileBytes;

function extraEndpoints(file, parsed) {
  const out = [...(parsed.routes || [])].map((r) => ({ kind: r.kind || 'server', evidenceStatus: 'verified', ...r }));
  const content = file.content; const lines = content.split('\n');
  // NestJS decorators: @Get('x') above a method; controller prefix @Controller('auth')
  let prefix = '';
  const ctrl = content.match(/@Controller\(\s*['"]([^'"]*)['"]\s*\)/);
  if (ctrl) prefix = '/' + ctrl[1].replace(/^\/|\/$/g, '');
  lines.forEach((line, i) => {
    let m;
    if ((m = line.match(/@(Get|Post|Put|Patch|Delete)\(\s*['"]([^'"]*)['"]\s*\)/)) && ctrl) {
      const handler = parsed.symbols.find((s) => s.startLine > i + 1 && s.startLine <= i + 4);
      out.push({ method: m[1].toUpperCase(), route: (prefix + '/' + m[2]).replace(/\/+/g, '/'), handler: handler?.name || null,
        file: file.path, line: i + 1, kind: 'server', framework: 'NestJS', evidence: line.trim(), evidenceStatus: 'verified' });
    }
    // Hono / Fastify instance names beyond app/router
    if ((m = line.match(/\b(?:fastify|hono|server|instance)\.(get|post|put|patch|delete)\(\s*['"`](\/[^'"`]*)['"`]/i))) {
      out.push({ method: m[1].toUpperCase(), route: m[2], handler: '(inline handler)', file: file.path, line: i + 1,
        kind: 'server', framework: 'Fastify/Hono-style', evidence: line.trim().slice(0, 160), evidenceStatus: 'verified' });
    }
  });
  // Next.js route handlers: app/api/x/route.ts exporting GET/POST; pages/api/*
  if (/(^|\/)app\/api\//.test(file.path) && /route\.[tj]sx?$/.test(file.path)) {
    const routePath = '/' + file.path.replace(/^.*?(app\/api\/)/, 'api/').replace(/\/route\.[tj]sx?$/, '');
    for (const s of parsed.symbols.filter((x) => ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(x.name) && x.exported)) {
      out.push({ method: s.name, route: routePath, handler: s.name, file: file.path, line: s.startLine,
        kind: 'server', framework: 'Next.js route handler', evidence: `exported ${s.name} in ${file.path}`, evidenceStatus: 'verified' });
    }
  }
  if (/(^|\/)pages\/api\//.test(file.path)) {
    const routePath = '/' + file.path.replace(/^.*?(pages\/api\/)/, 'api/').replace(/\.[tj]sx?$/, '').replace(/\/index$/, '');
    out.push({ method: 'ROUTE', route: routePath, handler: 'default export', file: file.path, line: 1,
      kind: 'server', framework: 'Next.js pages API', evidence: file.path, evidenceStatus: 'inferred' });
  }
  return out;
}

function analyzeProject(inputFiles, meta = {}) {
  const ingestion = {
    discovered: inputFiles.length, eligible: 0, fetched: 0, analysed: 0,
    excludedPolicy: 0, skippedLimits: 0, failedDownload: 0, failedParse: 0,
    binary: 0, generatedVendor: 0, totalLines: 0, truncatedTree: Boolean(meta.truncatedTree),
    notProcessed: [],
  };
  const excluded = []; const kept = []; let totalBytes = 0;
  for (const raw of inputFiles) {
    const path = String(raw.path).replace(/\\/g, '/').replace(/^\.\//, '');
    if (raw.fetchFailed) { ingestion.failedDownload++; ingestion.notProcessed.push({ path, reason: raw.fetchFailed }); continue; }
    const ex = exclusionOf(path);
    if (ex) { ingestion[ex.category]++; excluded.push({ path, reason: ex.reason, category: ex.category }); continue; }
    ingestion.eligible++;
    const content = typeof raw.content === 'string' ? raw.content : '';
    const bytes = Buffer.byteLength(content);
    if (raw.oversized || bytes > MAX_FILE_BYTES) {
      ingestion.skippedLimits++; const reason = `larger than ${MAX_FILE_BYTES / 1024}KB per-file limit`;
      excluded.push({ path, reason, category: 'skippedLimits' }); ingestion.notProcessed.push({ path, reason }); continue;
    }
    if (kept.length >= MAX_FILES) {
      ingestion.skippedLimits++; const reason = `${MAX_FILES}-file analysis limit reached`;
      excluded.push({ path, reason, category: 'skippedLimits' }); ingestion.notProcessed.push({ path, reason }); continue;
    }
    if (totalBytes + bytes > config.maxTotalBytes) {
      ingestion.skippedLimits++; const reason = `${config.maxTotalBytes / 1048576}MB total analysis limit reached`;
      excluded.push({ path, reason, category: 'skippedLimits' }); ingestion.notProcessed.push({ path, reason }); continue;
    }
    totalBytes += bytes; ingestion.fetched++;
    kept.push({ path, content });
  }

  const fileSet = new Set(kept.map((f) => f.path));
  const tsCfg = readTsConfig(kept);
  const packageExports = {};
  for (const f of kept) if (baseOf(f.path) === 'package.json') {
    try {
      const pkg = JSON.parse(f.content); const dir = f.path.split('/').slice(0, -1).join('/');
      const main = typeof pkg.exports === 'string' ? pkg.exports : pkg.exports?.['.']?.default || pkg.exports?.['.'] || pkg.main;
      if (pkg.name && typeof main === 'string') packageExports[pkg.name] = (dir ? dir + '/' : '') + main.replace(/^\.\//, '');
    } catch { /* invalid JSON: parse warning on that file */ }
  }

  const languages = {}; const languageLines = {};
  const files = kept.map((f) => {
    const parsed = parseFile(f.path, f.content);
    const language = languageOf(f.path);
    const lines = f.content ? f.content.split('\n').length : 0;
    languages[language] = (languages[language] || 0) + 1;
    languageLines[language] = (languageLines[language] || 0) + lines;
    ingestion.totalLines += lines;
    if (parsed.errors.length) ingestion.failedParse++;
    return {
      path: f.path, language, type: componentType(f.path, parsed.symbols), lines,
      size: Buffer.byteLength(f.content), symbols: parsed.symbols, imports: parsed.imports,
      exports: parsed.exports, calls: parsed.calls, package: parsed.package || null,
      parser: parsed.parser, parserCoverage: parsed.coverage,
      parseStatus: parsed.errors.length ? 'failed' : (parsed.warnings.length ? 'warnings' : 'ok'),
      parseErrors: parsed.errors, parseWarnings: parsed.warnings,
      endpoints: extraEndpoints(f, parsed), content: f.content,
    };
  });
  ingestion.analysed = files.length;
  // Reconciliation: discovered = analysed + excludedPolicy + binary + generatedVendor
  //   + skippedLimits + failedDownload  (failedParse is a subset of analysed, reported separately)
  ingestion.reconciles = ingestion.discovered ===
    ingestion.analysed + ingestion.excludedPolicy + ingestion.binary + ingestion.generatedVendor +
    ingestion.skippedLimits + ingestion.failedDownload;
  const partial = ingestion.skippedLimits > 0 || ingestion.failedDownload > 0 || ingestion.truncatedTree;
  ingestion.status = ingestion.analysed === 0 ? 'failed'
    : partial ? 'partial' : (ingestion.failedParse > 0 ? 'completed-with-warnings' : 'full');
  ingestion.statusReason = ingestion.status === 'full' ? 'Every eligible file was fetched and analysed.'
    : ingestion.status === 'partial' ? 'Some files were not processed (see notProcessed); this is not a complete analysis.'
    : ingestion.status === 'completed-with-warnings' ? `${ingestion.failedParse} file(s) had parse errors; the rest analysed normally.`
    : 'No files could be analysed.';

  const dependencies = []; const externalDeps = []; const unresolved = [];
  const importBindings = new Map(); // file -> Map localName -> {targetFile, imported}
  for (const f of files) {
    const bindings = new Map();
    for (const imp of f.imports) {
      const r = resolveImport(f.path, imp.specifier, fileSet,
        { language: f.language, tsAliases: tsCfg.aliases, baseUrl: tsCfg.baseUrl, packageExports });
      const dep = {
        source: f.path, sourceFile: f.path, target: r.target, targetFile: r.target,
        specifier: imp.specifier, relationshipType: imp.kind || 'import', type: imp.kind || 'import',
        line: imp.line, sourceLine: imp.line, evidence: imp.evidence || `import '${imp.specifier}'`,
        resolutionMethod: r.method, confidence: r.status, resolutionStatus: r.status,
        names: imp.names || [],
      };
      if ((r.status === 'verified' || r.status === 'inferred') && r.target && r.target !== f.path) dependencies.push(dep);
      else if (r.status === 'external' || r.status === 'builtin') externalDeps.push(dep);
      else if (r.status === 'unresolved') unresolved.push(dep);
      if (r.target) for (const n of imp.names || []) bindings.set(n.local, { targetFile: r.target, imported: n.imported });
    }
    importBindings.set(f.path, bindings);
  }

  const endpoints = files.flatMap((f) => f.endpoints);
  // Frontend -> backend edges only on route evidence; labelled inferred unless exact.
  for (const c of endpoints.filter((e) => e.kind === 'client')) {
    const clean = String(c.route).replace(/[`'"]/g, '').split('?')[0];
    const clientLang = files.find((f) => f.path === c.file)?.language;
    const server = endpoints.filter((e) => e.kind === 'server' && e.file !== c.file &&
      (clean === e.route || clean.startsWith(e.route.split(':')[0].replace(/\/$/, '') + '/')))
      .sort((a, b) => (files.find((f) => f.path === b.file)?.language === clientLang) -
        (files.find((f) => f.path === a.file)?.language === clientLang))[0];
    if (server) {
      dependencies.push({ source: c.file, sourceFile: c.file, target: server.file, targetFile: server.file,
        specifier: clean, relationshipType: 'http-request', type: 'http-request', line: c.line, sourceLine: c.line,
        evidence: `${c.method} ${clean} matches ${server.method} ${server.route} (${server.file}:${server.line})`,
        resolutionMethod: clean === server.route ? 'exact route match' : 'route prefix match',
        confidence: clean === server.route && !c.dynamic ? 'verified' : 'inferred',
        resolutionStatus: clean === server.route && !c.dynamic ? 'verified' : 'inferred', names: [] });
    }
  }

  // Call graph: resolve callee via local symbols or import bindings.
  const symbolIndex = new Map(); // name -> [symbols]
  for (const f of files) for (const s of f.symbols) {
    if (!symbolIndex.has(s.name)) symbolIndex.set(s.name, []);
    symbolIndex.get(s.name).push(s);
  }
  const callGraph = [];
  for (const f of files) {
    const bindings = importBindings.get(f.path) || new Map();
    for (const call of f.calls) {
      let target = null; let status = 'unresolved'; let method = 'no symbol or import binding found';
      const binding = bindings.get(call.callee) || (call.object ? bindings.get(call.object) : null);
      if (binding) {
        const candidates = (symbolIndex.get(binding.imported === 'default' ? call.callee : binding.imported) || [])
          .filter((s) => s.file === binding.targetFile);
        target = candidates[0] || (symbolIndex.get(call.callee) || []).find((s) => s.file === binding.targetFile) || null;
        status = target ? 'verified' : 'inferred';
        method = target ? 'import binding + symbol table' : 'import binding resolves to file, symbol not extracted';
        callGraph.push({ caller: call.caller, callerFile: f.path, callee: call.callee,
          calleeFile: binding.targetFile, calleeLine: target?.startLine || null, line: call.line,
          object: call.object, confidence: status, resolutionStatus: status, resolutionMethod: method });
        continue;
      }
      const local = (symbolIndex.get(call.callee) || []).filter((s) => s.file === f.path);
      if (local.length) {
        callGraph.push({ caller: call.caller, callerFile: f.path, callee: call.callee, calleeFile: f.path,
          calleeLine: local[0].startLine, line: call.line, object: call.object,
          confidence: 'verified', resolutionStatus: 'verified', resolutionMethod: 'same-file symbol table' });
      } else if (call.caller !== call.callee) {
        callGraph.push({ caller: call.caller, callerFile: f.path, callee: call.callee, calleeFile: null,
          calleeLine: null, line: call.line, object: call.object,
          confidence: 'unresolved', resolutionStatus: 'unresolved', resolutionMethod: method });
      }
    }
  }

  const { frameworks, dependencies: packageDeps } = detectFrameworks(kept);
  const entryPoints = files.filter((f) => f.type === 'entry').map((f) => f.path);
  const folders = new Set(files.map((f) => f.path.split('/').slice(0, -1).join('/')).filter(Boolean));
  const primaryLanguage = Object.entries(languageLines).sort((a, b) => b[1] - a[1])[0]?.[0] || 'Unknown';
  const setup = buildSetupGuide(kept, frameworks);
  const docs = files.filter((f) => extOf(f.path) === '.md').map((f) => f.path);
  const flows = detectFlows(files, dependencies, endpoints, callGraph);

  const coverage = {
    parserSupport: Object.fromEntries(Object.entries(COVERAGE)),
    filesParsed: files.filter((f) => f.parseStatus !== 'failed' && f.parser !== 'none').length,
    filesNotParsed: files.filter((f) => f.parser === 'none').length,
    filesParseFailed: ingestion.failedParse,
    unresolvedImports: unresolved.length,
    verifiedDependencies: dependencies.filter((d) => d.confidence === 'verified').length,
    inferredDependencies: dependencies.filter((d) => d.confidence === 'inferred').length,
    externalDependencies: externalDeps.length,
    unsupportedFileTypes: [...new Set(files.filter((f) => f.parser === 'none').map((f) => extOf(f.path) || '(none)'))],
    excludedByPolicy: ingestion.excludedPolicy + ingestion.binary + ingestion.generatedVendor,
    definitions: {
      discovered: 'Entries seen in the repo tree / ZIP before any filtering.',
      analysed: 'Files fetched and run through the analysis pipeline.',
      excludedPolicy: 'Files RepoLens refuses by policy (e.g. .env values).',
      binary: 'Binary files (images, archives, compiled output).',
      generatedVendor: 'Dependencies/build/vendor/lockfiles/minified files.',
      skippedLimits: 'Eligible files not processed because a configured limit was hit.',
      failedDownload: 'Files listed but not successfully fetched.',
      failedParse: 'Analysed files whose parser reported errors (subset of analysed).',
      verified: 'Syntactic relationship parsed and resolved to a real file.',
      inferred: 'Plausible relationship that could not be conclusively resolved; labelled, never shown as verified.',
      unresolved: 'Reference exists but its target cannot be determined statically.',
    },
  };

  return {
    name: meta.name || 'Imported project', owner: meta.owner || null, branch: meta.branch || null,
    commit: meta.commit || null, description: meta.description || null, visibility: meta.visibility || null,
    repoUrl: meta.repoUrl || null, source: meta.source || 'upload',
    primaryLanguage, languages, languageLines, languageMeasure: 'file count (languages) and source lines (languageLines); primary language by lines',
    frameworks, packageDependencies: packageDeps,
    totalFiles: files.length, totalFolders: folders.size, totalLines: ingestion.totalLines,
    entryPoints, endpoints, dependencies, externalDependencies: externalDeps, unresolvedImports: unresolved,
    callGraph, flows, docs, setup, excluded, truncated: partial, ingestion, coverage,
    limits: config.publicLimits(), files,
  };
}

/** Evidence-based flows: chains over verified/inferred dependency + endpoint + call edges. */
function detectFlows(files, dependencies, endpoints, callGraph) {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const flows = [];
  const chainFrom = (startFile, maxSteps = 7) => {
    const steps = []; const seen = new Set(); let cur = startFile;
    while (cur && !seen.has(cur) && steps.length < maxSteps) {
      seen.add(cur);
      const f = byPath.get(cur);
      const edge = dependencies.find((d) => d.source === cur && !seen.has(d.target) &&
        ['api', 'service', 'model', 'module', 'frontend', 'entry'].includes(byPath.get(d.target)?.type));
      steps.push({ file: cur, type: f?.type || 'module', symbol: null, line: edge?.line || 1,
        relationship: edge ? edge.relationshipType : 'end of static chain',
        confidence: edge ? edge.confidence : 'verified', evidence: edge?.evidence || null });
      cur = edge?.target || null;
    }
    return steps;
  };
  const serverEndpoints = endpoints.filter((e) => e.kind === 'server');
  const authEndpoints = serverEndpoints.filter((e) => /auth|login|register|signup|session|token/i.test(e.route + ' ' + (e.handler || '')));
  const mkFlow = (id, label, eps) => {
    if (!eps.length) return;
    const ep = eps[0];
    const client = endpoints.find((e) => e.kind === 'client' && String(e.route).includes(ep.route.split(':')[0]));
    const steps = [];
    if (client) steps.push({ file: client.file, type: 'frontend', symbol: null, line: client.line,
      relationship: 'http-request', confidence: 'inferred', evidence: client.evidence || `${client.method} ${client.route}` });
    steps.push({ file: ep.file, type: 'api', symbol: ep.handler, line: ep.line,
      relationship: `${ep.method} ${ep.route}`, confidence: ep.evidenceStatus || 'verified', evidence: ep.evidence || null });
    for (const s of chainFrom(ep.file).slice(1)) steps.push(s);
    if (steps.length >= 2) flows.push({ id, label, steps,
      note: 'Statically analysed code path from imports/endpoints/calls — not a runtime trace. Inferred steps are labelled.' });
  };
  mkFlow('auth', 'Authentication flow', authEndpoints);
  mkFlow('api', 'API request flow', serverEndpoints.filter((e) => !authEndpoints.includes(e)));
  // Database flow: service/model chain reaching a model file.
  const modelFiles = files.filter((f) => f.type === 'model');
  if (modelFiles.length) {
    const importer = dependencies.find((d) => d.target === modelFiles[0].path);
    if (importer) {
      const steps = chainFrom(importer.source);
      if (steps.length >= 2) flows.push({ id: 'database', label: 'Database interaction', steps,
        note: 'Statically analysed code path — not a runtime trace.' });
    }
  }
  for (const [id, label, re] of [['upload', 'File upload flow', /upload|multer|multipart/i],
    ['payment', 'Payment flow', /payment|stripe|razorpay|checkout/i]]) {
    const eps = serverEndpoints.filter((e) => re.test(e.route + ' ' + e.file));
    mkFlow(id, label, eps);
  }
  return flows;
}

// ---------- Search ----------
function searchProject(analysis, query, filters = {}) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const results = [];
  const okFile = (f) => (!filters.language || f.language === filters.language) &&
    (!filters.extension || extOf(f.path) === filters.extension) &&
    (!filters.directory || f.path.startsWith(filters.directory));
  for (const f of analysis.files) {
    if (!okFile(f)) continue;
    if (f.path.toLowerCase().includes(q)) results.push({ kind: 'file', category: 'file', file: f.path, line: 1, text: f.path, symbol: null });
    for (const s of f.symbols) {
      if (s.name.toLowerCase().includes(q) && (!filters.symbolType || s.type === filters.symbolType)) {
        results.push({ kind: s.type, category: 'symbol', file: f.path, line: s.startLine, text: `${s.type} ${s.name}`, symbol: s.name });
      }
    }
    for (const imp of f.imports) {
      if (imp.specifier.toLowerCase().includes(q)) results.push({ kind: 'import', category: 'dependency', file: f.path, line: imp.line, text: imp.evidence || imp.specifier, symbol: null });
    }
    f.content.split('\n').forEach((line, i) => {
      if (results.length < 300 && line.toLowerCase().includes(q)) {
        results.push({ kind: extOf(f.path) === '.md' ? 'documentation' : 'text', category: extOf(f.path) === '.md' ? 'documentation' : 'text',
          file: f.path, line: i + 1, text: maskSecrets(line.trim()).slice(0, 180), symbol: null });
      }
    });
  }
  for (const e of analysis.endpoints) {
    if ((e.method + ' ' + e.route).toLowerCase().includes(q)) {
      results.push({ kind: 'endpoint', category: 'endpoint', file: e.file, line: e.line, text: `${e.method} ${e.route}`, symbol: e.handler });
    }
  }
  return results.slice(0, 300);
}

// ---------- Impact ----------
function impactOf(analysis, path) {
  const directImports = analysis.dependencies.filter((d) => d.source === path);
  const directImporters = analysis.dependencies.filter((d) => d.target === path);
  const seen = new Set([path]); const queue = [{ file: path, depth: 0 }]; const transitive = [];
  while (queue.length) {
    const { file: cur, depth } = queue.shift();
    for (const d of analysis.dependencies.filter((x) => x.target === cur)) {
      if (!seen.has(d.source)) { seen.add(d.source); transitive.push({ file: d.source, depth: depth + 1, via: cur, confidence: d.confidence }); queue.push({ file: d.source, depth: depth + 1 }); }
    }
  }
  const blast = transitive.map((t) => t.file);
  const file = analysis.files.find((f) => f.path === path);
  const base = baseOf(path).replace(/\.[a-z]+$/i, '').toLowerCase();
  const relatedTests = analysis.files.filter((f) => f.type === 'test' &&
    (f.path.toLowerCase().includes(base) || analysis.dependencies.some((d) => d.source === f.path && (d.target === path || blast.includes(d.target))))).map((f) => f.path);
  const relatedEndpoints = analysis.endpoints.filter((e) => e.file === path || blast.includes(e.file));
  const relatedSymbols = (file?.symbols || []).map((s) => ({ name: s.name, type: s.type, line: s.startLine }));
  const unresolved = (analysis.unresolvedImports || []).filter((d) => d.source === path);
  const checklist = [
    { item: `Review ${directImporters.length} direct importer(s) of ${path}`, why: 'They consume its exports directly (verified/inferred edges listed).' },
    ...transitive.slice(0, 8).map((t) => ({ item: `Check downstream file ${t.file}`, why: `Transitively depends on ${path} via ${t.via} (depth ${t.depth}, ${t.confidence}).` })),
    ...(relatedEndpoints.length ? [{ item: `Verify API compatibility for ${relatedEndpoints.map((e) => e.method + ' ' + e.route).join(', ')}`, why: 'Endpoints are defined in or downstream of this file.' }] : []),
    ...(relatedTests.length ? relatedTests.map((t) => ({ item: `Run related test ${t}`, why: 'Test file references this module or its dependents.' }))
      : [{ item: 'No related test detected — consider adding one before changing this file', why: 'No test imports this file or matches its name.' }]),
    { item: 'Verify dynamic/runtime callers manually', why: 'Static analysis cannot see reflection, DI or runtime-generated imports.' },
  ];
  return { file: path, directImports, directImporters, transitive, blastRadius: blast, relatedTests,
    relatedEndpoints, relatedSymbols, unresolved, checklist,
    note: 'Advisory only — RepoLens never modifies the imported repository. Direct edges carry evidence; transitive reach is not guaranteed runtime impact.' };
}

function explainFile(analysis, path, symbolName = null) {
  const f = analysis.files.find((x) => x.path === path);
  if (!f) return null;
  const imports = analysis.dependencies.filter((d) => d.source === path);
  const importers = analysis.dependencies.filter((d) => d.target === path);
  const sym = symbolName ? f.symbols.find((s) => s.name === symbolName) : null;
  if (symbolName && !sym) return { file: path, error: `Symbol ${symbolName} was not extracted from this file.` };
  const callers = sym ? analysis.callGraph.filter((c) => c.callee === sym.name && c.calleeFile === path) : [];
  const callees = sym ? analysis.callGraph.filter((c) => c.caller === sym.name && c.callerFile === path) : [];
  const summary = sym
    ? `${sym.type} ${sym.name} is defined in ${path} at lines ${sym.startLine}–${sym.endLine}` +
      `${sym.parent ? ` inside ${sym.parent}` : ''}${sym.params?.length ? `, taking (${sym.params.join(', ')})` : ''}. ` +
      (callers.length ? `Callers found: ${callers.map((c) => `${c.caller} (${c.callerFile}:${c.line}, ${c.confidence})`).join(', ')}. ` : 'No static callers were resolved. ') +
      (callees.length ? `It calls: ${callees.map((c) => c.callee).join(', ')}.` : '')
    : `${path} is a ${f.type} file written in ${f.language} (${f.lines} lines, parser: ${f.parserCoverage}). ` +
      (f.symbols.length ? `It defines ${f.symbols.map((s) => `${s.type} ${s.name} (lines ${s.startLine}–${s.endLine})`).join(', ')}. ` : 'No functions/classes were extracted. ') +
      (imports.length ? `It depends on ${imports.map((d) => `${d.target} (${d.confidence}, line ${d.line})`).join(', ')}. ` : 'It has no resolved internal imports. ') +
      (importers.length ? `It is used by ${importers.map((d) => d.source).join(', ')}.` : 'No other analysed file imports it.');
  return { file: path, type: f.type, language: f.language, lines: f.lines, summary,
    symbols: f.symbols, symbol: sym, callers, callees, imports, importers,
    externalImports: (analysis.externalDependencies || []).filter((d) => d.source === path),
    parseStatus: f.parseStatus, parseErrors: f.parseErrors, parseWarnings: f.parseWarnings,
    confidence: 'verified from static analysis (inferred edges labelled)' };
}

// ---------- Retrieval (BM25 over language-aware chunks) ----------
function chunkProject(analysis) {
  if (analysis._chunks) return analysis._chunks;
  const chunks = [];
  for (const f of analysis.files) {
    const lines = f.content.split('\n');
    const spans = f.symbols.length
      ? f.symbols.map((s) => ({ start: s.startLine, end: Math.min(s.endLine, lines.length), symbol: s.name, kind: s.type }))
      : [{ start: 1, end: Math.min(lines.length, 120), symbol: null, kind: extOf(f.path) === '.md' ? 'documentation' : 'module' }];
    for (const span of spans) {
      const text = lines.slice(span.start - 1, span.end).join('\n');
      if (text.trim()) chunks.push({ file: f.path, startLine: span.start, endLine: span.end,
        symbol: span.symbol, kind: span.kind, text: maskSecrets(text).slice(0, 4000) });
    }
    // Import/header chunk so questions about wiring retrieve the top of file.
    chunks.push({ file: f.path, startLine: 1, endLine: Math.min(30, lines.length), symbol: null,
      kind: 'module-header', text: maskSecrets(lines.slice(0, 30).join('\n')) });
  }
  analysis._chunks = chunks;
  return chunks;
}
const STOP = new Set(['the', 'is', 'are', 'where', 'what', 'how', 'does', 'do', 'in', 'of', 'to', 'a', 'an', 'this', 'that', 'which', 'file', 'files', 'explain', 'show', 'me', 'module', 'work', 'works', 'implemented', 'implementation', 'please', 'tell']);
function termsOf(q) {
  return String(q).toLowerCase().replace(/[^a-z0-9_ ]/g, ' ').split(/\s+/)
    .filter((t) => t.length > 2 && !STOP.has(t))
    .flatMap((t) => t.length > 8 ? [t, t.slice(0, 7)] : [t]);
}
function retrieve(analysis, question, limit = 6) {
  const chunks = chunkProject(analysis);
  const terms = [...new Set(termsOf(question))];
  if (!terms.length || !chunks.length) return [];
  const docs = chunks.map((c) => {
    const words = (c.file + ' ' + (c.symbol || '') + ' ' + c.text).toLowerCase().split(/[^a-z0-9_]+/).filter(Boolean);
    const tf = new Map(); for (const w of words) tf.set(w, (tf.get(w) || 0) + 1);
    return { chunk: c, tf, len: words.length };
  });
  const avgLen = docs.reduce((n, d) => n + d.len, 0) / docs.length;
  const df = new Map();
  for (const t of terms) df.set(t, docs.filter((d) => [...d.tf.keys()].some((w) => w.includes(t))).length);
  const scored = docs.map((d) => {
    let score = 0;
    for (const t of terms) {
      let tf = 0;
      for (const [w, n] of d.tf) if (w === t || w.includes(t)) tf += n;
      if (!tf) continue;
      const idf = Math.log(1 + (docs.length - (df.get(t) || 0) + 0.5) / ((df.get(t) || 0) + 0.5));
      score += idf * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * d.len / avgLen));
    }
    if (d.chunk.symbol && terms.some((t) => d.chunk.symbol.toLowerCase().includes(t))) score += 2;
    return { ...d.chunk, score };
  }).filter((c) => c.score > 0).sort((a, b) => b.score - a.score);
  // Connected context: pull dependency neighbours of top hits.
  const deduped = []; const seenChunk = new Set();
  for (const c of scored) { const k = c.file + ':' + c.startLine + ':' + c.endLine; if (!seenChunk.has(k)) { seenChunk.add(k); deduped.push(c); } }
  const top = deduped.slice(0, limit);
  const seen = new Set(top.map((c) => c.file + ':' + c.startLine));
  for (const hit of [...top]) {
    for (const dep of analysis.dependencies.filter((d) => d.source === hit.file || d.target === hit.file).slice(0, 2)) {
      const other = dep.source === hit.file ? dep.target : dep.source;
      const neighbour = deduped.find((c) => c.file === other && !seen.has(c.file + ':' + c.startLine));
      if (neighbour && top.length < limit + 3) { top.push({ ...neighbour, connectedVia: dep.evidence }); seen.add(neighbour.file + ':' + neighbour.startLine); }
    }
  }
  return top.map((c) => ({ file: c.file, line: c.startLine, endLine: c.endLine, symbol: c.symbol,
    kind: c.kind, score: Number(c.score.toFixed(3)), connectedVia: c.connectedVia || null,
    text: c.text.split('\n').find((l) => terms.some((t) => l.toLowerCase().includes(t)))?.trim().slice(0, 200) || c.text.split('\n')[0].trim().slice(0, 200),
    chunkText: c.text }));
}
function validateCitations(analysis, citations) {
  return citations.filter((c) => {
    const f = analysis.files.find((x) => x.path === c.file);
    return f && c.line >= 1 && c.line <= Math.max(f.lines, 1) && (!c.endLine || (c.endLine >= c.line && c.endLine <= Math.max(f.lines, 1)));
  });
}
function askDeterministic(analysis, question) {
  const hits = validateCitations(analysis, retrieve(analysis, question));
  if (!hits.length) {
    return { answer: "I couldn't verify this from the indexed repository content. No indexed file, symbol or endpoint matched your question, so I will not invent an answer. Try naming a feature, file or function that exists in this repo.",
      citations: [], confidence: 'insufficient evidence' };
  }
  const byFile = [...new Set(hits.map((h) => h.file))];
  return {
    answer: `Based on the indexed repository, the most relevant evidence is in ${byFile.join(', ')}. ` +
      hits.slice(0, 4).map((h) => `In ${h.file} (lines ${h.line}–${h.endLine || h.line}${h.symbol ? `, ${h.symbol}` : ''}): "${h.text}"`).join(' ') +
      ' Open the cited lines to see the full implementation in context.',
    citations: hits.map((h) => ({ file: h.file, line: h.line, endLine: h.endLine, symbol: h.symbol, text: h.text })),
    confidence: 'BM25 retrieval over symbol chunks; deterministic summary (no AI key configured)',
  };
}

function documentationReport(analysis, query = '') {
  const warnings = [];
  const fileSet = new Set(analysis.files.map((f) => f.path));
  for (const docPath of analysis.docs) {
    const doc = analysis.files.find((f) => f.path === docPath);
    for (const ref of doc.content.match(/`((?:src|backend|frontend|docs|tests?|public|demo)\/[\w./-]+)`/g) || []) {
      const p = ref.replace(/`/g, '');
      if (!fileSet.has(p)) warnings.push({ doc: docPath, issue: `References \`${p}\` which was not found in the analysed files (may be outdated, or excluded by limits).` });
    }
    for (const ref of doc.content.match(/npm run ([\w:-]+)/g) || []) {
      const name = ref.replace('npm run ', '');
      if (analysis.setup.scripts && Object.keys(analysis.setup.scripts).length && !(name in analysis.setup.scripts)) {
        warnings.push({ doc: docPath, issue: `Documents \`npm run ${name}\` but package.json has no such script.` });
      }
    }
  }
  const q = String(query).toLowerCase();
  const matches = q ? analysis.files.filter((f) => extOf(f.path) === '.md')
    .flatMap((f) => f.content.split('\n').map((line, i) => ({ file: f.path, line: i + 1, text: line.trim().slice(0, 180) }))
      .filter((r) => r.text.toLowerCase().includes(q))).slice(0, 100) : [];
  return { docs: analysis.docs, warnings, matches };
}

function generatedMarkdown(analysis) {
  const lines = [
    `# ${analysis.name} — generated by RepoLens`, '',
    `> Generated documentation on ${new Date().toISOString().slice(0, 10)}` +
      `${analysis.commit ? ` from commit ${analysis.commit}` : ''}. Verify against the source repository.`, '',
    `Primary language: ${analysis.primaryLanguage} (by source lines). Files analysed: ${analysis.totalFiles} ` +
      `of ${analysis.ingestion.discovered} discovered (${analysis.ingestion.status}). ` +
      `Frameworks detected: ${analysis.frameworks.join(', ') || 'none detected'}.`, '',
    '## Entry points', ...(analysis.entryPoints.length ? analysis.entryPoints.map((e) => `- \`${e}\``) : ['- None detected']),
    '', '## API endpoints',
    ...(analysis.endpoints.length ? analysis.endpoints.map((e) => `- ${e.method} ${e.route} — \`${e.file}:${e.line}\` (${e.framework || 'detected'}, ${e.evidenceStatus || 'verified'})`) : ['- None detected']),
    '', '## Dependencies (verified/inferred)',
    ...analysis.dependencies.slice(0, 60).map((d) => `- \`${d.source}:${d.line}\` → \`${d.target}\` (${d.confidence}; ${d.evidence})`),
    '', '## Setup',
    ...analysis.setup.steps.map((s, i) => `${i + 1}. **${s.title}** — ${s.detail} [${s.kind}]`),
    '', '## Important files',
    ...analysis.files.filter((f) => ['entry', 'api', 'service', 'model', 'config'].includes(f.type)).slice(0, 30)
      .map((f) => `- \`${f.path}\` (${f.type}, ${f.lines} lines)`),
  ];
  return lines.join('\n');
}

module.exports = {
  analyzeProject, searchProject, impactOf, explainFile, retrieve, askDeterministic,
  documentationReport, generatedMarkdown, chunkProject, validateCitations, detectFlows,
  isExcluded, isEnvFile, MAX_FILES, MAX_FILE_BYTES,
  extractSymbols: (p, c) => parseFile(p, c).symbols.map((s) => ({ ...s, line: s.startLine })),
  extractImports: (p, c) => parseFile(p, c).imports,
  resolveImport: (from, spec, fileSet) => resolveImport(from, spec, fileSet, { language: languageOf(from) }).target,
};
