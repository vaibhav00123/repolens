'use strict';
/**
 * Optional AI layer. RepoLens works fully without any API key:
 * Ask RepoLens then uses deterministic retrieval with citations.
 * If GEMINI_API_KEY is set in the environment, answers are generated
 * from the retrieved evidence only. Keys are never hardcoded or logged.
 */
const { retrieve } = require('./analyzer');

async function askWithAi(analysis, question, fetchImpl = fetch) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null; // caller falls back to deterministic answer
  const hits = retrieve(analysis, question, 8);
  if (!hits.length) return null;
  const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
  const evidence = hits.map((h) => `${h.file}:${h.line} ${h.text}`).join('\n');
  const prompt = `Answer the question about this codebase using ONLY the evidence below. ` +
    `Cite file:line for every claim. If the evidence is insufficient, say so.\n\nQuestion: ${question}\n\nEvidence:\n${evidence}`;
  const res = await fetchImpl(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }) },
  );
  if (!res.ok) return null;
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
  if (!text) return null;
  return { answer: text, citations: hits.map((h) => ({ file: h.file, line: h.line, text: h.text })), confidence: 'AI answer grounded in retrieved evidence' };
}

module.exports = { askWithAi };
