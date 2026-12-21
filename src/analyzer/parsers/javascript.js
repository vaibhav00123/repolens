'use strict';
/** JS/TS parser backed by the TypeScript Compiler API (real AST, no regex structure). */
let ts = null;
try { ts = require('typescript'); } catch { ts = null; }

function parseJavaScript(filePath, source) {
  const result = { parser: ts ? 'typescript-compiler-api' : 'unavailable', coverage: ts ? 'ast' : 'none',
    symbols: [], imports: [], exports: [], calls: [], routes: [], errors: [], warnings: [] };
  if (!ts) { result.errors.push('typescript package not installed; run npm install'); return result; }
  const kind = /\.tsx$/.test(filePath) ? ts.ScriptKind.TSX : /\.jsx$/.test(filePath) ? ts.ScriptKind.JSX
    : /\.ts$/.test(filePath) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, kind);
  const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  for (const d of sf.parseDiagnostics || []) {
    result.errors.push(`line ${lineOf(d.start || 0)}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
  }
  const hasMod = (node, k) => (node.modifiers || []).some((m) => m.kind === k);
  const exported = (node) => hasMod(node, ts.SyntaxKind.ExportKeyword);
  const isDefault = (node) => hasMod(node, ts.SyntaxKind.DefaultKeyword);
  const paramsOf = (node) => (node.parameters || []).map((p) => p.name.getText(sf));
  const ROUTE_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'all', 'use']);

  function addSymbol(node, name, type, parent) {
    if (!name) return null;
    const sym = { name, type, file: filePath, startLine: lineOf(node.getStart(sf)), endLine: lineOf(node.end),
      exported: exported(node) || isDefault(node), parent: parent || null,
      async: hasMod(node, ts.SyntaxKind.AsyncKeyword), static: hasMod(node, ts.SyntaxKind.StaticKeyword),
      params: node.parameters ? paramsOf(node) : [] };
    result.symbols.push(sym);
    if (sym.exported) result.exports.push({ name, line: sym.startLine, default: isDefault(node) });
    return sym;
  }
  function importBindings(clause) {
    const names = [];
    if (!clause) return names;
    if (clause.name) names.push({ imported: 'default', local: clause.name.text });
    const b = clause.namedBindings;
    if (b) {
      if (ts.isNamespaceImport(b)) names.push({ imported: '*', local: b.name.text });
      else for (const el of b.elements) names.push({ imported: (el.propertyName || el.name).text, local: el.name.text });
    }
    return names;
  }

  function visit(node, parentClass, enclosingFn) {
    let nextParent = parentClass; let nextFn = enclosingFn;
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      result.imports.push({ specifier: node.moduleSpecifier.text, line: lineOf(node.getStart(sf)),
        kind: node.importClause ? 'import' : 'side-effect', names: importBindings(node.importClause),
        evidence: node.getText(sf).split('\n')[0].trim().slice(0, 160) });
    } else if (ts.isExportDeclaration(node)) {
      const names = node.exportClause && ts.isNamedExports(node.exportClause)
        ? node.exportClause.elements.map((e) => ({ imported: (e.propertyName || e.name).text, local: e.name.text })) : [];
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        result.imports.push({ specifier: node.moduleSpecifier.text, line: lineOf(node.getStart(sf)), kind: 're-export', names,
          evidence: node.getText(sf).split('\n')[0].trim().slice(0, 160) });
      }
      for (const n of names) result.exports.push({ name: n.local, line: lineOf(node.getStart(sf)), reExportFrom: node.moduleSpecifier?.text || null });
    } else if (ts.isFunctionDeclaration(node)) {
      addSymbol(node, node.name?.text || (isDefault(node) ? 'default' : null), 'function', parentClass);
      nextFn = node.name?.text || enclosingFn;
    } else if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      const name = node.name?.text || null;
      const sym = addSymbol(node, name, 'class', parentClass);
      if (sym) {
        sym.heritage = (node.heritageClauses || []).flatMap((h) => h.types.map((t) => ({
          kind: h.token === ts.SyntaxKind.ExtendsKeyword ? 'extends' : 'implements', name: t.expression.getText(sf) })));
      }
      nextParent = name || parentClass;
    } else if (ts.isMethodDeclaration(node) || ts.isMethodSignature(node)) {
      addSymbol(node, node.name?.getText(sf), 'method', parentClass);
      nextFn = node.name?.getText(sf) || enclosingFn;
    } else if (ts.isConstructorDeclaration(node)) {
      addSymbol(node, 'constructor', 'constructor', parentClass); nextFn = 'constructor';
    } else if (ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)) {
      addSymbol(node, node.name?.getText(sf), 'method', parentClass);
    } else if (ts.isInterfaceDeclaration(node)) {
      addSymbol(node, node.name.text, 'interface', parentClass);
    } else if (ts.isTypeAliasDeclaration(node)) {
      addSymbol(node, node.name.text, 'type', parentClass);
    } else if (ts.isEnumDeclaration(node)) {
      addSymbol(node, node.name.text, 'enum', parentClass);
    } else if (ts.isVariableDeclaration(node) && node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) {
      const stmt = node.parent?.parent;
      const sym = addSymbol(node.initializer, node.name.getText(sf), 'function', parentClass);
      if (sym && stmt && exported(stmt)) { sym.exported = true; result.exports.push({ name: sym.name, line: sym.startLine }); }
      if (sym) { sym.startLine = lineOf(node.getStart(sf)); sym.params = paramsOf(node.initializer); }
      nextFn = node.name.getText(sf);
    } else if (ts.isPropertyAssignment(node) && node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) {
      addSymbol(node.initializer, node.name.getText(sf), 'function', parentClass);
      nextFn = node.name.getText(sf);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const line = lineOf(node.getStart(sf));
      if (callee.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
        result.imports.push({ specifier: node.arguments[0].text, line, kind: 'dynamic', names: [],
          evidence: node.getText(sf).split('\n')[0].trim().slice(0, 160) });
      } else if (ts.isIdentifier(callee) && callee.text === 'require' && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
        // Destructured require names from the enclosing variable declaration, if any.
        let names = [];
        const decl = node.parent;
        if (decl && ts.isVariableDeclaration(decl) && ts.isObjectBindingPattern(decl.name)) {
          names = decl.name.elements.map((e) => ({ imported: (e.propertyName || e.name).getText(sf), local: e.name.getText(sf) }));
        } else if (decl && ts.isVariableDeclaration(decl) && ts.isIdentifier(decl.name)) {
          names = [{ imported: 'default', local: decl.name.text }];
        }
        result.imports.push({ specifier: node.arguments[0].text, line, kind: 'require', names,
          evidence: node.getText(sf).split('\n')[0].trim().slice(0, 160) });
      }
      // Route detection: app.get('/x', handler), router.post(...), fastify.get, server.route? handled in extractors too.
      if (ts.isPropertyAccessExpression(callee) && ROUTE_METHODS.has(callee.name.text) &&
          node.arguments[0] && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text.startsWith('/')) {
        const handlerNode = node.arguments[node.arguments.length - 1];
        result.routes.push({ method: callee.name.text.toUpperCase(), route: node.arguments[0].text,
          handler: handlerNode && ts.isIdentifier(handlerNode) ? handlerNode.text : '(inline handler)',
          file: filePath, line, framework: 'Express/Fastify-style router', evidence: node.getText(sf).split('\n')[0].trim().slice(0, 160) });
      }
      // Generic call graph record.
      let calleeName = null; let objectName = null;
      if (ts.isIdentifier(callee)) calleeName = callee.text;
      else if (ts.isPropertyAccessExpression(callee)) { calleeName = callee.name.text; objectName = callee.expression.getText(sf).slice(0, 60); }
      if (calleeName && calleeName !== 'require') {
        result.calls.push({ callee: calleeName, object: objectName, caller: enclosingFn || '(module)', file: filePath, line });
      }
      // Frontend request references.
      if ((ts.isIdentifier(callee) && callee.text === 'fetch') ||
          (ts.isPropertyAccessExpression(callee) && ['get', 'post', 'put', 'patch', 'delete'].includes(callee.name.text) && /axios|api|http/i.test(callee.expression.getText(sf)))) {
        const arg = node.arguments[0];
        if (arg && (ts.isStringLiteral(arg) || ts.isTemplateExpression(arg) || ts.isNoSubstitutionTemplateLiteral(arg))) {
          const raw = ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg) ? arg.text : arg.getText(sf);
          result.routes.push({ method: ts.isIdentifier(callee) ? 'FETCH' : callee.name.text.toUpperCase(),
            route: raw, handler: null, file: filePath, line, kind: 'client', framework: 'fetch/axios',
            dynamic: !ts.isStringLiteral(arg), evidence: node.getText(sf).split('\n')[0].trim().slice(0, 160) });
        }
      }
    }
    node.forEachChild((child) => visit(child, nextParent, nextFn));
  }
  visit(sf, null, null);
  // module.exports = { a, b } / exports.x =
  const assignRe = /(?:module\.exports|exports)\s*(?:\.(\w+))?\s*=/g;
  source.split('\n').forEach((text, i) => {
    let m; assignRe.lastIndex = 0;
    while ((m = assignRe.exec(text))) {
      if (m[1]) result.exports.push({ name: m[1], line: i + 1 });
      else {
        const names = text.match(/\{([^}]*)\}/);
        if (names) names[1].split(',').map((s) => s.trim().split(':')[0].trim()).filter(Boolean)
          .forEach((name) => result.exports.push({ name, line: i + 1 }));
      }
    }
  });
  for (const s of result.symbols) if (result.exports.some((e) => e.name === s.name)) s.exported = true;
  return result;
}
module.exports = { parseJavaScript };
