'use strict';
/** Reproducible benchmarks: small demo, benchmark fixture, large synthetic,
 * multi-language, malformed. Prints measured numbers only. */
const fs = require('node:fs');
const path = require('node:path');
const { analyzeProject, searchProject } = require('../src/analyzer');
function readDir(dir, prefix = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...readDir(path.join(dir, e.name), rel));
    else out.push({ path: rel, content: fs.readFileSync(path.join(dir, e.name), 'utf8') });
  }
  return out;
}
function synthetic(n) {
  const files = [];
  for (let i = 0; i < n; i++) {
    files.push({ path: `src/mod${i}.js`, content:
      (i ? `const { f${i - 1} } = require('./mod${i - 1}');\n` : '') +
      `function f${i}(x) { return ${i ? `f${i - 1}(x) + 1` : 'x'}; }\nmodule.exports = { f${i} };\n` });
  }
  return files;
}
function run(label, files) {
  const memBefore = process.memoryUsage().heapUsed;
  const t0 = Date.now();
  const a = analyzeProject(files, { name: label });
  const analysisMs = Date.now() - t0;
  const t1 = Date.now();
  const results = searchProject(a, 'function');
  const searchMs = Date.now() - t1;
  console.log(JSON.stringify({
    label, discovered: a.ingestion.discovered, analysed: a.ingestion.analysed,
    status: a.ingestion.status, reconciles: a.ingestion.reconciles,
    symbols: a.files.reduce((n, f) => n + f.symbols.length, 0),
    verifiedEdges: a.coverage.verifiedDependencies, inferredEdges: a.coverage.inferredDependencies,
    unresolvedImports: a.coverage.unresolvedImports, endpoints: a.endpoints.length,
    analysisMs, searchMs, searchResults: results.length,
    heapDeltaMB: Number(((process.memoryUsage().heapUsed - memBefore) / 1048576).toFixed(1)),
  }));
}
run('demo-small', readDir(path.join(__dirname, '..', 'demo', 'sample-repo')));
run('benchmark-fixture-multilanguage', readDir(path.join(__dirname, '..', 'tests', 'fixtures', 'benchmark')));
run('synthetic-200', synthetic(200));
run('synthetic-400-at-limit', synthetic(400));
run('synthetic-600-over-limit', synthetic(600));
run('malformed-mix', [
  { path: 'a.ts', content: 'export function broken( {' },
  { path: 'b.py', content: 'def broken(:\n  pass' },
  { path: 'c.java', content: 'public class C { void m( {' },
  { path: 'ok.js', content: 'function ok() { return 1; }' },
]);
