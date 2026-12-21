'use strict';
const { BUILTINS, extOf } = require('../utils/text');
const JS_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json'];
function normalize(p) {
  const out = [];
  for (const part of p.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop(); else out.push(part);
  }
  return out.join('/');
}
function candidates(base) {
  const list = [base];
  for (const e of JS_EXTS) list.push(base + e);
  for (const e of JS_EXTS) list.push(base + '/index' + e);
  return list;
}
/**
 * Resolve one import. Returns {status: verified|inferred|unresolved|external|builtin,
 * target, method}. Never resolves across languages (Java -> .py bug fixed here).
 */
function resolveImport(fromPath, specifier, fileSet, ctx = {}) {
  const lang = ctx.language || '';
  const spec = String(specifier || '');
  if (BUILTINS.has(spec.replace(/^node:/, ''))) return { status: 'builtin', target: null, method: 'node builtin list' };
  const dir = fromPath.split('/').slice(0, -1).join('/');

  if (lang === 'Java') {
    if (spec.endsWith('.*')) return { status: 'unresolved', target: null, method: 'java wildcard import (package-level)' };
    const rel = spec.replace(/\./g, '/') + '.java';
    for (const f of fileSet) if (f === rel || f.endsWith('/' + rel)) return { status: 'verified', target: f, method: 'java package -> .java path' };
    // Static import of a member: com.example.Util.helper -> com/example/Util.java
    const parts = spec.split('.');
    if (parts.length > 2) {
      const rel2 = parts.slice(0, -1).join('/') + '.java';
      for (const f of fileSet) if (f === rel2 || f.endsWith('/' + rel2)) return { status: 'verified', target: f, method: 'java static import -> declaring class' };
    }
    return { status: 'external', target: null, method: 'java package not in repo (JDK/library)' };
  }

  if (lang === 'Python') {
    const dots = (spec.match(/^\.+/) || [''])[0].length;
    let baseDir = dir;
    if (dots > 0) {
      const parts = dir.split('/').filter(Boolean);
      baseDir = parts.slice(0, Math.max(0, parts.length - (dots - 1))).join('/');
    }
    const modPath = spec.replace(/^\.+/, '').replace(/\./g, '/');
    const bases = [];
    if (dots > 0 || modPath) bases.push(normalize((baseDir ? baseDir + '/' : '') + modPath));
    if (dots === 0) bases.push(modPath);
    for (const base of bases) {
      for (const cand of [base + '.py', base + '/__init__.py', base]) {
        if (fileSet.has(cand)) return { status: 'verified', target: cand, method: dots ? 'python relative module' : 'python module path' };
      }
      // Suffix match only within Python files, labelled inferred.
      for (const f of fileSet) {
        if (f.endsWith('.py') && (f.endsWith('/' + base + '.py') || f.endsWith('/' + base + '/__init__.py'))) {
          return { status: 'inferred', target: f, method: 'python module suffix match' };
        }
      }
    }
    return { status: dots ? 'unresolved' : 'external', target: null, method: dots ? 'python relative module not found' : 'python package not in repo' };
  }

  // JavaScript / TypeScript / other
  if (spec.startsWith('.') || spec.startsWith('/')) {
    const base = normalize(spec.startsWith('/') ? spec.slice(1) : (dir ? dir + '/' : '') + spec);
    const hit = candidates(base).find((c) => fileSet.has(c));
    if (hit) return { status: 'verified', target: hit, method: extOf(hit) && base === hit ? 'exact path' : 'extension/index resolution' };
    return { status: 'unresolved', target: null, method: 'relative import target not in analysed files' };
  }
  // tsconfig paths / baseUrl
  const aliases = ctx.tsAliases || [];
  for (const { pattern, targets } of aliases) {
    const star = pattern.indexOf('*');
    let matched = null;
    if (star === -1) { if (spec === pattern) matched = ''; }
    else if (spec.startsWith(pattern.slice(0, star))) matched = spec.slice(star);
    if (matched === null) continue;
    for (const t of targets) {
      const base = normalize(t.replace('*', matched));
      const hit = candidates(base).find((c) => fileSet.has(c));
      if (hit) return { status: 'verified', target: hit, method: `tsconfig paths alias ${pattern}` };
    }
    return { status: 'unresolved', target: null, method: `tsconfig alias ${pattern} matched but target missing` };
  }
  if (ctx.baseUrl) {
    const base = normalize(ctx.baseUrl + '/' + spec);
    const hit = candidates(base).find((c) => fileSet.has(c));
    if (hit) return { status: 'verified', target: hit, method: 'tsconfig baseUrl' };
  }
  // Package exports / workspace package pointing inside repo
  if (ctx.packageExports && ctx.packageExports[spec]) {
    const hit = candidates(normalize(ctx.packageExports[spec])).find((c) => fileSet.has(c));
    if (hit) return { status: 'verified', target: hit, method: 'package.json exports' };
  }
  return { status: 'external', target: null, method: 'bare specifier (npm package)' };
}

/** Parse tsconfig/jsconfig for paths + baseUrl (JSONC-tolerant). */
function readTsConfig(files) {
  const out = { aliases: [], baseUrl: null };
  const cfg = files.find((f) => /(^|\/)(tsconfig|jsconfig)(\.[\w-]+)?\.json$/.test(f.path));
  if (!cfg) return out;
  try {
    const text = cfg.content.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/,\s*([}\]])/g, '$1');
    const json = JSON.parse(text);
    const opts = json.compilerOptions || {};
    const cfgDir = cfg.path.split('/').slice(0, -1).join('/');
    if (opts.baseUrl) out.baseUrl = normalize((cfgDir ? cfgDir + '/' : '') + opts.baseUrl);
    for (const [pattern, targets] of Object.entries(opts.paths || {})) {
      out.aliases.push({ pattern, targets: (Array.isArray(targets) ? targets : [targets])
        .map((t) => normalize((out.baseUrl ? out.baseUrl + '/' : cfgDir ? cfgDir + '/' : '') + t)) });
    }
  } catch { /* invalid tsconfig: reported as parse warning elsewhere, aliases stay empty */ }
  return out;
}
module.exports = { resolveImport, readTsConfig, normalize, candidates };
