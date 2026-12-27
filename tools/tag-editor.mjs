import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PROJECTS_DIR = path.join(ROOT, 'src', 'content-data', 'projects');

const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function listManifestFiles() {
  if (!fs.existsSync(PROJECTS_DIR)) return [];
  const entries = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true });
  return entries
    .filter((d) => d.isDirectory())
    .map((d) => ({
      dirSlug: d.name,
      filePath: path.join(PROJECTS_DIR, d.name, 'manifest.json'),
    }))
    .filter((item) => fs.existsSync(item.filePath));
}

function loadProjects() {
  return listManifestFiles().map(({ dirSlug, filePath }) => {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const images = Array.isArray(raw.images) ? raw.images : [];
    return {
      dirSlug,
      slug: raw.slug || dirSlug,
      title: raw.title || dirSlug,
      categorySlug: raw.categorySlug || '',
      folderSlug: raw.folderSlug || '',
      hidden: Boolean(raw.hidden),
      cover: raw.cover || '',
      images: images.map((img, idx) => ({
        index: idx,
        file: img.file || '',
        alt: img.alt || '',
        caption: img.caption || '',
        tags: Array.isArray(img.tags) ? img.tags : [],
      })),
    };
  });
}

function saveProjects(updates) {
  const bySlug = new Map(updates.map((u) => [u.dirSlug, u]));
  for (const { dirSlug, filePath } of listManifestFiles()) {
    const update = bySlug.get(dirSlug);
    if (!update) continue;

    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (Array.isArray(raw.images) && Array.isArray(update.images)) {
      for (const imgUpdate of update.images) {
        const i = Number(imgUpdate.index);
        if (Number.isInteger(i) && raw.images[i]) {
          const cleaned = Array.from(
            new Set(
              (imgUpdate.tags || [])
                .map((t) => String(t).trim().toLowerCase().replace(/\s+/g, '-'))
                .filter(Boolean)
            )
          ).sort();
          raw.images[i].tags = cleaned;
        }
      }
    }
    fs.writeFileSync(filePath, JSON.stringify(raw, null, 2) + '\n', 'utf8');
  }
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

const HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Local Manifest Tag Editor</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 0; background: #18161a; color: #f6efe6; display: grid; grid-template-columns: 280px 1fr; min-height: 100vh; }
    aside { border-right: 1px solid #332d38; padding: 16px; overflow-y: auto; }
    main { padding: 20px 24px; overflow-y: auto; }
    .proj-btn { display: block; width: 100%; text-align: left; background: none; color: inherit; border: 1px solid transparent; padding: 8px 10px; border-radius: 6px; cursor: pointer; margin-bottom: 4px; }
    .proj-btn.active { background: #2c2430; border-color: #ff932d; }
    .toolbar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 16px; }
    button { background: #ff932d; color: #1b141c; border: none; padding: 8px 14px; border-radius: 999px; font-weight: 600; cursor: pointer; }
    button.secondary { background: #2d2732; color: #f6efe6; border: 1px solid #4a4152; }
    input[type="text"] { background: #242029; color: #f6efe6; border: 1px solid #4a4152; padding: 7px 10px; border-radius: 6px; }
    .warnings { background: #2c2118; border: 1px solid #ff932d; border-radius: 8px; padding: 12px 14px; margin-bottom: 18px; }
    .img-card { display: grid; grid-template-columns: 140px 1fr; gap: 16px; background: #221e26; border: 1px solid #352f3b; border-radius: 10px; padding: 12px; margin-bottom: 12px; }
    .img-card img { width: 140px; height: 105px; object-fit: cover; border-radius: 6px; background: #141216; }
    .tags { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0; }
    .tag { display: inline-flex; align-items: center; gap: 6px; background: #342d3b; padding: 4px 9px; border-radius: 999px; font-size: 0.88rem; }
    .tag button { background: none; color: #ffb870; padding: 0; font-size: 1rem; }
    .muted { color: #b9aebc; font-size: 0.85rem; }
  </style>
</head>
<body>
  <aside>
    <h3 style="margin-top:0">Projects</h3>
    <div id="project-list"></div>
  </aside>
  <main>
    <div class="toolbar">
      <button id="save-btn">Save All Manifests</button>
      <span id="status" class="muted"></span>
    </div>

    <div class="warnings" id="warnings-box" hidden>
      <strong>Near-match tag warnings:</strong>
      <ul id="warnings-list" style="margin:6px 0 0"></ul>
    </div>

    <div class="toolbar" style="background:#221e26;padding:12px;border-radius:8px;">
      <strong>Bulk edit selected images:</strong>
      <input id="bulk-input" type="text" list="all-tags-list" placeholder="tag name" />
      <button class="secondary" id="bulk-add">Add to selected</button>
      <button class="secondary" id="bulk-remove">Remove from selected</button>
      <button class="secondary" id="select-all">Toggle select all</button>
    </div>

    <datalist id="all-tags-list"></datalist>
    <div id="editor"></div>
  </main>

  <script>
    let projects = [];
    let activeSlug = null;
    const selectedKeys = new Set();

    function normalizeTag(raw) {
      return String(raw || '').trim().toLowerCase().replace(/\\s+/g, '-');
    }

    function levenshtein(a, b) {
      const m = a.length, n = b.length;
      const dp = Array.from({ length: m + 1 }, (_, i) => [i]);
      for (let j = 1; j <= n; j++) dp[0][j] = j;
      for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
          dp[i][j] = a[i - 1] === b[j - 1]
            ? dp[i - 1][j - 1]
            : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
        }
      }
      return dp[m][n];
    }

    function getAllTags() {
      const set = new Set();
      for (const p of projects) {
        for (const img of p.images) {
          for (const t of img.tags) set.add(normalizeTag(t));
        }
      }
      return Array.from(set).filter(Boolean).sort();
    }

    function renderWarnings() {
      const tags = getAllTags();
      const pairs = [];
      for (let i = 0; i < tags.length; i++) {
        for (let j = i + 1; j < tags.length; j++) {
          const d = levenshtein(tags[i], tags[j]);
          if (d > 0 && d <= 2 && Math.max(tags[i].length, tags[j].length) >= 4) {
            pairs.push(\`"\${tags[i]}" ↔ "\${tags[j]}" (distance \${d})\`);
          }
        }
      }
      const box = document.getElementById('warnings-box');
      const list = document.getElementById('warnings-list');
      box.hidden = pairs.length === 0;
      list.innerHTML = pairs.map((x) => \`<li>\${x}</li>\`).join('');
    }

    function renderDatalist() {
      const tags = getAllTags();
      document.getElementById('all-tags-list').innerHTML =
        tags.map((t) => \`<option value="\${t}"></option>\`).join('');
    }

    function addTagToImage(proj, img, rawValue) {
      const tag = normalizeTag(rawValue);
      if (!tag) return;
      const existing = new Set(img.tags.map(normalizeTag));
      if (!existing.has(tag)) {
        img.tags = [...img.tags, tag].sort();
      }
      renderAll();
    }

    function removeTagFromImage(img, tagToRemove) {
      img.tags = img.tags.filter((t) => normalizeTag(t) !== normalizeTag(tagToRemove));
      renderAll();
    }

    function renderSidebar() {
      const el = document.getElementById('project-list');
      el.innerHTML = '';
      for (const p of projects) {
        const btn = document.createElement('button');
        btn.className = 'proj-btn' + (p.dirSlug === activeSlug ? ' active' : '');
        btn.textContent = p.title + (p.hidden ? ' (hidden)' : '');
        btn.onclick = () => { activeSlug = p.dirSlug; renderAll(); };
        el.appendChild(btn);
      }
    }

    function renderEditor() {
      const container = document.getElementById('editor');
      const proj = projects.find((p) => p.dirSlug === activeSlug);
      container.innerHTML = '';
      if (!proj) return;

      const heading = document.createElement('h2');
      heading.textContent = \`\${proj.title} (\${proj.categorySlug}/\${proj.folderSlug})\`;
      container.appendChild(heading);

      for (const img of proj.images) {
        const key = \`\${proj.dirSlug}:\${img.index}\`;
        const card = document.createElement('div');
        card.className = 'img-card';

        const imgEl = document.createElement('img');
        imgEl.src = \`/media/\${encodeURIComponent(proj.dirSlug)}/\${encodeURIComponent(img.file)}\`;
        imgEl.alt = img.alt || img.file;

        const body = document.createElement('div');
        const top = document.createElement('div');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = selectedKeys.has(key);
        cb.onchange = () => {
          if (cb.checked) selectedKeys.add(key); else selectedKeys.delete(key);
        };
        top.append(cb, ' ', document.createTextNode(img.caption || img.alt || img.file));

        const tagsDiv = document.createElement('div');
        tagsDiv.className = 'tags';
        for (const t of img.tags) {
          const pill = document.createElement('span');
          pill.className = 'tag';
          pill.append(document.createTextNode(t));
          const rm = document.createElement('button');
          rm.textContent = '×';
          rm.onclick = () => removeTagFromImage(img, t);
          pill.append(rm);
          tagsDiv.append(pill);
        }

        const input = document.createElement('input');
        input.type = 'text';
        input.setAttribute('list', 'all-tags-list');
        input.placeholder = 'Type tag & press Enter...';
        input.onkeydown = (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            addTagToImage(proj, img, input.value);
            input.value = '';
          }
        };

        body.append(top, tagsDiv, input);
        card.append(imgEl, body);
        container.append(card);
      }
    }

    function renderAll() {
      renderDatalist();
      renderWarnings();
      renderSidebar();
      renderEditor();
    }

    document.getElementById('bulk-add').onclick = () => {
      const tag = normalizeTag(document.getElementById('bulk-input').value);
      if (!tag) return;
      for (const key of selectedKeys) {
        const [slug, idxStr] = key.split(':');
        const p = projects.find((x) => x.dirSlug === slug);
        const img = p?.images[Number(idxStr)];
        if (img) addTagToImage(p, img, tag);
      }
    };

    document.getElementById('bulk-remove').onclick = () => {
      const tag = normalizeTag(document.getElementById('bulk-input').value);
      if (!tag) return;
      for (const key of selectedKeys) {
        const [slug, idxStr] = key.split(':');
        const p = projects.find((x) => x.dirSlug === slug);
        const img = p?.images[Number(idxStr)];
        if (img) removeTagFromImage(img, tag);
      }
    };

    document.getElementById('select-all').onclick = () => {
      const proj = projects.find((p) => p.dirSlug === activeSlug);
      if (!proj) return;
      const keys = proj.images.map((img) => \`\${proj.dirSlug}:\${img.index}\`);
      const allSelected = keys.every((k) => selectedKeys.has(k));
      for (const k of keys) {
        if (allSelected) selectedKeys.delete(k); else selectedKeys.add(k);
      }
      renderEditor();
    };

    document.getElementById('save-btn').onclick = async () => {
      const status = document.getElementById('status');
      status.textContent = 'Saving...';
      const res = await fetch('/api/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projects }),
      });
      status.textContent = res.ok ? 'Saved to manifest.json files!' : 'Save failed.';
    };

    (async () => {
      const res = await fetch('/api/projects');
      projects = await res.json();
      activeSlug = projects[0]?.dirSlug ?? null;
      renderAll();
    })();
  </script>
</body>
</html>`;

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');

  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(HTML);
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/projects') {
    sendJson(res, 200, loadProjects());
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/save') {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      try {
        const parsed = JSON.parse(body);
        saveProjects(parsed.projects || []);
        sendJson(res, 200, { ok: true });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: String(err) });
      }
    });
    return;
  }

  if (req.method === 'GET' && url.pathname.startsWith('/media/')) {
    const parts = url.pathname.replace(/^\/media\//, '').split('/').map(decodeURIComponent);
    if (parts.length === 2 && !parts.some((p) => p.includes('..'))) {
      const filePath = path.join(PROJECTS_DIR, parts[0], parts[1]);
      const ext = path.extname(filePath).toLowerCase();
      if (fs.existsSync(filePath) && MIME[ext]) {
        res.writeHead(200, { 'Content-Type': MIME[ext] });
        fs.createReadStream(filePath).pipe(res);
        return;
      }
    }
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(0, '127.0.0.1', () => {
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 4399;
  console.log(`Tag editor running at http://127.0.0.1:${port}`);
});
