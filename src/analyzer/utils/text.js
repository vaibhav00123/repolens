'use strict';
const LANGUAGES = {
  '.js': 'JavaScript', '.mjs': 'JavaScript', '.cjs': 'JavaScript', '.jsx': 'JavaScript',
  '.ts': 'TypeScript', '.tsx': 'TypeScript', '.py': 'Python', '.java': 'Java',
  '.html': 'HTML', '.css': 'CSS', '.json': 'JSON', '.md': 'Markdown',
  '.yml': 'YAML', '.yaml': 'YAML', '.toml': 'TOML', '.sql': 'SQL', '.sh': 'Shell',
  '.go': 'Go', '.rb': 'Ruby', '.php': 'PHP', '.c': 'C', '.h': 'C', '.cpp': 'C++', '.rs': 'Rust',
};
const BINARY_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.exe', '.dll', '.so', '.class', '.woff', '.woff2', '.ttf', '.mp3', '.mp4', '.lock', '.jar', '.wasm']);
const EXCLUDED_DIRS = ['node_modules/', '.git/', 'dist/', 'build/', 'vendor/', '__pycache__/', '.next/', 'coverage/', 'target/', 'out/', '.venv/', 'venv/'];
const BUILTINS = new Set(['fs', 'path', 'http', 'https', 'crypto', 'os', 'sys', 'util', 'events', 'stream', 'zlib', 'url', 'querystring', 'child_process', 'assert', 'buffer', 'process', 'timers', 'net', 'tls', 'dns', 'readline', 'worker_threads', 'perf_hooks', 'async_hooks', 'cluster', 'dgram', 'inspector', 'module', 'punycode', 'string_decoder', 'tty', 'v8', 'vm']);
function extOf(p) { const m = String(p).toLowerCase().match(/\.[a-z0-9]+$/); return m ? m[0] : ''; }
function baseOf(p) { return String(p).split('/').pop(); }
function languageOf(p) { return LANGUAGES[extOf(p)] || 'Other'; }
function isEnvFile(path) { const b = baseOf(path); return b === '.env' || (b.startsWith('.env.') && b !== '.env.example'); }
/** Returns {category, reason} or null. Categories reconcile in ingestion stats. */
function exclusionOf(path) {
  const p = String(path).replace(/\\/g, '/');
  if (isEnvFile(p)) return { category: 'excludedPolicy', reason: '.env values are never read' };
  if (EXCLUDED_DIRS.some((d) => p.includes('/' + d) || p.startsWith(d))) return { category: 'generatedVendor', reason: 'excluded directory (dependencies/build/vendor)' };
  if (BINARY_EXT.has(extOf(p))) return { category: 'binary', reason: 'binary file' };
  if (/\.min\.(js|css)$/.test(p)) return { category: 'generatedVendor', reason: 'minified file' };
  if (['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'poetry.lock', 'Cargo.lock'].includes(baseOf(p))) return { category: 'generatedVendor', reason: 'lockfile' };
  return null;
}
function isExcluded(path) { const e = exclusionOf(path); return e ? e.reason : null; }
function maskSecrets(text) {
  return String(text)
    .replace(/\b(api[_-]?key|secret|token|password|passwd|authorization)\b(\s*[:=]\s*)['"][^'"]{4,}['"]/gi, '$1$2"[masked]"')
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|AIza[A-Za-z0-9_-]{8,})\b/g, '[masked]');
}
module.exports = { LANGUAGES, BINARY_EXT, EXCLUDED_DIRS, BUILTINS, extOf, baseOf, languageOf, isEnvFile, exclusionOf, isExcluded, maskSecrets };
