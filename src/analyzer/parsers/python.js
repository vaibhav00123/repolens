'use strict';
/**
 * Python structural parser (indentation-aware). Honest coverage label:
 * this is not a full CPython AST — it reliably extracts def/class/import/
 * decorator/call structure with line ranges, and records that limitation.
 * Python code is never executed.
 */
function parsePython(filePath, source) {
  const result = { parser: 'python-structural', coverage: 'structural (not full CPython AST)',
    symbols: [], imports: [], exports: [], calls: [], routes: [], errors: [], warnings: [] };
  const lines = source.split('\n');
  const stack = []; // {indent, name, type, sym}
  let pendingDecorators = [];
  const closeBlocks = (indent, lineNo) => {
    while (stack.length && stack[stack.length - 1].indent >= indent) {
      const b = stack.pop(); if (b.sym) { let end = lineNo - 1; while (end > b.sym.startLine && !lines[end-1].trim()) end--; b.sym.endLine = Math.max(b.sym.startLine, end); }
    }
  };
  lines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const indent = raw.match(/^\s*/)[0].replace(/\t/g, '    ').length;
    if (trimmed.startsWith('@')) { pendingDecorators.push({ text: trimmed, line: lineNo }); return; }
    closeBlocks(indent, lineNo);
    let m;
    if ((m = trimmed.match(/^(async\s+)?def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/))) {
      const parent = stack.length ? stack[stack.length - 1].name : null;
      const sym = { name: m[2], type: parent && stack[stack.length - 1].type === 'class' ? 'method' : 'function',
        file: filePath, startLine: lineNo, endLine: lineNo, exported: !m[2].startsWith('_'),
        parent, async: Boolean(m[1]), params: m[3].split(',').map((s) => s.trim().split('=')[0].split(':')[0].trim()).filter(Boolean),
        decorators: pendingDecorators.map((d) => d.text) };
      result.symbols.push(sym); if (sym.exported) result.exports.push({ name: sym.name, line: lineNo });
      for (const d of pendingDecorators) {
        const r = d.text.match(/^@[\w.]+\.(get|post|put|patch|delete|route)\(\s*['"]([^'"]+)['"]/i);
        if (r) result.routes.push({ method: r[1] === 'route' ? 'ROUTE' : r[1].toUpperCase(), route: r[2],
          handler: sym.name, file: filePath, line: d.line, framework: 'Flask/FastAPI-style decorator', evidence: d.text });
      }
      stack.push({ indent, name: sym.name, type: 'function', sym });
    } else if ((m = trimmed.match(/^class\s+([A-Za-z_]\w*)\s*(?:\(([^)]*)\))?/))) {
      const parent = stack.length ? stack[stack.length - 1].name : null;
      const sym = { name: m[1], type: 'class', file: filePath, startLine: lineNo, endLine: lineNo,
        exported: !m[1].startsWith('_'), parent, async: false, params: [],
        heritage: (m[2] || '').split(',').map((s) => s.trim()).filter(Boolean).map((name) => ({ kind: 'extends', name })),
        decorators: pendingDecorators.map((d) => d.text) };
      result.symbols.push(sym); if (sym.exported) result.exports.push({ name: sym.name, line: lineNo });
      stack.push({ indent, name: sym.name, type: 'class', sym });
    } else if ((m = trimmed.match(/^from\s+(\.*[\w.]*)\s+import\s+(.+)/))) {
      const names = m[2].replace(/[()]/g, '').split(',').map((s) => s.trim()).filter(Boolean)
        .map((s) => { const [imp, local] = s.split(/\s+as\s+/); return { imported: imp.trim(), local: (local || imp).trim() }; });
      result.imports.push({ specifier: m[1], line: lineNo, kind: 'from-import', names, evidence: trimmed.slice(0, 160) });
    } else if ((m = trimmed.match(/^import\s+(.+)/))) {
      for (const part of m[1].split(',')) {
        const [spec, local] = part.trim().split(/\s+as\s+/);
        if (spec) result.imports.push({ specifier: spec.trim(), line: lineNo, kind: 'import',
          names: [{ imported: spec.trim().split('.')[0], local: (local || spec).trim().split('.')[0] }], evidence: trimmed.slice(0, 160) });
      }
    }
    // Django urls: path('x/', view)
    if ((m = trimmed.match(/\bpath\(\s*['"]([^'"]*)['"]\s*,\s*([\w.]+)/))) {
      result.routes.push({ method: 'ROUTE', route: '/' + m[1].replace(/^\//, ''), handler: m[2],
        file: filePath, line: lineNo, framework: 'Django urls', evidence: trimmed.slice(0, 160) });
    }
    // Calls (skip def/class lines themselves)
    if (!/^(async\s+)?(def|class)\s/.test(trimmed)) {
      const caller = stack.length ? stack[stack.length - 1].name : '(module)';
      const callRe = /\b([A-Za-z_]\w*)\s*\(/g; let c;
      while ((c = callRe.exec(trimmed))) {
        if (!['if', 'for', 'while', 'return', 'print', 'len', 'str', 'int', 'list', 'dict', 'set'].includes(c[1])) {
          result.calls.push({ callee: c[1], object: null, caller, file: filePath, line: lineNo });
        }
      }
    }
    pendingDecorators = [];
  });
  closeBlocks(0, lines.length + 1);
  for (const s of result.symbols) if (!s.endLine || s.endLine < s.startLine) s.endLine = s.startLine;
  return result;
}
module.exports = { parsePython };
