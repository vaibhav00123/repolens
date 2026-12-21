'use strict';
/**
 * Java structural parser (brace-aware). Honest coverage label: not a full
 * Java AST — extracts package/imports/types/methods/annotations/calls with
 * line ranges. Java imports resolve via package names to .java files only.
 */
function parseJava(filePath, source) {
  const result = { parser: 'java-structural', coverage: 'structural (not full Java AST)',
    symbols: [], imports: [], exports: [], calls: [], routes: [], errors: [], warnings: [], package: null };
  const lines = source.split('\n');
  let depth = 0; const classStack = []; let pendingAnnotations = [];
  const stripStrings = (s) => s.replace(/"(?:\\.|[^"\\])*"/g, '""').replace(/'(?:\\.|[^'\\])*'/g, "''");
  lines.forEach((raw, idx) => {
    const lineNo = idx + 1; const trimmed = raw.trim();
    const code = stripStrings(trimmed);
    let m;
    if ((m = trimmed.match(/^package\s+([\w.]+);/))) result.package = m[1];
    else if ((m = trimmed.match(/^import\s+(static\s+)?([\w.]+(?:\.\*)?);/))) {
      result.imports.push({ specifier: m[2], line: lineNo, kind: m[1] ? 'static-import' : 'import',
        names: [{ imported: m[2].split('.').pop(), local: m[2].split('.').pop() }], evidence: trimmed.slice(0, 160) });
    }
    if (trimmed.startsWith('@')) {
      pendingAnnotations.push({ text: trimmed, line: lineNo });
      const r = trimmed.match(/^@(Get|Post|Put|Patch|Delete|Request)Mapping\s*(?:\(\s*(?:value\s*=\s*)?["']([^"']*)["'])?/);
      if (r) result.routes.push({ method: r[1] === 'Request' ? 'ROUTE' : r[1].toUpperCase(), route: r[2] || '/',
        handler: null, file: filePath, line: lineNo, framework: 'Spring MVC', evidence: trimmed.slice(0, 160), pendingHandler: true });
    }
    if ((m = code.match(/\b(class|interface|enum|record)\s+([A-Z]\w*)\s*(?:extends\s+([\w.]+))?\s*(?:implements\s+([\w.,\s]+))?/))) {
      const heritage = [];
      if (m[3]) heritage.push({ kind: 'extends', name: m[3] });
      if (m[4]) m[4].split(',').map((s) => s.trim()).filter(Boolean).forEach((name) => heritage.push({ kind: 'implements', name }));
      const sym = { name: m[2], type: m[1] === 'record' ? 'class' : m[1], file: filePath, startLine: lineNo,
        endLine: lineNo, exported: /\bpublic\b/.test(code), parent: classStack.length ? classStack[classStack.length - 1].name : null,
        async: false, params: [], heritage, annotations: pendingAnnotations.map((a) => a.text) };
      result.symbols.push(sym); if (sym.exported) result.exports.push({ name: sym.name, line: lineNo });
      classStack.push({ name: sym.name, depthAtEntry: depth, sym });
      pendingAnnotations = [];
    } else if ((m = code.match(/^\s*(?:public|private|protected)\s+(?:static\s+)?(?:final\s+)?(?:synchronized\s+)?([\w<>\[\].]+)\s+([a-z]\w*)\s*\(([^)]*)\)\s*(?:throws [\w.,\s]+)?\{?/)) ||
               (m = code.match(/^\s*(?:public|private|protected)\s+([A-Z]\w*)\s*\(([^)]*)\)\s*\{?/))) {
      const isCtor = m.length === 3;
      const name = isCtor ? m[1] : m[2];
      const sym = { name, type: isCtor ? 'constructor' : 'method', file: filePath, startLine: lineNo, endLine: lineNo,
        exported: /\bpublic\b/.test(code), parent: classStack.length ? classStack[classStack.length - 1].name : null,
        async: false, static: /\bstatic\b/.test(code),
        params: (isCtor ? m[2] : m[3]).split(',').map((s) => s.trim().split(/\s+/).pop()).filter(Boolean),
        annotations: pendingAnnotations.map((a) => a.text) };
      result.symbols.push(sym);
      for (const route of result.routes) if (route.pendingHandler && !route.handler) { route.handler = name; delete route.pendingHandler; }
      pendingAnnotations = [];
    }
    // Calls: obj.method( or method(
    const caller = [...result.symbols].reverse().find((s) => (s.type === 'method' || s.type === 'constructor') && s.startLine <= lineNo)?.name || '(class)';
    const callRe = /(?:(\w+)\.)?([a-z]\w*)\s*\(/g; let c;
    while ((c = callRe.exec(code))) {
      if (!['if', 'for', 'while', 'switch', 'catch', 'return', 'new'].includes(c[2]) && !/\b(class|interface|enum)\b/.test(code)) {
        result.calls.push({ callee: c[2], object: c[1] || null, caller, file: filePath, line: lineNo });
      }
    }
    depth += (code.match(/\{/g) || []).length - (code.match(/\}/g) || []).length;
    while (classStack.length && depth <= classStack[classStack.length - 1].depthAtEntry && lineNo > classStack[classStack.length - 1].sym.startLine) {
      classStack.pop().sym.endLine = lineNo;
    }
    if (!trimmed.startsWith('@') && trimmed) pendingAnnotations = pendingAnnotations.filter(() => false);
  });
  for (const s of result.symbols) if (!s.endLine || s.endLine < s.startLine) s.endLine = Math.max(s.startLine, lines.length);
  for (const route of result.routes) delete route.pendingHandler;
  if (depth !== 0) result.warnings.push(`Unbalanced braces at end of file (depth ${depth}); structure may be incomplete.`);
  return result;
}
module.exports = { parseJava };
