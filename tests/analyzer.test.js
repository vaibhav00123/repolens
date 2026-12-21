'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const {
  analyzeProject, searchProject, impactOf, askDeterministic, isExcluded, isEnvFile,
} = require('../src/analyzer');
const { parseGithubUrl } = require('../src/github');
const { readDemoFiles } = require('../src/app');

test('GitHub URL validation rejects non-GitHub and malformed URLs', () => {
  assert.deepEqual(parseGithubUrl('https://github.com/vaibhav00123/ai-whatsapp-receptionist'), { owner: 'vaibhav00123', repo: 'ai-whatsapp-receptionist' });
  assert.throws(() => parseGithubUrl('https://evil.example.com/a/b'));
  assert.throws(() => parseGithubUrl('not a url'));
  assert.throws(() => parseGithubUrl('https://github.com/onlyowner'));
});

test('exclusions cover node_modules, binaries and .env values', () => {
  assert.ok(isExcluded('node_modules/express/index.js'));
  assert.ok(isExcluded('assets/logo.png'));
  assert.ok(isEnvFile('.env'));
  assert.ok(!isEnvFile('.env.example'));
});

test('demo project is analysed by the real engine', () => {
  const a = analyzeProject(readDemoFiles(), { name: 'demo' });
  assert.ok(a.totalFiles >= 10);
  assert.ok(a.frameworks.includes('Express'));
  assert.ok(a.entryPoints.includes('backend/server.js'));
  assert.ok(a.endpoints.some((e) => e.method === 'POST' && e.route === '/login'));
  assert.ok(a.setup.envNames.includes('JWT_SECRET'));
  // Verified import edge: routes/auth.js -> services/authService.js
  assert.ok(a.dependencies.some((d) => d.source === 'backend/routes/auth.js' && d.target === 'backend/services/authService.js' && d.confidence === 'verified'));
  // No invented edges: every dependency target exists in the file set.
  const paths = new Set(a.files.map((f) => f.path));
  assert.ok(a.dependencies.every((d) => paths.has(d.source) && paths.has(d.target)));
});

test('.env content is never included in analysis', () => {
  const a = analyzeProject([
    { path: '.env', content: 'SECRET_KEY=should-not-appear' },
    { path: 'index.js', content: 'console.log(1);' },
  ]);
  assert.ok(!JSON.stringify(a).includes('should-not-appear'));
  assert.ok(a.excluded.some((x) => x.path === '.env'));
});

test('search finds symbols and text with line numbers', () => {
  const a = analyzeProject(readDemoFiles());
  const results = searchProject(a, 'authenticateUser');
  assert.ok(results.some((r) => r.file === 'backend/services/authService.js' && r.line > 1));
});

test('impact analysis reports downstream blast radius', () => {
  const a = analyzeProject(readDemoFiles());
  const impact = impactOf(a, 'backend/models/userModel.js');
  assert.ok(impact.blastRadius.includes('backend/services/authService.js'));
  assert.ok(impact.checklist.length >= 2);
});

test('ask returns citations for real questions and refuses invented answers', () => {
  const a = analyzeProject(readDemoFiles());
  const good = askDeterministic(a, 'Where is authentication implemented?');
  assert.ok(good.citations.length > 0);
  const bad = askDeterministic(a, 'How does the quantum blockchain teleportation module work?');
  assert.match(bad.answer, /couldn't verify/);
  assert.equal(bad.citations.length, 0);
});

test('auth flow is detected from evidence', () => {
  const a = analyzeProject(readDemoFiles());
  assert.ok(a.flows.some((f) => f.id === 'auth' && f.steps.length >= 2));
});
