'use strict';
/**
 * Persistent storage via SQLite (Node's built-in node:sqlite, no native build).
 * Modular: swap this file for a Postgres implementation later; callers only
 * use saveProject/getProject/listProjects/deleteProject + conversation helpers.
 * Single-user local mode: no auth/ownership yet — labelled honestly in UI/README.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const config = require('./config');

const MIGRATIONS = [`
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, name TEXT, owner TEXT, repo_url TEXT, branch TEXT,
  commit_hash TEXT, primary_language TEXT, source TEXT, status TEXT,
  analysis_json TEXT NOT NULL, created_at TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS repository_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, path TEXT,
  language TEXT, extension TEXT, size INTEGER, parse_status TEXT,
  FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS idx_files_project ON repository_files(project_id, path);
CREATE TABLE IF NOT EXISTS symbols (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, file_path TEXT,
  name TEXT, type TEXT, start_line INTEGER, end_line INTEGER, exported INTEGER);
CREATE INDEX IF NOT EXISTS idx_symbols_project ON symbols(project_id, name);
CREATE TABLE IF NOT EXISTS dependencies (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, source_file TEXT,
  target_file TEXT, type TEXT, evidence TEXT, source_line INTEGER,
  confidence TEXT, resolution_status TEXT);
CREATE INDEX IF NOT EXISTS idx_deps_project ON dependencies(project_id, source_file);
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL, created_at TEXT);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id TEXT NOT NULL,
  role TEXT, content TEXT, citations_json TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS analysis_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, commit_hash TEXT,
  status TEXT, statistics_json TEXT, error TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT);
`];

function openStore(dataDir) {
  const dir = dataDir || config.dataDir || path.join(__dirname, '..', 'data');
  fs.mkdirSync(dir, { recursive: true });
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path.join(dir, 'repolens.db'));
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  MIGRATIONS.forEach((sql, i) => {
    db.exec(sql);
    db.prepare('INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (?, ?)')
      .run(i + 1, new Date().toISOString());
  });

  function saveProject(analysis) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const { _chunks, ...persisted } = analysis;
    db.exec('BEGIN');
    try {
      db.prepare(`INSERT INTO projects(id,name,owner,repo_url,branch,commit_hash,primary_language,source,status,analysis_json,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, analysis.name, analysis.owner, analysis.repoUrl,
        analysis.branch, analysis.commit, analysis.primaryLanguage, analysis.source,
        analysis.ingestion?.status || 'full', JSON.stringify(persisted), now, now);
      const insFile = db.prepare('INSERT INTO repository_files(project_id,path,language,extension,size,parse_status) VALUES (?,?,?,?,?,?)');
      const insSym = db.prepare('INSERT INTO symbols(project_id,file_path,name,type,start_line,end_line,exported) VALUES (?,?,?,?,?,?,?)');
      for (const f of analysis.files) {
        insFile.run(id, f.path, f.language, path.extname(f.path), f.size, f.parseStatus);
        for (const s of f.symbols) insSym.run(id, f.path, s.name, s.type, s.startLine, s.endLine, s.exported ? 1 : 0);
      }
      const insDep = db.prepare('INSERT INTO dependencies(project_id,source_file,target_file,type,evidence,source_line,confidence,resolution_status) VALUES (?,?,?,?,?,?,?,?)');
      for (const d of analysis.dependencies) insDep.run(id, d.source, d.target, d.relationshipType, d.evidence, d.line, d.confidence, d.resolutionStatus);
      db.prepare('INSERT INTO analysis_runs(project_id,commit_hash,status,statistics_json,error,created_at) VALUES (?,?,?,?,?,?)')
        .run(id, analysis.commit, analysis.ingestion?.status || 'full', JSON.stringify(analysis.ingestion || {}), null, now);
      db.exec('COMMIT');
    } catch (err) { db.exec('ROLLBACK'); throw err; }
    return id;
  }
  function getProject(id) {
    const row = db.prepare('SELECT analysis_json FROM projects WHERE id=?').get(id);
    return row ? JSON.parse(row.analysis_json) : null;
  }
  function listProjects() {
    return db.prepare('SELECT id,name,owner,branch,commit_hash,primary_language,source,status,created_at FROM projects ORDER BY created_at DESC LIMIT 100').all();
  }
  function deleteProject(id) {
    const convs = db.prepare('SELECT id FROM conversations WHERE project_id=?').all(id);
    db.exec('BEGIN');
    try {
      for (const c of convs) db.prepare('DELETE FROM messages WHERE conversation_id=?').run(c.id);
      db.prepare('DELETE FROM conversations WHERE project_id=?').run(id);
      db.prepare('DELETE FROM repository_files WHERE project_id=?').run(id);
      db.prepare('DELETE FROM symbols WHERE project_id=?').run(id);
      db.prepare('DELETE FROM dependencies WHERE project_id=?').run(id);
      db.prepare('DELETE FROM analysis_runs WHERE project_id=?').run(id);
      const res = db.prepare('DELETE FROM projects WHERE id=?').run(id);
      db.exec('COMMIT');
      return res.changes > 0;
    } catch (err) { db.exec('ROLLBACK'); throw err; }
  }
  function saveMessage(projectId, conversationId, role, content, citations) {
    let cid = conversationId;
    if (!cid || !db.prepare('SELECT id FROM conversations WHERE id=? AND project_id=?').get(cid, projectId)) {
      cid = crypto.randomUUID();
      db.prepare('INSERT INTO conversations(id,project_id,created_at) VALUES (?,?,?)').run(cid, projectId, new Date().toISOString());
    }
    db.prepare('INSERT INTO messages(conversation_id,role,content,citations_json,created_at) VALUES (?,?,?,?,?)')
      .run(cid, role, content, JSON.stringify(citations || []), new Date().toISOString());
    return cid;
  }
  function listMessages(projectId, conversationId) {
    if (!conversationId) return [];
    return db.prepare(`SELECT m.role,m.content,m.citations_json,m.created_at FROM messages m
      JOIN conversations c ON c.id=m.conversation_id WHERE c.project_id=? AND c.id=? ORDER BY m.id`).all(projectId, conversationId)
      .map((r) => ({ role: r.role, content: r.content, citations: JSON.parse(r.citations_json || '[]'), createdAt: r.created_at }));
  }
  return { saveProject, getProject, listProjects, deleteProject, saveMessage, listMessages, db, dir,
    close: () => db.close() };
}
module.exports = { openStore, MIGRATIONS };
