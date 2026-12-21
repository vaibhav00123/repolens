'use strict';
const { baseOf, extOf } = require('../utils/text');
function componentType(path, symbols = []) {
  const p = path.toLowerCase();
  if (/(^|\/)(test|tests|__tests__|spec|fixtures?)\//.test(p) || /\.(test|spec)\./.test(p)) return 'test';
  if (p.endsWith('.md')) return 'docs';
  if (/(package\.json|requirements\.txt|pyproject\.toml|pom\.xml|build\.gradle|dockerfile|docker-compose|\.env\.example|tsconfig|config)/.test(p)) return 'config';
  if (/\/(routes?|controllers?|api)\//.test(p) || p.includes('router') || /controller\./.test(p)) return 'api';
  if (/\/services?\//.test(p) || /service\./.test(p)) return 'service';
  if (/\/models?\//.test(p) || /model\./.test(p) || p.includes('schema') || /repository\./.test(p)) return 'model';
  if (/(^|\/)(frontend|client|components?|pages|views)\//.test(p) || /\.(html|css|jsx|tsx)$/.test(p)) return 'frontend';
  if (/(^|\/)(index|main|app|server)\.[a-z]+$/.test(p)) return 'entry';
  if (/(^|\/)(utils?|helpers?|lib)\//.test(p)) return 'utility';
  if (symbols.some((s) => s.type === 'class')) return 'module';
  return 'module';
}
const KNOWN = { express: 'Express', fastify: 'Fastify', hono: 'Hono', '@nestjs/core': 'NestJS', react: 'React', next: 'Next.js', vue: 'Vue', '@angular/core': 'Angular', fastapi: 'FastAPI', flask: 'Flask', django: 'Django', mongoose: 'Mongoose', prisma: 'Prisma', '@prisma/client': 'Prisma', pg: 'PostgreSQL (pg)', mysql2: 'MySQL', redis: 'Redis', jsonwebtoken: 'JWT', bcrypt: 'bcrypt', dotenv: 'dotenv', cytoscape: 'Cytoscape.js', typescript: 'TypeScript' };
function detectFrameworks(files) {
  const found = new Set(); const deps = {};
  for (const f of files) {
    if (baseOf(f.path) === 'package.json') {
      try { const pkg = JSON.parse(f.content); Object.assign(deps, pkg.dependencies || {}, pkg.devDependencies || {}); } catch { /* noted in parse warnings */ }
    }
    if (baseOf(f.path) === 'requirements.txt') f.content.split('\n').forEach((l) => { const n = l.trim().split(/[=<>~ \[]/)[0]; if (n && !n.startsWith('#')) deps[n.toLowerCase()] = ''; });
    if (baseOf(f.path) === 'pyproject.toml') { for (const k of Object.keys(KNOWN)) if (f.content.toLowerCase().includes(k)) deps[k] = ''; }
    if (baseOf(f.path) === 'pom.xml' && /spring-boot/i.test(f.content)) found.add('Spring Boot');
  }
  for (const [dep, label] of Object.entries(KNOWN)) if (dep in deps) found.add(label);
  return { frameworks: [...found].sort(), dependencies: Object.keys(deps).sort() };
}
function packageManagerOf(files) {
  const names = files.map((f) => baseOf(f.path));
  if (names.includes('pnpm-lock.yaml')) return 'pnpm';
  if (names.includes('yarn.lock')) return 'yarn';
  if (names.includes('package-lock.json')) return 'npm';
  if (names.includes('package.json')) return 'npm (assumed, no lockfile found)';
  if (names.includes('poetry.lock')) return 'poetry';
  if (names.includes('requirements.txt')) return 'pip';
  if (names.includes('pom.xml')) return 'maven';
  if (names.includes('build.gradle') || names.includes('build.gradle.kts')) return 'gradle';
  return null;
}
function buildSetupGuide(files, frameworks) {
  const detected = []; const inferred = []; const envNames = []; let scripts = {}; let engines = null;
  for (const f of files) {
    if (baseOf(f.path) === '.env.example') f.content.split('\n').forEach((l) => { const m = l.match(/^\s*([A-Z][A-Z0-9_]*)\s*=/); if (m && !envNames.includes(m[1])) envNames.push(m[1]); });
    if (baseOf(f.path) === 'package.json') { try { const pkg = JSON.parse(f.content); scripts = pkg.scripts || {}; engines = pkg.engines || null; } catch { scripts = {}; } }
  }
  const has = (n) => files.some((f) => baseOf(f.path) === n);
  const pm = packageManagerOf(files);
  const run = pm && pm.startsWith('pnpm') ? 'pnpm' : pm && pm.startsWith('yarn') ? 'yarn' : 'npm';
  if (has('package.json')) {
    detected.push({ title: 'Runtime', detail: `Node.js${engines?.node ? ' ' + engines.node + ' (from package.json engines)' : ' (version not declared)'}`, source: 'package.json' });
    detected.push({ title: 'Install dependencies', detail: `${run} install`, source: pm || 'package.json' });
    if (scripts.dev) detected.push({ title: 'Development server', detail: `${run} run dev  (${scripts.dev})`, source: 'package.json scripts.dev' });
    if (scripts.start) detected.push({ title: 'Start', detail: `${run} start  (${scripts.start})`, source: 'package.json scripts.start' });
    if (scripts.build) detected.push({ title: 'Build', detail: `${run} run build  (${scripts.build})`, source: 'package.json scripts.build' });
    if (scripts.test) detected.push({ title: 'Test', detail: `${run} test  (${scripts.test})`, source: 'package.json scripts.test' });
  }
  if (has('requirements.txt')) {
    detected.push({ title: 'Install Python dependencies', detail: 'pip install -r requirements.txt', source: 'requirements.txt' });
    inferred.push({ title: 'Start the app', detail: 'Entry point not declared in a manifest — verify from README/entry file. Commands are detected, not executed by RepoLens.', source: 'inference' });
  }
  if (has('pyproject.toml')) detected.push({ title: 'Python project file', detail: 'pyproject.toml present; use its build system/tool section for install commands.', source: 'pyproject.toml' });
  if (has('pom.xml')) {
    detected.push({ title: 'Build with Maven', detail: 'mvn package', source: 'pom.xml' });
    inferred.push({ title: 'Run', detail: 'Verify main class / spring-boot plugin in pom.xml manually.', source: 'inference' });
  }
  if (has('build.gradle') || has('build.gradle.kts')) detected.push({ title: 'Build with Gradle', detail: './gradlew build', source: 'build.gradle' });
  if (has('Dockerfile')) detected.push({ title: 'Docker', detail: 'Dockerfile present — see it for container build/run commands.', source: 'Dockerfile' });
  if (has('docker-compose.yml') || has('docker-compose.yaml')) detected.push({ title: 'Docker Compose services', detail: 'docker compose up (services defined in compose file)', source: 'docker-compose' });
  if (envNames.length) detected.push({ title: 'Environment variables (names only)', detail: envNames.join(', ') + ' — copy .env.example to .env and set values yourself; RepoLens never reads values.', source: '.env.example' });
  const migrations = files.filter((f) => /(^|\/)(migrations?|alembic|prisma\/migrations)\//.test(f.path)).map((f) => f.path);
  if (migrations.length) detected.push({ title: 'Database migrations', detail: `${migrations.length} migration file(s) detected, e.g. ${migrations[0]}. Run them with your ORM's migration command.`, source: 'migrations directory' });
  const ci = files.filter((f) => f.path.startsWith('.github/workflows/')).map((f) => f.path);
  if (ci.length) detected.push({ title: 'CI configuration', detail: ci.join(', '), source: '.github/workflows' });
  if (!detected.length) inferred.push({ title: 'Manual verification needed', detail: 'No package.json, requirements.txt, pyproject.toml, pom.xml or gradle file found; setup could not be verified from configuration.', source: 'inference' });
  const steps = [...detected.map((s) => ({ ...s, kind: 'detected', verified: true })),
    ...inferred.map((s) => ({ ...s, kind: 'inferred', verified: false }))];
  return { steps, detected, inferred, tested: [], envNames, scripts, packageManager: pm, frameworks,
    note: 'Detected = found in repo configuration. Inferred = suggested from structure. Tested = actually executed by RepoLens (none — imported scripts are never executed).' };
}
module.exports = { componentType, detectFrameworks, buildSetupGuide, packageManagerOf };
