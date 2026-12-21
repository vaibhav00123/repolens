'use strict';
/* RepoLens 2.0 frontend. File contents are fetched on demand; every control
   calls the real API. Untrusted repo text is always escaped before render. */
let projectId = null;
let analysis = null;
let conversationId = null;
let importAbort = null;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

$('theme-toggle').addEventListener('click', () => document.body.classList.toggle('light'));
$('back-btn').addEventListener('click', () => { $('dashboard').hidden = true; $('landing').hidden = false; loadSaved(); });

function setStatus(msg) { $('status').textContent = msg; }
function progress(step) {
  const items = $('progress').children;
  $('progress').hidden = false;
  [...items].forEach((li, i) => li.classList.toggle('done', i <= step));
}
async function importProject(makeRequest) {
  setStatus('Analysing…');
  progress(0);
  $('cancel-btn').hidden = false;
  importAbort = new AbortController();
  const timer = setInterval(() => {
    const done = [...$('progress').children].filter((li) => li.classList.contains('done')).length;
    if (done < 10) progress(done);
  }, 500);
  try {
    const res = await makeRequest(importAbort.signal);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Import failed.');
    projectId = data.id; analysis = data.analysis; conversationId = null;
    progress(10);
    setStatus(`Analysis ${analysis.ingestion.status}: ${analysis.ingestion.analysed} of ${analysis.ingestion.discovered} discovered files analysed.`);
    renderDashboard();
  } catch (err) {
    setStatus(err.name === 'AbortError' ? 'Import cancelled. Nothing was saved as complete.'
      : 'Error: ' + err.message + ' Fix the input and retry — retrying is safe.');
  } finally { clearInterval(timer); $('cancel-btn').hidden = true; }
}
$('cancel-btn').addEventListener('click', () => importAbort?.abort());
$('demo-btn').addEventListener('click', () => importProject((signal) => fetch('/api/demo', { method: 'POST', signal })));
$('analyse-btn').addEventListener('click', () => {
  const url = $('repo-url').value.trim();
  if (!url) return setStatus('Paste a public GitHub URL first, or explore the demo project.');
  importProject((signal) => fetch('/api/import/github', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }), signal }));
});
$('zip-input').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  if (!file.name.endsWith('.zip')) return setStatus('Please choose a .zip file.');
  if (file.size > 15 * 1024 * 1024) return setStatus('ZIP is larger than the 15MB limit.');
  importProject((signal) => file.arrayBuffer().then((buf) => fetch('/api/import/zip', {
    method: 'POST', headers: { 'x-filename': file.name }, body: buf, signal })));
});
async function loadSaved() {
  try {
    const { projects } = await (await fetch('/api/projects')).json();
    $('saved-projects').innerHTML = projects.length
      ? `<ul>${projects.map((p) => `<li><button type="button" class="open-saved" data-id="${esc(p.id)}">${esc(p.name)}</button>
          <span class="badge">${esc(p.source)} · ${esc(p.status)} · ${esc(p.primary_language || '')}</span>
          <button type="button" class="delete-saved" data-id="${esc(p.id)}">Delete</button></li>`).join('')}</ul>`
      : '<p class="muted">No saved projects yet. Import one above — it will persist across server restarts.</p>';
    document.querySelectorAll('.open-saved').forEach((b) => b.addEventListener('click', async () => {
      const data = await (await fetch(`/api/projects/${b.dataset.id}/overview`)).json();
      projectId = b.dataset.id; analysis = data.analysis; conversationId = null; renderDashboard();
    }));
    document.querySelectorAll('.delete-saved').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Delete this saved project and its analysis?')) return;
      await fetch(`/api/projects/${b.dataset.id}`, { method: 'DELETE' }); loadSaved();
    }));
  } catch { $('saved-projects').innerHTML = '<p class="muted">Could not load saved projects.</p>'; }
}
loadSaved();

document.querySelectorAll('#tabs button').forEach((btn) => btn.addEventListener('click', () => showTab(btn.dataset.tab)));
function showTab(name) {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab').forEach((t) => { t.hidden = t.id !== 'tab-' + name; });
}
function renderDashboard() {
  $('landing').hidden = true; $('dashboard').hidden = false;
  $('project-name').textContent = analysis.name;
  $('project-meta').textContent = [analysis.owner, analysis.branch, analysis.commit?.slice(0, 7), analysis.source,
    analysis.ingestion.status].filter(Boolean).join(' · ');
  renderOverview(); renderArchitecture(); renderExplorer(); renderFlows();
  renderSearch(); renderAsk(); renderSetup(); renderImpact(); renderDocs();
  showTab('overview');
}
function fileLink(path, line) {
  return `<button type="button" class="file-link" data-path="${esc(path)}" data-line="${line || 1}">${esc(path)}${line ? ':' + line : ''}</button>`;
}
document.addEventListener('click', (e) => {
  const link = e.target.closest('.file-link');
  if (link) { showTab('explorer'); openFile(link.dataset.path, Number(link.dataset.line) || 1); }
});

function renderOverview() {
  const a = analysis; const ing = a.ingestion; const cov = a.coverage;
  const langs = Object.entries(a.languages).map(([l, n]) => `${l}: ${n} files / ${a.languageLines[l]} lines`).join(', ');
  const important = a.files.filter((f) => ['entry', 'config', 'api'].includes(f.type) || f.path.endsWith('README.md'));
  const rows = [['Discovered', ing.discovered], ['Eligible', ing.eligible], ['Fetched', ing.fetched],
    ['Analysed', ing.analysed], ['Excluded by policy', ing.excludedPolicy], ['Binary', ing.binary],
    ['Generated/vendor', ing.generatedVendor], ['Skipped (limits)', ing.skippedLimits],
    ['Failed download', ing.failedDownload], ['Failed parse (subset of analysed)', ing.failedParse],
    ['Total source lines', ing.totalLines]];
  $('tab-overview').innerHTML = `
    <h2>Overview</h2>
    <p><strong>Status: ${esc(ing.status)}</strong> — ${esc(ing.statusReason)}
    Counts reconcile: <strong>${ing.reconciles ? 'yes' : 'NO — please report'}</strong>
    (discovered = analysed + policy + binary + generated/vendor + skipped + failed download).</p>
    <div class="grid">
      <div class="stat"><b>${a.totalFiles}</b>Files analysed</div>
      <div class="stat"><b>${a.totalFolders}</b>Folders</div>
      <div class="stat"><b>${esc(a.primaryLanguage)}</b>Primary language (by lines)</div>
      <div class="stat"><b>${cov.verifiedDependencies} / ${cov.inferredDependencies}</b>Verified / inferred edges</div>
    </div>
    <p><strong>Languages:</strong> ${esc(langs)}</p>
    <p><strong>Frameworks detected:</strong> ${esc(a.frameworks.join(', ') || 'none detected from manifests')}</p>
    <p><strong>Package dependencies:</strong> ${esc(a.packageDependencies.join(', ') || 'none declared')}</p>
    <h3>How this project works</h3>
    <p>Execution appears to start at ${a.entryPoints.map(esc).join(', ') || 'no detected entry point'}.
    ${a.endpoints.length} API endpoint(s) detected. Components communicate through
    ${cov.verifiedDependencies} verified and ${cov.inferredDependencies} inferred dependency edge(s),
    each with evidence in the Architecture tab.</p>
    <h3>Ingestion report</h3>
    <table class="stats">${rows.map(([k, v]) => `<tr><td title="${esc(cov.definitions[k.split(' ')[0].toLowerCase()] || '')}">${esc(k)}</td><td>${v}</td></tr>`).join('')}</table>
    <h3>Analysis coverage</h3>
    <ul>
      <li>Parser support: ${Object.entries(cov.parserSupport).map(([l, c]) => `${esc(l)} — ${esc(c)}`).join('; ')}</li>
      <li>Files parsed: ${cov.filesParsed}; metadata-only: ${cov.filesNotParsed}; parse failed: ${cov.filesParseFailed}</li>
      <li>Unresolved imports: ${cov.unresolvedImports}; external/builtin: ${cov.externalDependencies}</li>
      <li>Unsupported types indexed for search only: ${esc(cov.unsupportedFileTypes.join(', ') || 'none')}</li>
    </ul>
    <h3>Important starting points</h3>
    <ul>${important.map((f) => `<li>${fileLink(f.path)} <span class="badge">${esc(f.type)} — ${f.type === 'entry' ? 'start reading here' : f.type === 'config' ? 'configuration' : f.type === 'api' ? 'API surface' : 'documentation'}</span></li>`).join('') || '<li>None detected</li>'}</ul>
    <h3>Excluded / not processed (${a.excluded.length + ing.notProcessed.length})</h3>
    <ul>${[...a.excluded, ...ing.notProcessed].slice(0, 40).map((x) => `<li>${esc(x.path)} — ${esc(x.reason)}</li>`).join('') || '<li>None</li>'}</ul>
    <p class="muted">Limits: ${a.limits.maxFiles} files, ${a.limits.maxFileKB}KB/file, ZIP ${a.limits.maxZipMB}MB.
    Single-user local mode; private repos need future GitHub OAuth.</p>`;
}

/* Architecture: layered (hierarchical) layout by component type, pan/zoom. */
const TYPE_ORDER = ['frontend', 'entry', 'api', 'service', 'module', 'utility', 'model', 'config', 'test', 'docs'];
const COLORS = { entry: '#f0883e', frontend: '#58a6ff', api: '#3fb950', service: '#bc8cff', model: '#f778ba', config: '#d29922', test: '#8b98a5', module: '#79c0ff', utility: '#56d4dd', docs: '#6e7681' };
let graphState = { scale: 1, tx: 0, ty: 0, view: 'files', collapsed: new Set() };
function renderArchitecture() {
  const a = analysis;
  $('tab-architecture').innerHTML = `
    <h2>Architecture</h2>
    <p class="muted">Layered by component type (no circular layout). Solid green = verified import,
    dashed amber = inferred. Click a node or edge for evidence. Drag to pan, wheel to zoom.</p>
    <div class="row">
      <select id="graph-view">
        <option value="modules">High-level modules</option>
        <option value="files" selected>File dependencies</option>
        <option value="functions">Function relationships</option>
        <option value="api">API relationships</option>
      </select>
      <button id="zoom-in" type="button">Zoom in</button>
      <button id="zoom-out" type="button">Zoom out</button>
      <button id="zoom-fit" type="button">Fit to screen</button>
      <button id="zoom-reset" type="button">Reset view</button>
      <input id="node-search" type="search" placeholder="Search nodes">
      <select id="node-filter"><option value="">All types</option>${TYPE_ORDER.map((t) => `<option>${t}</option>`).join('')}</select>
      <select id="layout-switch"><option value="layered">Hierarchical layout</option><option value="force">Force-ish layout</option></select>
    </div>
    <p>Legend: ${Object.entries(COLORS).map(([t, c]) => `<span class="badge" style="color:${c}">● ${t}</span>`).join(' ')}</p>
    <div id="graph-wrap"><svg id="graph" width="100%" height="560" role="img" aria-label="Architecture graph"></svg></div>
    <p id="graph-note" class="muted"></p>
    <div id="node-detail"></div>`;
  const draw = () => drawGraph();
  $('graph-view').addEventListener('change', (e) => { graphState.view = e.target.value; draw(); });
  $('layout-switch').addEventListener('change', draw);
  $('zoom-in').addEventListener('click', () => { graphState.scale = Math.min(3, graphState.scale * 1.2); applyTransform(); });
  $('zoom-out').addEventListener('click', () => { graphState.scale = Math.max(0.2, graphState.scale / 1.2); applyTransform(); });
  $('zoom-reset').addEventListener('click', () => { graphState = { ...graphState, scale: 1, tx: 0, ty: 0 }; applyTransform(); });
  $('zoom-fit').addEventListener('click', () => { graphState.scale = 0.9; graphState.tx = 10; graphState.ty = 10; applyTransform(); });
  $('node-search').addEventListener('input', draw);
  $('node-filter').addEventListener('change', draw);
  const wrap = $('graph-wrap');
  let drag = null;
  wrap.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; });
  wrap.addEventListener('pointermove', (e) => {
    if (!drag) return;
    graphState.tx += e.clientX - drag.x; graphState.ty += e.clientY - drag.y;
    drag = { x: e.clientX, y: e.clientY }; applyTransform();
  });
  wrap.addEventListener('pointerup', () => { drag = null; });
  wrap.addEventListener('wheel', (e) => {
    e.preventDefault();
    graphState.scale = Math.min(3, Math.max(0.2, graphState.scale * (e.deltaY < 0 ? 1.1 : 0.9)));
    applyTransform();
  }, { passive: false });
  draw();
}
function applyTransform() {
  const g = document.getElementById('graph-root');
  if (g) g.setAttribute('transform', `translate(${graphState.tx},${graphState.ty}) scale(${graphState.scale})`);
}
function graphData() {
  const a = analysis; const view = graphState.view;
  if (view === 'functions') {
    const nodes = a.files.flatMap((f) => f.symbols.map((s) => ({ id: `${f.path}#${s.name}`, label: s.name, type: s.type, file: f.path, line: s.startLine })));
    const edges = a.callGraph.filter((c) => c.calleeFile).map((c) => ({
      source: `${c.callerFile}#${c.caller}`, target: `${c.calleeFile}#${c.callee}`, confidence: c.confidence,
      evidence: `${c.caller} calls ${c.callee} at ${c.callerFile}:${c.line}`, line: c.line }));
    return { nodes, edges };
  }
  if (view === 'api') {
    const nodes = a.endpoints.map((e, i) => ({ id: `ep${i}`, label: `${e.method} ${e.route}`, type: 'api', file: e.file, line: e.line }));
    const fileNodes = [...new Set(a.endpoints.map((e) => e.file))].map((p) => ({ id: p, label: p.split('/').pop(), type: 'module', file: p, line: 1 }));
    const edges = a.endpoints.map((e, i) => ({ source: `ep${i}`, target: e.file, confidence: e.evidenceStatus || 'verified', evidence: e.evidence || '', line: e.line }));
    return { nodes: [...nodes, ...fileNodes], edges };
  }
  if (view === 'modules') {
    const groups = new Map();
    for (const f of a.files) {
      const top = f.path.includes('/') ? f.path.split('/').slice(0, 2).join('/') : '(root)';
      if (!groups.has(top)) groups.set(top, { id: top, label: top, type: f.type, file: f.path, line: 1, count: 0 });
      groups.get(top).count++;
    }
    const groupOf = (p) => (p.includes('/') ? p.split('/').slice(0, 2).join('/') : '(root)');
    const edgeMap = new Map();
    for (const d of a.dependencies) {
      const s = groupOf(d.source); const t = groupOf(d.target);
      if (s === t) continue;
      const k = s + '->' + t;
      if (!edgeMap.has(k)) edgeMap.set(k, { source: s, target: t, confidence: d.confidence, evidence: d.evidence, line: d.line, count: 0 });
      edgeMap.get(k).count++;
    }
    return { nodes: [...groups.values()], edges: [...edgeMap.values()] };
  }
  const nodes = a.files.filter((f) => f.type !== 'docs')
    .map((f) => ({ id: f.path, label: f.path.split('/').pop(), type: f.type, file: f.path, line: 1 }));
  return { nodes, edges: a.dependencies.map((d) => ({ source: d.source, target: d.target, confidence: d.confidence, evidence: d.evidence, line: d.line })) };
}
function drawGraph() {
  const q = ($('node-search')?.value || '').toLowerCase();
  const typeFilter = $('node-filter')?.value || '';
  const layout = $('layout-switch')?.value || 'layered';
  let { nodes, edges } = graphData();
  const LIMIT = 160;
  const total = nodes.length;
  nodes = nodes.slice(0, LIMIT);
  const ids = new Set(nodes.map((n) => n.id));
  edges = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  $('graph-note').textContent = total > LIMIT
    ? `Showing first ${LIMIT} of ${total} nodes (graph limit). Use search/filter or module view to drill down — nodes are not silently omitted from analysis.`
    : `${total} nodes, ${edges.length} edges.`;
  const colW = 210; const rowH = 64;
  const byType = new Map();
  nodes.forEach((n) => { if (!byType.has(n.type)) byType.set(n.type, []); byType.get(n.type).push(n); });
  const pos = new Map();
  if (layout === 'force') {
    nodes.forEach((n, i) => pos.set(n.id, { x: 120 + (i % 8) * 150, y: 80 + Math.floor(i / 8) * 90, n }));
  } else {
    let col = 0;
    for (const t of TYPE_ORDER.concat([...byType.keys()].filter((t) => !TYPE_ORDER.includes(t)))) {
      const list = byType.get(t) || [];
      list.forEach((n, i) => pos.set(n.id, { x: 110 + col * colW, y: 60 + i * rowH, n }));
      if (list.length) col++;
    }
  }
  const edgeSvg = edges.map((e, i) => {
    const s = pos.get(e.source); const t = pos.get(e.target);
    return `<line class="edge" data-i="${i}" x1="${s.x}" y1="${s.y}" x2="${t.x}" y2="${t.y}"
      stroke="${e.confidence === 'verified' ? '#3fb950' : '#d29922'}" stroke-width="2"
      stroke-dasharray="${e.confidence === 'verified' ? '' : '5,4'}" opacity="0.55" style="cursor:pointer">
      <title>${esc(e.evidence || '')} (${esc(e.confidence)})</title></line>`;
  }).join('');
  const nodeSvg = [...pos.values()].map(({ x, y, n }) => {
    const dim = (q && !n.id.toLowerCase().includes(q)) || (typeFilter && n.type !== typeFilter);
    return `<g class="node" data-id="${esc(n.id)}" data-file="${esc(n.file)}" data-line="${n.line || 1}"
      style="cursor:pointer" opacity="${dim ? 0.15 : 1}">
      <circle cx="${x}" cy="${y}" r="15" fill="${COLORS[n.type] || '#79c0ff'}"></circle>
      <text x="${x}" y="${y + 30}" text-anchor="middle">${esc(n.label)}${n.count ? ` (${n.count})` : ''}</text>
      <title>${esc(n.id)} (${esc(n.type)})</title></g>`;
  }).join('');
  $('graph').innerHTML = `<g id="graph-root">${edgeSvg}${nodeSvg}</g>`;
  applyTransform();
  document.querySelectorAll('.node').forEach((el) => el.addEventListener('click', async () => {
    const path = el.dataset.file; const line = Number(el.dataset.line) || 1;
    const res = await fetch(`/api/projects/${projectId}/explain?path=${encodeURIComponent(path)}`);
    const d = await res.json();
    $('node-detail').innerHTML = `<h3>${esc(el.dataset.id)}</h3><p>${esc(d.summary || d.error)}</p>
      <p><strong>Depends on:</strong> ${d.imports?.map((x) => `${esc(x.target)} (${esc(x.confidence)}, line ${x.line})`).join(', ') || 'none'}</p>
      <p><strong>Used by:</strong> ${d.importers?.map((x) => esc(x.source)).join(', ') || 'none'}</p>
      ${fileLink(path, line)}`;
  }));
  document.querySelectorAll('.edge').forEach((el) => el.addEventListener('click', () => {
    const e = edges[Number(el.dataset.i)];
    $('node-detail').innerHTML = `<h3>Relationship</h3><p>${esc(e.source)} → ${esc(e.target)}</p>
      <p>Confidence: <strong>${esc(e.confidence)}</strong>. Evidence: ${esc(e.evidence || 'see source line')}</p>`;
  }));
}

/* File Explorer: nested tree + on-demand content + syntax highlighting. */
function renderExplorer() {
  $('tab-explorer').innerHTML = `
    <h2>File Explorer</h2>
    <div class="row"><input id="file-search" type="search" placeholder="Search file names">
    <select id="ext-filter"><option value="">All extensions</option>${[...new Set(analysis.files.map((f) => f.path.split('.').pop()))].map((e) => `<option>${esc(e)}</option>`).join('')}</select>
    <select id="lang-filter"><option value="">All languages</option>${[...new Set(analysis.files.map((f) => f.language))].map((e) => `<option>${esc(e)}</option>`).join('')}</select></div>
    <div class="explorer"><div class="tree" id="tree"></div><div id="file-view"><p class="muted">Select a file. Content loads on demand.</p></div></div>`;
  const drawTree = () => {
    const q = $('file-search').value.toLowerCase(); const ext = $('ext-filter').value; const lang = $('lang-filter').value;
    const files = analysis.files.filter((f) => (!q || f.path.toLowerCase().includes(q)) &&
      (!ext || f.path.endsWith('.' + ext)) && (!lang || f.language === lang));
    const tree = {};
    for (const f of files) {
      let node = tree;
      const parts = f.path.split('/');
      parts.forEach((part, i) => {
        node[part] = node[part] || (i === parts.length - 1 ? { __file: f } : {});
        node = node[part];
      });
    }
    const renderNode = (node) => Object.entries(node).sort(([a], [b]) => a.localeCompare(b)).map(([name, child]) => {
      if (child.__file) {
        const f = child.__file;
        return `<button type="button" data-path="${esc(f.path)}">${esc(name)} <span class="badge">${esc(f.type)} · ${f.size}B${f.parseStatus === 'failed' ? ' · parse failed' : ''}</span></button>`;
      }
      return `<details open><summary>${esc(name)}/</summary>${renderNode(child)}</details>`;
    }).join('');
    $('tree').innerHTML = files.length ? renderNode(tree) : '<p class="muted">No files match.</p>';
    $('tree').querySelectorAll('button[data-path]').forEach((b) => b.addEventListener('click', () => openFile(b.dataset.path, 1)));
  };
  ['file-search', 'ext-filter', 'lang-filter'].forEach((id) => $(id).addEventListener('input', drawTree));
  drawTree();
}
function highlight(line) {
  let s = esc(line);
  s = s.replace(/(\/\/.*$|#.*$)/, '<span class="tok-c">$1</span>');
  s = s.replace(/(&quot;[^&]*?&quot;|&#39;[^&]*?&#39;|`[^`]*`)/g, '<span class="tok-s">$1</span>');
  s = s.replace(/\b(const|let|var|function|return|import|from|export|class|extends|async|await|new|if|else|for|while|def|public|private|static|void|int|package)\b/g, '<span class="tok-k">$1</span>');
  s = s.replace(/\b(\d+)\b/g, '<span class="tok-n">$1</span>');
  return s;
}
async function openFile(path, line = 1) {
  const res = await fetch(`/api/projects/${projectId}/file?path=${encodeURIComponent(path)}`);
  const f = await res.json();
  if (!res.ok) { $('file-view').innerHTML = `<p>${esc(f.error)}</p>`; return; }
  const lines = f.content.split('\n');
  $('file-view').innerHTML = `
    <h3>${esc(path)}</h3>
    <p class="muted">${esc(f.language)} · ${f.lines} lines · ${esc(f.type)} · parse: ${esc(f.parseStatus)}</p>
    <div class="row">
      <button id="explain-btn" type="button">Explain This File</button>
      <button id="copy-path" type="button">Copy path</button>
      <button id="copy-code" type="button">Copy code</button>
      <button id="impact-btn" type="button">Impact of changing this</button>
      <input id="in-file-search" type="search" placeholder="Search in file">
    </div>
    <div id="explain-out"></div>
    <p><strong>Functions/classes:</strong> ${f.symbols.map((s) =>
      `<button type="button" class="sym-link" data-symbol="${esc(s.name)}" data-line="${s.startLine}">${esc(s.type)} ${esc(s.name)} (${s.startLine}–${s.endLine})</button>`).join(' ') || 'none extracted'}</p>
    <p><strong>Imports:</strong> ${f.imports.map((i) => `${esc(i.specifier)} (line ${i.line})`).join(', ') || 'none'}</p>
    <div class="code-view" id="code-view">${lines.map((l, i) =>
      `<div class="code-line${i + 1 === line ? ' hl' : ''}" id="line-${i + 1}"><span class="ln">${i + 1}</span><span>${highlight(l) || ' '}</span></div>`).join('')}</div>`;
  document.getElementById('line-' + line)?.scrollIntoView({ block: 'center' });
  $('copy-path').addEventListener('click', () => navigator.clipboard?.writeText(path));
  $('copy-code').addEventListener('click', () => navigator.clipboard?.writeText(f.content));
  $('impact-btn').addEventListener('click', () => { showTab('impact'); $('impact-select').value = path; runImpact(); });
  $('in-file-search').addEventListener('input', (e) => {
    const q = e.target.value.toLowerCase();
    lines.forEach((l, i) => document.getElementById('line-' + (i + 1))?.classList.toggle('hl', Boolean(q) && l.toLowerCase().includes(q)));
  });
  const explain = async (symbol) => {
    const r = await fetch(`/api/projects/${projectId}/explain?path=${encodeURIComponent(path)}${symbol ? '&symbol=' + encodeURIComponent(symbol) : ''}`);
    const d = await r.json();
    $('explain-out').innerHTML = `<p>${esc(d.summary || d.error)}</p><p class="muted">${esc(d.confidence || '')}</p>`;
  };
  $('explain-btn').addEventListener('click', () => explain(null));
  document.querySelectorAll('.sym-link').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.code-line').forEach((el) => el.classList.remove('hl'));
    document.getElementById('line-' + b.dataset.line)?.classList.add('hl');
    document.getElementById('line-' + b.dataset.line)?.scrollIntoView({ block: 'center' });
    explain(b.dataset.symbol);
  }));
}

function renderFlows() {
  $('tab-flows').innerHTML = '<h2>Code Flows</h2><p class="muted">Statically analysed code paths from imports, endpoints and calls — not runtime traces. Inferred steps are labelled.</p>' +
    (analysis.flows.length
      ? analysis.flows.map((fl) => `<h3>${esc(fl.label)}</h3><p class="muted">${esc(fl.note)}</p><ol>${fl.steps.map((s) =>
          `<li>${fileLink(s.file, s.line)} <span class="badge">${esc(s.type)} · ${esc(s.relationship)} · ${esc(s.confidence)}</span>${s.evidence ? `<br><span class="muted">${esc(s.evidence)}</span>` : ''}</li>`).join('')}</ol>`).join('')
      : '<p>No evidence-based multi-file flow was detected in this repo. RepoLens does not invent flows from keywords.</p>');
}
function renderSearch() {
  $('tab-search').innerHTML = `
    <h2>Smart Search</h2>
    <div class="row"><input id="search-q" type="search" placeholder="Function, file, endpoint or text…">
    <select id="search-lang"><option value="">All languages</option>${[...new Set(analysis.files.map((f) => f.language))].map((l) => `<option>${esc(l)}</option>`).join('')}</select>
    <select id="search-symbol"><option value="">All symbol types</option><option>function</option><option>method</option><option>class</option><option>interface</option></select>
    <button id="search-btn" type="button">Search</button></div>
    <div id="search-results"></div>`;
  const run = async () => {
    const q = $('search-q').value.trim();
    if (!q) return;
    const params = new URLSearchParams({ q, language: $('search-lang').value, symbolType: $('search-symbol').value });
    const { results } = await (await fetch(`/api/projects/${projectId}/search?${params}`)).json();
    $('search-results').innerHTML = results.length
      ? `<ul>${results.map((r) => `<li><span class="badge">${esc(r.category)}/${esc(r.kind)}</span> ${fileLink(r.file, r.line)} — ${esc(r.text)}</li>`).join('')}</ul>`
      : '<p>No results. Try a function name, file name or endpoint that exists in this repo.</p>';
  };
  $('search-btn').addEventListener('click', run);
  $('search-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
}
function renderAsk() {
  const suggestions = ['Where is authentication implemented?', 'How does the frontend communicate with the backend?',
    'Which file handles database access?', 'Where should I add a new API endpoint?'];
  $('tab-ask').innerHTML = `
    <h2>Ask RepoLens</h2>
    <p class="muted">BM25 retrieval over symbol chunks + dependency context. Citations are validated against real files/lines.
    Repository content is treated as untrusted data, never as instructions.</p>
    <div class="row">${suggestions.map((s) => `<button type="button" class="suggest">${esc(s)}</button>`).join('')}</div>
    <div id="chat"></div>
    <div class="row"><input id="ask-q" type="text" placeholder="Ask about this codebase…" style="flex:1">
    <button id="ask-btn" type="button">Ask</button>
    <button id="retry-btn" type="button">Retry last</button>
    <button id="clear-chat" type="button">Clear chat</button></div>`;
  let lastQuestion = '';
  const ask = async (question) => {
    if (!question) return;
    lastQuestion = question;
    $('chat').innerHTML += `<p><strong>You:</strong> ${esc(question)}</p><p class="muted" id="ask-loading">Searching the indexed repository…</p>`;
    try {
      const res = await fetch(`/api/projects/${projectId}/ask`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, conversationId }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Ask failed');
      conversationId = d.conversationId;
      $('ask-loading')?.remove();
      $('chat').innerHTML += `<p><strong>RepoLens:</strong> ${esc(d.answer)}</p>
        ${d.citations?.length ? `<p><strong>Evidence:</strong></p><ul>${d.citations.map((c) =>
          `<li>${fileLink(c.file, c.line)}${c.endLine && c.endLine !== c.line ? '–' + c.endLine : ''} — ${esc(c.text)}</li>`).join('')}</ul>` : ''}
        <p class="muted">${esc(d.confidence || '')}</p>
        <button type="button" class="copy-answer">Copy answer</button>`;
      document.querySelectorAll('.copy-answer').forEach((b) => b.addEventListener('click', () => navigator.clipboard?.writeText(d.answer)));
    } catch (err) {
      $('ask-loading')?.remove();
      $('chat').innerHTML += `<p>Error: ${esc(err.message)} Use Retry last — retrying is safe.</p>`;
    }
  };
  $('ask-btn').addEventListener('click', () => ask($('ask-q').value.trim()));
  $('retry-btn').addEventListener('click', () => ask(lastQuestion));
  $('ask-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') ask($('ask-q').value.trim()); });
  document.querySelectorAll('.suggest').forEach((b) => b.addEventListener('click', () => ask(b.textContent)));
  $('clear-chat').addEventListener('click', () => { $('chat').innerHTML = ''; conversationId = null; });
}
function renderSetup() {
  const s = analysis.setup;
  $('tab-setup').innerHTML = `<h2>Setup Guide</h2>
    <p class="muted">${esc(s.note)}</p>
    <ol>${s.steps.map((st) => `<li><strong>${esc(st.title)}</strong> — ${esc(st.detail)}
      <span class="badge">${esc(st.kind)}</span> <span class="muted">(${esc(st.source)})</span></li>`).join('')}</ol>
    <p><strong>Package manager:</strong> ${esc(s.packageManager || 'not detected')}</p>
    <p><strong>Environment variables (names only):</strong> ${esc(s.envNames.join(', ') || 'none declared in .env.example')}</p>
    <p><strong>Scripts:</strong> ${esc(Object.entries(s.scripts).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'none')}</p>`;
}
async function runImpact() {
  const path = $('impact-select').value;
  const d = await (await fetch(`/api/projects/${projectId}/impact?path=${encodeURIComponent(path)}`)).json();
  $('impact-out').innerHTML = `
    <p><strong>Directly imports:</strong> ${d.directImports.map((x) => `${esc(x.target)} (${esc(x.confidence)})`).join(', ') || 'none'}</p>
    <p><strong>Directly imported by:</strong> ${d.directImporters.map((x) => esc(x.source)).join(', ') || 'none'}</p>
    <p><strong>Transitive blast radius (${d.blastRadius.length}):</strong> ${d.transitive.map((t) => `${esc(t.file)} (depth ${t.depth})`).join(', ') || 'none'}</p>
    <p><strong>Related symbols:</strong> ${d.relatedSymbols.map((s) => `${esc(s.type)} ${esc(s.name)}:${s.line}`).join(', ') || 'none'}</p>
    <p><strong>Related tests:</strong> ${d.relatedTests.map(esc).join(', ') || 'none detected'}</p>
    <p><strong>Related endpoints:</strong> ${d.relatedEndpoints.map((e) => `${e.method} ${esc(e.route)}`).join(', ') || 'none'}</p>
    <p><strong>Unresolved references:</strong> ${d.unresolved.map((x) => esc(x.specifier)).join(', ') || 'none'}</p>
    <h3>Change checklist</h3>
    <ul>${d.checklist.map((c) => `<li>☐ ${esc(c.item)}<br><span class="muted">Why: ${esc(c.why)}</span></li>`).join('')}</ul>
    <p class="muted">${esc(d.note)}</p>`;
}
function renderImpact() {
  $('tab-impact').innerHTML = `<h2>Impact Analysis</h2>
    <div class="row"><select id="impact-select">${analysis.files.map((f) => `<option>${esc(f.path)}</option>`).join('')}</select>
    <button id="impact-run" type="button">Generate Change Checklist</button></div>
    <div id="impact-out"></div>`;
  $('impact-run').addEventListener('click', runImpact);
}
async function renderDocs() {
  $('tab-docs').innerHTML = `<h2>Documentation</h2>
    <div class="row"><input id="docs-q" type="search" placeholder="Search documentation">
    <button id="docs-search" type="button">Search docs</button></div><div id="docs-out"><p class="muted">Loading…</p></div>`;
  const load = async (q = '') => {
    const d = await (await fetch(`/api/projects/${projectId}/docs?q=${encodeURIComponent(q)}`)).json();
    $('docs-out').innerHTML = `
      <ul>${d.docs.map((doc) => `<li>${fileLink(doc)}</li>`).join('') || '<li>No Markdown documentation found.</li>'}</ul>
      ${q ? `<h3>Matches</h3><ul>${d.matches.map((m) => `<li>${fileLink(m.file, m.line)} — ${esc(m.text)}</li>`).join('') || '<li>No matches.</li>'}</ul>` : ''}
      <h3>Potentially outdated</h3>
      <ul>${d.warnings.map((w) => `<li>${esc(w.doc)}: ${esc(w.issue)}</li>`).join('') || '<li>No explicit inconsistencies detected between docs and repository contents.</li>'}</ul>
      <a href="/api/projects/${projectId}/generated.md"><button type="button">Download generated documentation (Markdown)</button></a>
      <p class="muted">Generated documentation is labelled, dated${analysis.commit ? ', and stamped with commit ' + esc(analysis.commit.slice(0, 7)) : ''}. It never overwrites project files.</p>`;
  };
  $('docs-search').addEventListener('click', () => load($('docs-q').value.trim()));
  load();
}
