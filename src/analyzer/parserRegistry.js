'use strict';
const { languageOf } = require('./utils/text');
const { parseJavaScript } = require('./parsers/javascript');
const { parsePython } = require('./parsers/python');
const { parseJava } = require('./parsers/java');
const PARSERS = {
  JavaScript: parseJavaScript, TypeScript: parseJavaScript,
  Python: parsePython, Java: parseJava,
};
const COVERAGE = {
  JavaScript: 'AST (TypeScript Compiler API)', TypeScript: 'AST (TypeScript Compiler API)',
  Python: 'structural (indentation-aware, not full CPython AST)',
  Java: 'structural (brace-aware, not full Java AST)',
};
/** Common parser interface: parseFile(path, source, ctx) -> structured result. Never throws. */
function parseFile(filePath, source, _ctx = {}) {
  const language = languageOf(filePath);
  const parser = PARSERS[language];
  if (!parser) {
    return { parser: 'none', coverage: 'metadata only', language, symbols: [], imports: [],
      exports: [], calls: [], routes: [], errors: [], warnings: [`No structural parser for ${language}; file indexed for search only.`] };
  }
  try {
    const r = parser(filePath, source);
    return { language, ...r };
  } catch (err) {
    return { parser: 'failed', coverage: 'failed', language, symbols: [], imports: [], exports: [],
      calls: [], routes: [], errors: [String(err.message || err)], warnings: [] };
  }
}
module.exports = { parseFile, COVERAGE, PARSERS };
