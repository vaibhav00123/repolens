'use strict';
/* RepoLens frontend: every control calls the real analysis API. */
let projectId = null;
let analysis = null;
let graphZoom = 1;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

$('theme-toggle').addEventListener('click', () => document.body.classList.toggle('light'));
$('back-btn').addEventListener('click', () => { $('dashboard').hidden = true; $('landing').hidden = false; });

function setStatus(msg) { $('status').textContent = msg; }
function progress(step) {
  const items = $('progress').children;
  $('progress').hidden = false;
  [...items].forEach((li, i) => li.classList.toggle('done', i <= step));
}

async function importProject(promise) {
  setStatus('Analysing…');
  progress(0);
  const timer = setInterval(() => {
    const done = [...$('progress').children].filter((li) => li.classList.contains('done')).length;
    if (done < 7) progress(done);
  }, 400);
  try {
    const res = await promise;
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Import failed.');
    projectId = data.id;
    analysis = data.analysis;
    progress(7);
    setStatus('Analysis completed.');
    renderDashboard();
  } catch (err) {
    setStatus('Error: ' + err.message + ' Fix the input and retry — retrying is safe.');
  } finally {
    clearInterval(timer);
  }
}

$('demo-btn').addEventListener('click', () => importProject(fetch('/api/demo', { method: 'POST' })));
$('analyse-btn').addEventListener('click', () => {
  const url = $('repo-url').value.trim();
  if (!url) return setStatus('Paste a public GitHub URL first, or explore the demo project.');
  importProject(fetch('/api/import/github', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }),
  }));
});
$('zip-input').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  if (!file.name.endsWith('.zip')) return setStatus('Please choose a .zip file.');
  if (file.size > 15 * 1024 * 1024) return setStatus('ZIP is larger than the 15MB limit.');
  importProject(file.arrayBuffer().then((buf) => fetch('/api/import/zip', {
    method: 'POST', headers: { 'x-filename': file.name }, body: buf,
  })));
});

document.querySelectorAll('#tabs button').forEach((btn) => {
  btn.addEventListener('click', () => showTab(btn.dataset.tab));
});
function showTab(name) {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab').forEach((t) => { t.hidden = t.id !== 'tab-' + name; });
}

function renderDashboard() {
  $('landing').hidden = true;
  $('dashboard').hidden = false;
  $('project-name').textContent = analysis.name;
  $('project-meta').textContent = [analysis.owner, analysis.branch, analysis.source].filter(Boolean).join(' · ');
  renderOverview(); renderArchitecture(); renderExplorer(); renderFlows();
  renderSearch(); renderAsk(); renderSetup(); renderImpact(); renderDocs();
  showTab('overview');
}

function fileLink(path) { return `<button type="button" class="file-link" data-path="${esc(path)}">${esc(path)}</button>`; }
document.addEventListener('click', (e) => {
  const link = e.target.closest('.file-link');
  if (link) { showTab('explorer'); openFile(link.dataset.path); }
});

function renderOverview() {
  const a = analysis;
  const langs = Object.entries(a.languages).map(([l, n]) => `${l}: ${n}`).join(', ');
  const important = a.files.filter((f) => ['entry', 'config', 'api'].includes(f.type) || f.path.endsWith('README.md'));
  $('tab-overview').innerHTML = `
    <h2>Overview</h2>
    <div class="grid">
      <div class="stat"><b>${a.totalFiles}</b>Files analysed</div>
      <div class="stat"><b>${a.totalFolders}</b>Folders</div>
      <div class="stat"><b>${esc(a.primaryLanguage)}</b>Primary language</div>
      <div class="stat"><b>${a.dependencies.length}</b>Dependency edges</div>
    </div>
    <p><strong>Languages:</strong> ${esc(langs)}</p>
    <p><strong>Frameworks detected:</strong> ${esc(a.frameworks.join(', ') || 'none detected from manifests')}</p>
    <p><strong>Dependencies:</strong> ${esc(a.packageDependencies.join(', ') || 'none declared')}</p>
    <h3>How this project works</h3>
    <p>Execution appears to start at ${a.entryPoints.map(esc).join(', ') || 'no detected entry point'}.
    ${a.endpoints.length} API endpoint(s) were detected. Components communicate through
    ${a.dependencies.filter((d) => d.confidence === 'verified').length} verified import edge(s)
    and ${a.dependencies.filter((d) => d.confidence === 'inferred').length} inferred edge(s), each labelled in the Architecture tab.</p>
    <h3>Important starting points</h3>
    <ul>${important.map((f) => `<li>${fileLink(f.path)} <span class="badge">${esc(f.type)}</span></li>`).join('') || '<li>None detected</li>'}</ul>
    ${a.truncated ? '<p><strong>Note:</strong> analysis hit the file limit; some files were excluded and are listed below.</p>' : ''}
    <h3>Excluded files (${a.excluded.length})</h3>
    <ul>${a.excluded.slice(0, 30).map((x) => `<li>${esc(x.path)} — ${esc(x.reason)}</li>`).join('') || '<li>None</li>'}</ul>`;
}

function renderArchitecture() {
  const a = analysis;
  const nodes = a.files.filter((f) => f.type !== 'docs');
  const W = 900; const H = 560; const cx = W / 2; const cy = H / 2;
  const pos = new Map(nodes.map((f, i) => {
    const angle = (i / Math.max(nodes.length, 1)) * Math.PI * 2;
    const r = Math.min(cx, cy) - 70;
    return [f.path, { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle), f }];
  }));
  const colors = { entry: '#f0883e', frontend: '#58a6ff', api: '#3fb950', service: '#bc8cff', model: '#f778ba', config: '#d29922', test: '#8b98a5', module: '#79c0ff' };
  const edges = a.dependencies.filter((d) => pos.has(d.source) && pos.has(d.target)).map((d) => {
    const s = pos.get(d.source); const t = pos.get(d.target);
    return `<line x1="${s.x}" y1="${s.y}" x2="${t.x}" y2="${t.y}" stroke="${d.confidence === 'verified' ? '#3fb950' : '#d29922'}" stroke-dasharray="${d.confidence === 'verified' ? '' : '5,4'}" opacity="0.55"><title>${esc(d.evidence)} (${d.confidence})</title></line>`;
  }).join('');
  const circles = [...pos.values()].map(({ x, y, f }) => `
    <g class="node" data-path="${esc(f.path)}" style="cursor:pointer">
      <circle cx="${x}" cy="${y}" r="16" fill="${colors[f.type] || '#79c0ff'}"></circle>
      <text x="${x}" y="${y + 30}" text-anchor="middle">${esc(f.path.split('/').pop())}</text>
      <title>${esc(f.path)} (${esc(f.type)})</title>
    </g>`).join('');
  $('tab-architecture').innerHTML = `
    <h2>Architecture</h2>
    <p class="muted">Solid green = verified import. Dashed amber = inferred (e.g. fetch matched to a route). Click a node for details.</p>
    <div class="row">
      <button id="zoom-in" type="button">Zoom in</button>
      <button id="zoom-out" type="button">Zoom out</button>
      <button id="zoom-fit" type="button">Fit to screen</button>
      <input id="node-search" type="search" placeholder="Search nodes">
      <select id="node-filter"><option value="">All types</option>${[...new Set(nodes.map((f) => f.type))].map((t) => `<option>${esc(t)}</option>`).join('')}</select>
    </div>
    <p>Legend: ${Object.entries(colors).map(([t, c]) => `<span class="badge" style="color:${c}">● ${t}</span>`).join(' ')}</p>
    <div style="overflow:auto"><svg id="graph" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${edges}${circles}</svg></div>
    <div id="node-detail"></div>`;
  const applyZoom = () => { $('graph').setAttribute('width', W * graphZoom); $('graph').setAttribute('height', H * graphZoom); };
  $('zoom-in').addEventListener('click', () => { graphZoom = Math.min(2.5, graphZoom * 1.2); applyZoom(); });
  $('zoom-out').addEventListener('click', () => { graphZoom = Math.max(0.4, graphZoom / 1.2); applyZoom(); });
  $('zoom-fit').addEventListener('click', () => { graphZoom = 1; applyZoom(); });
  const filterNodes = () => {
    const q = $('node-search').value.toLowerCase(); const type = $('node-filter').value;
    document.querySelectorAll('.node').forEach((n) => {
      const f = nodes.find((x) => x.path === n.dataset.path);
      n.style.opacity = (!q || f.path.toLowerCase().includes(q)) && (!type || f.type === type) ? 1 : 0.15;
    });
  };
  $('node-search').addEventListener('input', filterNodes);
  $('node-filter').addEventListener('change', filterNodes);
  document.querySelectorAll('.node').forEach((n) => n.addEventListener('click', async () => {
    const path = n.dataset.path;
    const res = await fetch(`/api/projects/${projectId}/explain?path=${encodeURIComponent(path)}`);
    const d = await res.json();
    $('node-detail').innerHTML = `<h3>${esc(path)}</h3><p>${esc(d.summary || d.error)}</p>
      <p><strong>Depends on:</strong> ${d.imports?.map((x) => esc(x.target)).join(', ') || 'none'}</p>
      <p><strong>Used by:</strong> ${d.importers?.map((x) => esc(x.source)).join(', ') || 'none'}</p>
      ${fileLink(path)}`;
  }));
}

function renderExplorer() {
  $('tab-explorer').innerHTML = `
    <h2>File Explorer</h2>
    <div class="row"><input id="file-search" type="search" placeholder="Search file names">
    <select id="ext-filter"><option value="">All extensions</option>${[...new Set(analysis.files.map((f) => f.path.split('.').pop()))].map((e) => `<option>${esc(e)}</option>`).join('')}</select></div>
    <div class="explorer"><div class="tree" id="tree"></div><div id="file-view"><p class="muted">Select a file.</p></div></div>`;
  const drawTree = () => {
    const q = $('file-search').value.toLowerCase(); const ext = $('ext-filter').value;
    $('tree').innerHTML = analysis.files
      .filter((f) => (!q || f.path.toLowerCase().includes(q)) && (!ext || f.path.endsWith('.' + ext)))
      .map((f) => `<button type="button" data-path="${esc(f.path)}">${esc(f.path)} <span class="badge">${esc(f.type)}</span></button>`).join('')
      || '<p class="muted">No files match.</p>';
    $('tree').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => openFile(b.dataset.path)));
  };
  $('file-search').addEventListener('input', drawTree);
  $('ext-filter').addEventListener('change', drawTree);
  drawTree();
}

async function openFile(path) {
  const f = analysis.files.find((x) => x.path === path);
  if (!f) return;
  const numbered = f.content.split('\n').map((l, i) => `${String(i + 1).padStart(4)}  ${l}`).join('\n');
  $('file-view').innerHTML = `
    <h3>${esc(path)}</h3>
    <p class="muted">${esc(f.language)} · ${f.lines} lines · ${f.size} bytes · ${esc(f.type)}</p>
    <div class="row">
      <button id="explain-btn" type="button">Explain This File</button>
      <button id="copy-path" type="button">Copy path</button>
      <button id="impact-btn" type="button">Impact of changing this</button>
    </div>
    <div id="explain-out"></div>
    <p><strong>Functions/classes:</strong> ${f.symbols.map((s) => `${esc(s.name)} (line ${s.line})`).join(', ') || 'none detected'}</p>
    <p><strong>Imports:</strong> ${f.imports.map((i) => esc(i.specifier)).join(', ') || 'none'}</p>
    <pre>${esc(numbered)}</pre>`;
  $('copy-path').addEventListener('click', () => navigator.clipboard?.writeText(path));
  $('impact-btn').addEventListener('click', () => { showTab('impact'); $('impact-select').value = path; runImpact(); });
  $('explain-btn').addEventListener('click', async () => {
    const res = await fetch(`/api/projects/${projectId}/explain?path=${encodeURIComponent(path)}`);
    const d = await res.json();
    $('explain-out').innerHTML = `<p>${esc(d.summary || d.error)}</p><p class="muted">${esc(d.confidence || '')}</p>`;
  });
}

function renderFlows() {
  $('tab-flows').innerHTML = '<h2>Code Flows</h2>' + (analysis.flows.length
    ? analysis.flows.map((fl) => `<h3>${esc(fl.label)}</h3><p class="muted">${esc(fl.note)}</p><ol>${fl.steps.map((s) => `<li>${fileLink(s.file)} <span class="badge">${esc(s.type)} · ${esc(s.confidence)}</span></li>`).join('')}</ol>`).join('')
    : '<p>No multi-file flows were detected from keyword and dependency evidence in this repo.</p>');
}

function renderSearch() {
  $('tab-search').innerHTML = `
    <h2>Smart Search</h2>
    <div class="row"><input id="search-q" type="search" placeholder="Function, file, endpoint or text…">
    <button id="search-btn" type="button">Search</button></div>
    <div id="search-results"></div>`;
  const run = async () => {
    const q = $('search-q').value.trim();
    if (!q) return;
    const res = await fetch(`/api/projects/${projectId}/search?q=${encodeURIComponent(q)}`);
    const { results } = await res.json();
    $('search-results').innerHTML = results.length
      ? `<ul>${results.map((r) => `<li><span class="badge">${esc(r.kind)}</span> ${fileLink(r.file)}:${r.line} — ${esc(r.text)}</li>`).join('')}</ul>`
      : '<p>No results. Try a function name, file name or endpoint that exists in this repo.</p>';
  };
  $('search-btn').addEventListener('click', run);
  $('search-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
}

function renderAsk() {
  const suggestions = ['Where is authentication implemented?', 'How does the frontend communicate with the backend?', 'Which file handles database access?', 'Where should I add a new API endpoint?'];
  $('tab-ask').innerHTML = `
    <h2>Ask RepoLens</h2>
    <div class="row">${suggestions.map((s) => `<button type="button" class="suggest">${esc(s)}</button>`).join('')}</div>
    <div id="chat"></div>
    <div class="row"><input id="ask-q" type="text" placeholder="Ask about this codebase…" style="flex:1">
    <button id="ask-btn" type="button">Ask</button>
    <button id="clear-chat" type="button">Clear chat</button></div>`;
  const ask = async (question) => {
    if (!question) return;
    $('chat').innerHTML += `<p><strong>You:</strong> ${esc(question)}</p><p class="muted">Searching the indexed repository…</p>`;
    const res = await fetch(`/api/projects/${projectId}/ask`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question }),
    });
    const d = await res.json();
    $('chat').lastElementChild.remove();
    $('chat').innerHTML += `<p><strong>RepoLens:</strong> ${esc(d.answer)}</p>
      ${d.citations?.length ? `<ul>${d.citations.map((c) => `<li>${fileLink(c.file)}:${c.line} — ${esc(c.text)}</li>`).join('')}</ul>` : ''}
      <p class="muted">${esc(d.confidence || '')}</p>`;
  };
  $('ask-btn').addEventListener('click', () => ask($('ask-q').value.trim()));
  $('ask-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') ask($('ask-q').value.trim()); });
  document.querySelectorAll('.suggest').forEach((b) => b.addEventListener('click', () => ask(b.textContent)));
  $('clear-chat').addEventListener('click', () => { $('chat').innerHTML = ''; });
}

function renderSetup() {
  const s = analysis.setup;
  $('tab-setup').innerHTML = `<h2>Setup Guide</h2>
    <p class="muted">Generated from repository configuration. Steps marked manual could not be verified from config.</p>
    <ol>${s.steps.map((st) => `<li><strong>${esc(st.title)}</strong> — ${esc(st.detail)} ${st.verified ? '<span class="badge">verified from config</span>' : '<span class="badge">manual verification</span>'}</li>`).join('')}</ol>
    <p><strong>Environment variables (names only):</strong> ${esc(s.envNames.join(', ') || 'none declared in .env.example')}</p>
    <p><strong>Scripts:</strong> ${esc(Object.entries(s.scripts).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'none')}</p>`;
}

async function runImpact() {
  const path = $('impact-select').value;
  const res = await fetch(`/api/projects/${projectId}/impact?path=${encodeURIComponent(path)}`);
  const d = await res.json();
  $('impact-out').innerHTML = `
    <p><strong>Directly imports:</strong> ${d.directImports.map((x) => esc(x.target)).join(', ') || 'none'}</p>
    <p><strong>Directly imported by:</strong> ${d.directImporters.map((x) => esc(x.source)).join(', ') || 'none'}</p>
    <p><strong>Blast radius (${d.blastRadius.length} downstream files):</strong> ${d.blastRadius.map(esc).join(', ') || 'none'}</p>
    <p><strong>Related tests:</strong> ${d.relatedTests.map(esc).join(', ') || 'none detected'}</p>
    <p><strong>Related endpoints:</strong> ${d.relatedEndpoints.map((e) => `${e.method} ${esc(e.route)}`).join(', ') || 'none'}</p>
    <h3>Change checklist</h3>
    <ul>${d.checklist.map((c) => `<li>☐ ${esc(c)}</li>`).join('')}</ul>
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
  $('tab-docs').innerHTML = '<h2>Documentation</h2><p class="muted">Loading…</p>';
  const res = await fetch(`/api/projects/${projectId}/docs`);
  const d = await res.json();
  $('tab-docs').innerHTML = `<h2>Documentation</h2>
    <ul>${d.docs.map((doc) => `<li>${fileLink(doc)}</li>`).join('') || '<li>No Markdown documentation found.</li>'}</ul>
    <h3>Potentially outdated</h3>
    <ul>${d.warnings.map((w) => `<li>${esc(w.doc)}: ${esc(w.issue)}</li>`).join('') || '<li>No inconsistencies detected between docs and repository contents.</li>'}</ul>
    <a href="/api/projects/${projectId}/generated.md"><button type="button">Download generated documentation (Markdown)</button></a>
    <p class="muted">Generated documentation is labelled as generated and does not overwrite project files.</p>`;
}
