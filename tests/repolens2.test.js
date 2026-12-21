'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { analyzeProject, searchProject, impactOf, askDeterministic, explainFile } = require('../src/analyzer');
const { parseFile } = require('../src/analyzer/parserRegistry');
const { resolveImport } = require('../src/analyzer/resolvers/resolve');
const { parseZip } = require('../src/zip');
const { createServer, readDemoFiles } = require('../src/app');

function readFixture(dir, prefix = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...readFixture(path.join(dir, e.name), rel));
    else out.push({ path: rel, content: fs.readFileSync(path.join(dir, e.name), 'utf8') });
  }
  return out;
}
const bench = () => analyzeProject(readFixture(path.join(__dirname, 'fixtures', 'benchmark')), { name: 'benchmark' });

test('AST parser identifies known JS/TS symbols with exact lines', () => {
  const r = parseFile('src/services/authService.ts',
    fs.readFileSync(path.join(__dirname, 'fixtures/benchmark/src/services/authService.ts'), 'utf8'));
  const byName = Object.fromEntries(r.symbols.map((s) => [s.name, s]));
  assert.equal(byName.Session.type, 'interface'); assert.equal(byName.Session.startLine, 2);
  assert.equal(byName.authenticateUser.type, 'function');
  assert.equal(byName.authenticateUser.startLine, 3); assert.equal(byName.authenticateUser.endLine, 7);
  assert.equal(byName.authenticateUser.async, true); assert.equal(byName.authenticateUser.exported, true);
  assert.deepEqual(byName.authenticateUser.params, ['email', 'password']);
  assert.equal(byName.refreshSession.startLine, 8); // arrow function
  assert.equal(byName.inner.startLine, 9); // nested function
  assert.equal(byName.AuthService.type, 'class'); assert.equal(byName.AuthService.startLine, 12);
  assert.equal(byName.constructor.parent, 'AuthService');
  assert.equal(byName.login.parent, 'AuthService'); assert.equal(byName.login.type, 'method');
  assert.equal(byName.describe.static, true);
  assert.equal(r.parser, 'typescript-compiler-api');
});

test('dynamic import, barrel re-export and tsconfig alias resolve with evidence', () => {
  const a = bench();
  const edge = (s, t) => a.dependencies.find((d) => d.source === s && d.target === t);
  assert.ok(edge('src/api/client.ts', 'src/services/authService.ts'), 'dynamic import edge');
  assert.ok(edge('src/services/index.ts', 'src/services/authService.ts'), 'barrel re-export edge');
  const alias = edge('src/routes/authRoutes.ts', 'src/services/authService.ts');
  assert.ok(alias && /tsconfig paths alias/.test(alias.resolutionMethod), 'alias resolution');
  assert.equal(alias.line, 2); assert.match(alias.evidence, /@lib\/authService/);
  assert.ok(edge('src/circular/a.ts', 'src/circular/b.ts') && edge('src/circular/b.ts', 'src/circular/a.ts'), 'circular deps');
});

test('Java imports resolve to .java only, never .py (regression)', () => {
  const files = new Set(['com/example/UserService.java', 'com/example/UserService.py', 'python/auth.py']);
  const r = resolveImport('com/example/UserController.java', 'com.example.UserService', files, { language: 'Java' });
  assert.equal(r.target, 'com/example/UserService.java');
  const a = bench();
  assert.ok(a.dependencies.some((d) => d.source.endsWith('UserController.java') && d.target.endsWith('UserService.java')));
  assert.ok(!a.dependencies.some((d) => d.source.endsWith('.java') && d.target.endsWith('.py')));
  const ctrl = a.files.find((f) => f.path.endsWith('UserController.java'));
  assert.ok(ctrl.symbols.some((s) => s.name === 'listUsers' && s.type === 'method' && s.startLine === 7));
  assert.ok(a.endpoints.some((e) => e.method === 'GET' && e.route === '/users' && e.handler === 'listUsers' && e.framework === 'Spring MVC'));
});

test('Python parser: decorators, routes, relative package import', () => {
  const a = bench();
  const app = a.files.find((f) => f.path === 'python/app.py');
  assert.ok(app.symbols.some((s) => s.name === 'login' && s.startLine === 7));
  assert.ok(app.symbols.some((s) => s.name === 'save' && s.type === 'method' && s.parent === 'SessionStore'));
  assert.ok(a.endpoints.some((e) => e.method === 'POST' && e.route === '/login' && e.handler === 'login'));
  assert.ok(a.dependencies.some((d) => d.source === 'python/app.py' && d.target === 'python/services/auth.py' && d.confidence === 'verified'));
});

test('statistics reconcile and parse failure is reported, not fatal', () => {
  const a = bench();
  assert.equal(a.ingestion.discovered, 17);
  assert.equal(a.ingestion.reconciles, true);
  assert.equal(a.ingestion.failedParse, 1); // src/broken.ts
  assert.equal(a.ingestion.status, 'completed-with-warnings');
  const broken = a.files.find((f) => f.path === 'src/broken.ts');
  assert.equal(broken.parseStatus, 'failed'); assert.ok(broken.parseErrors.length > 0);
});

test('call graph resolves cross-file calls; citations open right lines', () => {
  const a = bench();
  const call = a.callGraph.find((c) => c.caller === 'authenticateUser' && c.callee === 'findUser');
  assert.equal(call.calleeFile, 'src/models/userModel.ts'); assert.equal(call.calleeLine, 2);
  assert.equal(call.confidence, 'verified');
  const ask = askDeterministic(a, 'Where is authenticateUser defined?');
  assert.equal(ask.citations[0].file, 'src/services/authService.ts');
  assert.equal(ask.citations[0].line, 3); assert.equal(ask.citations[0].endLine, 7);
  const src = fs.readFileSync(path.join(__dirname, 'fixtures/benchmark/src/services/authService.ts'), 'utf8').split('\n');
  assert.match(src[ask.citations[0].line - 1], /authenticateUser/);
  const bad = askDeterministic(a, 'How does the quantum teleportation module work?');
  assert.match(bad.answer, /couldn't verify this from the indexed repository content/);
});

test('flows are evidence chains with clickable lines', () => {
  const a = bench();
  const auth = a.flows.find((f) => f.id === 'auth');
  assert.ok(auth && auth.steps.length >= 3);
  assert.ok(auth.steps.every((s) => s.file && s.line >= 1 && s.confidence));
  assert.match(auth.note, /not a runtime trace/);
});

test('search filters and impact checklist carry reasons', () => {
  const a = bench();
  const res = searchProject(a, 'authenticateUser', { language: 'TypeScript' });
  assert.ok(res.length && res.every((r) => r.file.endsWith('.ts') || r.file.endsWith('.tsx')));
  const impact = impactOf(a, 'src/models/userModel.ts');
  assert.ok(impact.blastRadius.includes('src/services/authService.ts'));
  assert.ok(impact.checklist.every((c) => c.item && c.why));
  const ex = explainFile(a, 'src/services/authService.ts', 'authenticateUser');
  assert.match(ex.summary, /lines 3–7/);
  assert.ok(ex.callers.some((c) => c.callerFile === 'src/routes/authRoutes.ts'));
});

function makeZip(entries) {
  const locals = []; const centrals = []; let offset = 0;
  for (const [name, content, attrs] of entries) {
    const nameBuf = Buffer.from(name); const data = Buffer.from(content);
    const compressed = zlib.deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, compressed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10); central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBuf.length, 28);
    if (attrs) central.writeUInt32LE(attrs, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + compressed.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, eocd]);
}

test('ZIP security: duplicates, symlinks, total decompressed cap', () => {
  const dup = parseZip(makeZip([['a.js', 'x'], ['a.js', 'y']]));
  assert.equal(dup.files.length, 1);
  assert.ok(dup.rejected.some((r) => /duplicate/.test(r.reason)));
  const link = parseZip(makeZip([['link.js', '/etc/passwd', (0o120777 << 16) >>> 0], ['ok.js', 'x']]));
  assert.deepEqual(link.files.map((f) => f.path), ['ok.js']);
  assert.ok(link.rejected.some((r) => /symlink/.test(r.reason)));
  const bomb = parseZip(makeZip([['big.txt', 'a'.repeat(5000)], ['big2.txt', 'b'.repeat(5000)]]),
    { maxZipDecompressedBytes: 6000, maxZipEntryBytes: 100000 });
  assert.ok(bomb.rejected.some((r) => /decompressed/.test(r.reason)));
});

test('persistence: import survives restart, deletion cleans up, lean APIs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repolens-test-'));
  const start = async () => {
    const server = createServer({ dataDir: dir });
    await new Promise((r) => server.listen(0, r));
    return { server, base: `http://127.0.0.1:${server.address().port}` };
  };
  let { server, base } = await start();
  const demo = await (await fetch(base + '/api/demo', { method: 'POST' })).json();
  assert.ok(demo.id);
  assert.ok(!JSON.stringify(demo.analysis).includes('findUserByEmail(email)'), 'overview must not ship file contents');
  const file = await (await fetch(`${base}/api/projects/${demo.id}/file?path=backend/services/authService.js`)).json();
  assert.match(file.content, /authenticateUser/);
  const arch = await (await fetch(`${base}/api/projects/${demo.id}/architecture?view=files`)).json();
  assert.ok(arch.edges.some((e) => e.source === 'backend/routes/auth.js' && e.target === 'backend/services/authService.js'));
  await new Promise((r) => server.close(r)); server.store.close();

  ({ server, base } = await start()); // restart with same data dir
  const reopened = await (await fetch(`${base}/api/projects/${demo.id}/overview`)).json();
  assert.equal(reopened.analysis.name, 'clinic-booking-demo');
  const ask = await (await fetch(`${base}/api/projects/${demo.id}/ask`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'Where is authentication implemented?' }) })).json();
  assert.ok(ask.citations.length > 0 && ask.conversationId);
  const del = await fetch(`${base}/api/projects/${demo.id}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
  const gone = await fetch(`${base}/api/projects/${demo.id}/overview`);
  assert.equal(gone.status, 404);
  await new Promise((r) => server.close(r)); server.store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('demo fixture still analysed by real engine with reconciling stats', () => {
  const a = analyzeProject(readDemoFiles(), { name: 'demo' });
  assert.equal(a.ingestion.reconciles, true);
  assert.equal(a.ingestion.status, 'full');
  assert.ok(a.dependencies.some((d) => d.source === 'backend/routes/auth.js' &&
    d.target === 'backend/services/authService.js' && d.confidence === 'verified' && d.line === 2));
});
