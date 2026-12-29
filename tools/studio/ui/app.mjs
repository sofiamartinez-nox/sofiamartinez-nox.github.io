import { createMarkdownEditor } from './markdown-bar.mjs';

let taxonomy = [];
let projects = [];
let activeSlug = null;
let isCreatingProject = false;
let stagedImages = [];
let npSoftware = [];
let npPlacements = [];
let npSeparateCover = null;
let npSelectedCover = '';
const selectedKeys = new Set();



const IGNORED_PAIRS_KEY = 'nox_ignored_tag_pairs';
const ignoredPairs = new Set();

function pairKey(a, b) {
  const x = normalizeTag(a);
  const y = normalizeTag(b);
  return [x, y].sort().join('||');
}

function saveIgnoredPairs() {
  localStorage.setItem(IGNORED_PAIRS_KEY, JSON.stringify(Array.from(ignoredPairs)));
}

async function mergeTags(fromTag, toTag) {
  let changedProjects = [];
  for (const p of projects) {
    let touched = false;
    for (const img of p.images) {
      const normalized = img.tags.map(normalizeTag);
      if (normalized.includes(fromTag)) {
        const next = normalized
          .map((t) => (t === fromTag ? toTag : t))
          .filter(Boolean);
        img.tags = Array.from(new Set(next)).sort();
        touched = true;
      }
    }
    if (touched) changedProjects.push(p);
  }

  const status = document.getElementById('status');
  if (changedProjects.length > 0) {
    status.textContent = `Merging "${fromTag}" → "${toTag}"...`;
    const res = await fetch('/api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projects: changedProjects }),
    });
    status.textContent = res.ok
      ? `Merged "${fromTag}" into "${toTag}" across ${changedProjects.length} project(s).`
      : 'Merge failed while saving.';
  }
  renderAll();
}

const npMarkdown = createMarkdownEditor({
  placeholder: 'Write project description in Markdown...',
});
document.getElementById('np-md-mount').append(npMarkdown.el);

function normalizeTag(raw) {
  return String(raw || '').trim().toLowerCase().replace(/\s+/g, '-');
}

function normalizeSoftwareName(raw) {
  return String(raw || '').trim().replace(/\s+/g, ' ');
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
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

function getAllSoftware() {
  const map = new Map();
  for (const p of projects) {
    for (const s of (p.software || [])) {
      const clean = normalizeSoftwareName(s);
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (!map.has(key)) map.set(key, clean);
    }
  }
  for (const s of npSoftware) {
    const clean = normalizeSoftwareName(s);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!map.has(key)) map.set(key, clean);
  }
  return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
}

function resolveOrCreateSoftware(list, rawValue) {
  const clean = normalizeSoftwareName(rawValue);
  if (!clean) return list;
  const allKnown = getAllSoftware();
  const existingMatch = allKnown.find((s) => s.toLowerCase() === clean.toLowerCase());
  const canonical = existingMatch || clean;
  if (!list.some((s) => s.toLowerCase() === canonical.toLowerCase())) {
    return [...list, canonical];
  }
  return list;
}

function renderPlacementPills(containerEl, list, onRemove) {
  containerEl.innerHTML = '';
  list.forEach((pl, idx) => {
    const pill = document.createElement('span');
    pill.className = 'tag';
    pill.append(document.createTextNode(`${pl.categorySlug} / ${pl.folderSlug}`));
    if (list.length > 1) {
      const rm = document.createElement('button');
      rm.textContent = '×';
      rm.onclick = () => onRemove(idx);
      pill.append(rm);
    }
    containerEl.append(pill);
  });
}

async function createTaxonomyEntry({ categoryName, folderName, currentCategorySlug }) {
  const status = document.getElementById('status');
  const res = await fetch('/api/taxonomy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      categoryName: categoryName || undefined,
      categorySlug: categoryName ? undefined : currentCategorySlug,
      folderName: folderName || undefined,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    status.textContent = 'Error: ' + (data.error || 'Could not update categories/folders');
    return null;
  }
  taxonomy = data.taxonomy || taxonomy;
  status.textContent = data.createdCategory
    ? `Added category "${data.categorySlug}" to folders.ts`
    : data.createdFolder
      ? `Added folder "${data.folderSlug}" to "${data.categorySlug}"`
      : `Reused existing "${data.categorySlug}/${data.folderSlug}"`;
  return data;
}

function populateFolderSelect(catSelect, folderSelect, selectedCat, selectedFolder) {
  const cat = taxonomy.find((c) => c.slug === selectedCat) || taxonomy[0];
  if (!cat) return;
  catSelect.innerHTML = taxonomy
    .map((c) => `<option value="${c.slug}" ${c.slug === cat.slug ? 'selected' : ''}>${c.name}</option>`)
    .join('');
  const folders = cat.folders || [];
  const activeFolder = folders.find((f) => f.slug === selectedFolder) || folders[0];
  folderSelect.innerHTML = folders
    .map((f) => `<option value="${f.slug}" ${f.slug === activeFolder?.slug ? 'selected' : ''}>${f.name}</option>`)
    .join('');
}

function renderWarnings() {
  const tags = getAllTags();
  const pairs = [];
  for (let i = 0; i < tags.length; i++) {
    for (let j = i + 1; j < tags.length; j++) {
      const a = tags[i];
      const b = tags[j];
      if (ignoredPairs.has(pairKey(a, b))) continue;
      const d = levenshtein(a, b);
      if (d > 0 && d <= 2 && Math.max(a.length, b.length) >= 4) {
        pairs.push({ a, b, d });
      }
    }
  }

  const box = document.getElementById('warnings-box');
  const list = document.getElementById('warnings-list');
  list.className = 'warnings-list';
  box.hidden = pairs.length === 0;
  list.innerHTML = '';

  for (const { a, b, d } of pairs) {
    const li = document.createElement('li');
    li.className = 'warning-row';

    const label = document.createElement('span');
    label.innerHTML = `<strong>"${a}"</strong> ↔ <strong>"${b}"</strong> <span class="muted">(distance ${d})</span>`;

    const actions = document.createElement('div');
    actions.className = 'warning-actions';

    const mergeToA = document.createElement('button');
    mergeToA.type = 'button';
    mergeToA.className = 'secondary';
    mergeToA.textContent = `Merge into "${a}"`;
    mergeToA.onclick = () => mergeTags(b, a);

    const mergeToB = document.createElement('button');
    mergeToB.type = 'button';
    mergeToB.className = 'secondary';
    mergeToB.textContent = `Merge into "${b}"`;
    mergeToB.onclick = () => mergeTags(a, b);

    const keepBtn = document.createElement('button');
    keepBtn.type = 'button';
    keepBtn.className = 'secondary';
    keepBtn.textContent = 'Keep both';
    keepBtn.onclick = async () => {
      const key = pairKey(a, b);
      ignoredPairs.add(key);
      renderWarnings();

      const pairs = Array.from(ignoredPairs)
        .map((k) => k.split('||'))
        .filter(([x, y]) => x && y);

      const res = await fetch('/api/ignored-tag-pairs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pairs }),
      });

      if (!res.ok) {
        document.getElementById('status').textContent = 'Failed to save ignored tag pair.';
      }
    };

    actions.append(mergeToA, mergeToB, keepBtn);
    li.append(label, actions);
    list.append(li);
  }
}

function renderDatalists() {
  const tags = getAllTags();
  document.getElementById('all-tags-list').innerHTML =
    tags.map((t) => `<option value="${t}"></option>`).join('');

  const software = getAllSoftware();
  document.getElementById('all-software-list').innerHTML =
    software.map((s) => `<option value="${s}"></option>`).join('');
}

function renderNewProjectSoftwareUI() {
  const allSoft = getAllSoftware();
  const sel = document.getElementById('np-software-select');
  sel.innerHTML =
    '<option value="">-- Existing software --</option>' +
    allSoft.map((s) => `<option value="${s}">${s}</option>`).join('');

  const pills = document.getElementById('np-software-pills');
  pills.innerHTML = '';
  for (const s of npSoftware) {
    const pill = document.createElement('span');
    pill.className = 'tag';
    pill.append(document.createTextNode(s));
    const rm = document.createElement('button');
    rm.textContent = '×';
    rm.onclick = () => {
      npSoftware = npSoftware.filter((x) => x !== s);
      renderNewProjectSoftwareUI();
    };
    pill.append(rm);
    pills.append(pill);
  }
}

function renderNewProjectPlacementsUI() {
  const catSel = document.getElementById('np-category');
  const folderSel = document.getElementById('np-folder');
  if (!npPlacements.length && catSel.value && folderSel.value) {
    npPlacements = [{ categorySlug: catSel.value, folderSlug: folderSel.value }];
  }
  renderPlacementPills(
    document.getElementById('np-placement-pills'),
    npPlacements,
    (idx) => {
      npPlacements.splice(idx, 1);
      renderNewProjectPlacementsUI();
    }
  );
}

function renderNewProjectCoverUI() {
  const sel = document.getElementById('np-cover-select');
  const options = [];
  if (npSeparateCover) {
    options.push({ value: `__separate__:${npSeparateCover.file}`, label: `Separate cover: ${npSeparateCover.file}` });
  }
  for (const img of stagedImages) {
    options.push({ value: `image:${img.file}`, label: `Project image: ${img.file}` });
  }

  if (!npSelectedCover && options[0]) npSelectedCover = options[0].value;
  sel.innerHTML = options.length
    ? options.map((o) => `<option value="${o.value}" ${o.value === npSelectedCover ? 'selected' : ''}>${o.label}</option>`).join('')
    : '<option value="">No images staged</option>';

  const preview = document.getElementById('np-cover-preview');
  const isPixel = document.getElementById('np-pixel').checked;
  let src = '';
  if (npSelectedCover.startsWith('__separate__:') && npSeparateCover) {
    src = npSeparateCover.dataBase64;
  } else if (npSelectedCover.startsWith('image:')) {
    const fname = npSelectedCover.slice('image:'.length);
    src = stagedImages.find((i) => i.file === fname)?.dataBase64 || '';
  }
  preview.innerHTML = src
    ? `<img src="${src}" class="${isPixel ? 'pixel-art' : ''}" alt="Cover preview" />`
    : '<span class="muted">No cover yet</span>';
}

function addTagToImage(img, rawValue) {
  const tag = normalizeTag(rawValue);
  if (!tag) return;
  const existing = new Set(img.tags.map(normalizeTag));
  if (!existing.has(tag)) img.tags = [...img.tags, tag].sort();
  renderAll();
}

function removeTagFromImage(img, tagToRemove) {
  img.tags = img.tags.filter((t) => normalizeTag(t) !== normalizeTag(tagToRemove));
  renderAll();
}

function renderImageTags(tagsDiv, img, onAfterChange) {
  tagsDiv.innerHTML = '';
  for (const t of img.tags) {
    const pill = document.createElement('span');
    pill.className = 'tag';
    pill.append(document.createTextNode(t));
    const rm = document.createElement('button');
    rm.textContent = '×';
    rm.onclick = () => {
      img.tags = img.tags.filter((x) => normalizeTag(x) !== normalizeTag(t));
      renderImageTags(tagsDiv, img, onAfterChange);
      if (typeof onAfterChange === 'function') onAfterChange();
    };
    pill.append(rm);
    tagsDiv.append(pill);
  }
}

function renderSidebar() {
  const el = document.getElementById('project-list');
  el.innerHTML = '';
  for (const p of projects) {
    const btn = document.createElement('button');
    btn.className = 'proj-btn' + (!isCreatingProject && p.dirSlug === activeSlug ? ' active' : '');
    btn.textContent = p.title + (p.hidden ? ' (hidden)' : '');
    btn.onclick = () => {
      isCreatingProject = false;
      activeSlug = p.dirSlug;
      renderAll();
    };
    el.appendChild(btn);
  }
}

function renderScreens() {
  document.getElementById('edit-screen').hidden = isCreatingProject;
  document.getElementById('new-project-screen').hidden = !isCreatingProject;
  document.getElementById('save-btn').hidden = isCreatingProject;
}

function renderEditor() {
  const container = document.getElementById('editor');
  const proj = projects.find((p) => p.dirSlug === activeSlug);
  container.innerHTML = '';
  if (!proj) return;

  const allSoft = getAllSoftware();
  const coverCandidates = Array.from(
    new Set([proj.cover, ...proj.images.map((i) => i.file)].filter(Boolean))
  );
  const coverSrc = proj.cover
    ? `/media/${encodeURIComponent(proj.dirSlug)}/${encodeURIComponent(proj.cover)}`
    : '';

  const meta = document.createElement('div');
  meta.className = 'panel';
  meta.innerHTML = `
    <div class="row" style="justify-content:space-between; margin-bottom:10px;">
      <h2 style="margin:0;">${proj.title}</h2>
      <button type="button" id="save-one-btn">Save This Project</button>
    </div>
    <div class="grid-2">
      <label class="field">Title <input id="m-title" type="text" value="${proj.title}" /></label>
      <div class="field">
        <span>Category</span>
        <select id="m-cat"></select>
        <div class="inline-create">
          <input id="m-cat-new" type="text" placeholder="Or create new category..." />
          <button type="button" class="secondary" id="m-cat-create">Create &amp; Use</button>
        </div>
      </div>
      <div class="field">
        <span>Folder</span>
        <select id="m-folder"></select>
        <div class="inline-create">
          <input id="m-folder-new" type="text" placeholder="Or create new folder..." />
          <button type="button" class="secondary" id="m-folder-create">Create &amp; Use</button>
        </div>
      </div>
      <label class="field">Date <input id="m-date" type="text" value="${proj.date || ''}" /></label>
    </div>

    <div class="row" style="margin-top:8px;">
      <button type="button" class="secondary" id="m-placement-add">+ Add Category/Folder</button>
    </div>
    <div class="tags" id="m-placement-pills"></div>

    <div class="cover-box">
      <div class="cover-preview">
        ${coverSrc
          ? `<img src="${coverSrc}" class="${proj.isPixelArt ? 'pixel-art' : ''}" alt="Cover preview" />`
          : '<span class="muted">No cover</span>'}
      </div>
      <div style="display:flex; flex-direction:column; gap:8px;">
        <label class="field">Cover file
          <select id="m-cover">
            ${coverCandidates.map((f) => `<option value="${f}" ${f === proj.cover ? 'selected' : ''}>${f}</option>`).join('')}
          </select>
        </label>
        <label class="secondary" style="padding:6px 12px; border-radius:999px; cursor:pointer; background:#2d2732; border:1px solid #4a4152; align-self:flex-start;">
          Upload Separate Cover <input id="m-cover-upload" type="file" accept="image/*" style="display:none;" />
        </label>
        <span class="muted">Preview matches the 4:3 card aspect ratio on the site.</span>
      </div>
    </div>

    <div class="field" style="margin-top:10px;">
      <span>Software</span>
      <div class="inline-create" style="margin-top:0;">
        <select id="m-soft-select">
          <option value="">-- Existing software --</option>
          ${allSoft.map((s) => `<option value="${s}">${s}</option>`).join('')}
        </select>
        <button type="button" class="secondary" id="m-soft-add-select">Add</button>
      </div>
      <div class="inline-create">
        <input id="m-soft-new" type="text" list="all-software-list" placeholder="Or create new software..." />
        <button type="button" class="secondary" id="m-soft-add-new">Create &amp; Add</button>
      </div>
      <div class="tags" id="m-soft-pills"></div>
    </div>

    <div class="field" style="margin-top:10px;">
      <span>Description (Markdown)</span>
      <div id="m-sum-mount"></div>
    </div>
    <div class="row" style="margin-top:10px;">
      <label><input id="m-pixel" type="checkbox" ${proj.isPixelArt ? 'checked' : ''} /> Pixel Art</label>
      <label><input id="m-hidden" type="checkbox" ${proj.hidden ? 'checked' : ''} /> Hidden (draft)</label>
      <label class="secondary" style="margin-left:auto; padding:6px 12px; border-radius:999px; cursor:pointer; background:#2d2732; border:1px solid #4a4152;">
        + Add Images <input id="add-imgs-input" type="file" multiple accept="image/*" style="display:none;" />
      </label>
    </div>
  `;
  container.appendChild(meta);

  const descEditor = createMarkdownEditor({
    initialValue: proj.summary || '',
    onChange: (val) => { proj.summary = val; },
  });
  meta.querySelector('#m-sum-mount').append(descEditor.el);

  meta.querySelector('#save-one-btn').onclick = async () => {
    const status = document.getElementById('status');
    status.textContent = `Saving ${proj.title}...`;
    const res = await fetch('/api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projects: [proj] }),
    });
    status.textContent = res.ok ? `Saved ${proj.dirSlug}/manifest.json!` : 'Save failed.';
  };

  const catSelect = meta.querySelector('#m-cat');
  const folderSelect = meta.querySelector('#m-folder');
  populateFolderSelect(catSelect, folderSelect, proj.categorySlug, proj.folderSlug);
  catSelect.onchange = () => {
    proj.categorySlug = catSelect.value;
    populateFolderSelect(catSelect, folderSelect, proj.categorySlug, '');
    proj.folderSlug = folderSelect.value;
  };
  folderSelect.onchange = () => {
    proj.folderSlug = folderSelect.value;
  };

  proj.placements = Array.isArray(proj.placements) && proj.placements.length
    ? proj.placements
    : [{ categorySlug: proj.categorySlug, folderSlug: proj.folderSlug }];

  const syncPlacements = () => {
    if (!proj.placements.length) {
      proj.placements = [{ categorySlug: proj.categorySlug, folderSlug: proj.folderSlug }];
    }
    proj.categorySlug = proj.placements[0].categorySlug;
    proj.folderSlug = proj.placements[0].folderSlug;
    renderPlacementPills(meta.querySelector('#m-placement-pills'), proj.placements, (idx) => {
      proj.placements.splice(idx, 1);
      syncPlacements();
    });
  };
  syncPlacements();

  meta.querySelector('#m-placement-add').onclick = () => {
    const next = { categorySlug: catSelect.value, folderSlug: folderSelect.value };
    const key = `${next.categorySlug}/${next.folderSlug}`;
    if (!proj.placements.some((p) => `${p.categorySlug}/${p.folderSlug}` === key)) {
      proj.placements.push(next);
    }
    syncPlacements();
  };

  meta.querySelector('#m-cat-create').onclick = async () => {
    const input = meta.querySelector('#m-cat-new');
    const val = input.value.trim();
    if (!val) return;
    const created = await createTaxonomyEntry({ categoryName: val });
    if (!created) return;
    proj.categorySlug = created.categorySlug;
    proj.folderSlug = created.folderSlug;
    proj.placements = [{ categorySlug: created.categorySlug, folderSlug: created.folderSlug }];
    input.value = '';
    renderAll();
  };

  meta.querySelector('#m-folder-create').onclick = async () => {
    const input = meta.querySelector('#m-folder-new');
    const val = input.value.trim();
    if (!val) return;
    const created = await createTaxonomyEntry({
      currentCategorySlug: proj.categorySlug,
      folderName: val,
    });
    if (!created) return;
    proj.categorySlug = created.categorySlug;
    proj.folderSlug = created.folderSlug;
    proj.placements = [{ categorySlug: created.categorySlug, folderSlug: created.folderSlug }];
    input.value = '';
    renderAll();
  };

  const pills = meta.querySelector('#m-soft-pills');
  pills.innerHTML = '';
  for (const s of (proj.software || [])) {
    const pill = document.createElement('span');
    pill.className = 'tag';
    pill.append(document.createTextNode(s));
    const rm = document.createElement('button');
    rm.textContent = '×';
    rm.onclick = () => {
      proj.software = (proj.software || []).filter((x) => x !== s);
      renderAll();
    };
    pill.append(rm);
    pills.append(pill);
  }

  meta.querySelector('#m-soft-add-select').onclick = () => {
    const val = meta.querySelector('#m-soft-select').value;
    if (!val) return;
    proj.software = resolveOrCreateSoftware(proj.software || [], val);
    renderAll();
  };
  meta.querySelector('#m-soft-add-new').onclick = () => {
    const input = meta.querySelector('#m-soft-new');
    if (!input.value.trim()) return;
    proj.software = resolveOrCreateSoftware(proj.software || [], input.value);
    input.value = '';
    renderAll();
  };

  meta.querySelector('#m-title').oninput = (e) => { proj.title = e.target.value; renderSidebar(); };
  meta.querySelector('#m-cover').onchange = (e) => { proj.cover = e.target.value; renderEditor(); };
  meta.querySelector('#m-cover-upload').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const res = await fetch('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dirSlug: proj.dirSlug,
        files: [{ name: file.name, dataBase64: await readFileAsDataUrl(file) }],
      }),
    });
    const data = await res.json();
    if (data.ok && data.files?.[0]) {
      proj.cover = data.files[0];
      await fetch('/api/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projects: [proj] }),
      });
      renderAll();
    }
  };

  meta.querySelector('#m-date').oninput = (e) => { proj.date = e.target.value; };
  meta.querySelector('#m-pixel').onchange = (e) => { proj.isPixelArt = e.target.checked; renderEditor(); };
  meta.querySelector('#m-hidden').onchange = (e) => { proj.hidden = e.target.checked; renderSidebar(); };
  meta.querySelector('#add-imgs-input').onchange = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const payload = [];
    for (const f of files) {
      payload.push({ name: f.name, dataBase64: await readFileAsDataUrl(f) });
    }
    const res = await fetch('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dirSlug: proj.dirSlug, files: payload }),
    });
    const data = await res.json();
    if (data.ok) {
      for (const fileName of data.files) {
        proj.images.push({
          index: proj.images.length,
          file: fileName,
          alt: fileName,
          caption: '',
          isPixelArt: false,
          fitMaxHeight: false,
          fullWidth: false,
          tags: [],
        });
      }
      if (!proj.cover && proj.images[0]) proj.cover = proj.images[0].file;
      renderAll();
    }
  };

  let draggedIdx = null;

  for (const [idx, img] of proj.images.entries()) {
    img.index = idx;
    const key = `${proj.dirSlug}:${img.file}`;
    const card = document.createElement('div');
    card.className = 'img-card';
    card.draggable = true;

    const handle = document.createElement('div');
    handle.className = 'drag-handle';
    handle.title = 'Drag to reorder';
    handle.textContent = '⋮⋮';

    card.addEventListener('dragstart', (e) => {
      draggedIdx = idx;
      card.classList.add('is-dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(idx));
      }
    });

    card.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (draggedIdx === null || draggedIdx === idx) return;
      const rect = card.getBoundingClientRect();
      const before = e.clientY < rect.top + rect.height / 2;
      card.classList.toggle('drag-over-top', before);
      card.classList.toggle('drag-over-bottom', !before);
    });

    card.addEventListener('dragleave', () => {
      card.classList.remove('drag-over-top', 'drag-over-bottom');
    });

    card.addEventListener('drop', (e) => {
      e.preventDefault();
      card.classList.remove('drag-over-top', 'drag-over-bottom');
      const fromIdx = draggedIdx ?? Number(e.dataTransfer?.getData('text/plain'));
      if (Number.isNaN(fromIdx) || fromIdx === idx) return;
      const [moved] = proj.images.splice(fromIdx, 1);
      proj.images.splice(idx, 0, moved);
      proj.images.forEach((entry, i) => { entry.index = i; });
      draggedIdx = null;
      renderEditor();
    });

    card.addEventListener('dragend', () => {
      draggedIdx = null;
      card.classList.remove('is-dragging', 'drag-over-top', 'drag-over-bottom');
    });

    const imgEl = document.createElement('img');
    imgEl.src = `/media/${encodeURIComponent(proj.dirSlug)}/${encodeURIComponent(img.file)}`;
    imgEl.alt = img.alt || img.file;
    if (img.isPixelArt || proj.isPixelArt) imgEl.classList.add('pixel-art');

    const body = document.createElement('div');
    const top = document.createElement('div');
    top.className = 'row';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = selectedKeys.has(key);
    cb.onchange = () => { if (cb.checked) selectedKeys.add(key); else selectedKeys.delete(key); };

    const fullWidthCb = document.createElement('input');
    fullWidthCb.type = 'checkbox';
    fullWidthCb.checked = Boolean(img.fullWidth);
    fullWidthCb.onchange = () => { img.fullWidth = fullWidthCb.checked; };
    const fullWidthLbl = document.createElement('label');
    fullWidthLbl.className = 'muted';
    fullWidthLbl.append(fullWidthCb, ' Full width');

    const delFileCb = document.createElement('input');
    delFileCb.type = 'checkbox';
    const delFileLbl = document.createElement('label');
    delFileLbl.className = 'muted';
    delFileLbl.style.marginLeft = 'auto';
    delFileLbl.append(delFileCb, ' Also delete file from disk');

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'danger';
    delBtn.textContent = 'Delete Image';
    delBtn.onclick = async () => {
      const removeDiskFile = delFileCb.checked;
      const msg = removeDiskFile
        ? `Remove "${img.file}" from manifest AND delete the file from disk?`
        : `Remove "${img.file}" from this project's manifest?`;
      if (!confirm(msg)) return;

      proj.images.splice(idx, 1);
      proj.images.forEach((entry, i) => { entry.index = i; });
      if (proj.cover === img.file) proj.cover = proj.images[0]?.file || '';
      selectedKeys.delete(key);

      await fetch('/api/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projects: [proj] }),
      });

      if (removeDiskFile && img.file) {
        await fetch('/api/delete-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dirSlug: proj.dirSlug, file: img.file }),
        });
      }

      document.getElementById('status').textContent = `Removed ${img.file}.`;
      renderAll();
    };

    top.append(cb, document.createTextNode(img.file), fullWidthLbl, delFileLbl, delBtn);

    const fields = document.createElement('div');
    fields.className = 'grid-2';
    fields.style.marginTop = '8px';
    const altInput = document.createElement('input');
    altInput.type = 'text'; altInput.placeholder = 'Alt text'; altInput.value = img.alt || '';
    altInput.oninput = () => { img.alt = altInput.value; };
    const capInput = document.createElement('input');
    capInput.type = 'text'; capInput.placeholder = 'Caption (optional)'; capInput.value = img.caption || '';
    capInput.oninput = () => { img.caption = capInput.value; };
    fields.append(altInput, capInput);

    const tagsDiv = document.createElement('div');
    tagsDiv.className = 'tags';

    const listId = `img-tags-${proj.dirSlug}-${idx}`;
    const tagDatalist = document.createElement('datalist');
    tagDatalist.id = listId;

    const syncTagDatalist = () => {
      const applied = new Set(img.tags.map(normalizeTag));
      const available = getAllTags().filter((t) => !applied.has(t));
      tagDatalist.innerHTML = available.map((t) => `<option value="${t}"></option>`).join('');
    };

    const onTagChange = () => {
      syncTagDatalist();
      renderDatalists();
      renderWarnings();
    };

    renderImageTags(tagsDiv, img, onTagChange);
    syncTagDatalist();

    const input = document.createElement('input');
    input.type = 'text';
    input.setAttribute('list', listId);
    input.placeholder = 'Type tag & press Enter...';
    input.style.width = '260px';
    input.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const tag = normalizeTag(input.value);
        if (!tag) return;
        const existing = new Set(img.tags.map(normalizeTag));
        if (!existing.has(tag)) img.tags = [...img.tags, tag].sort();
        input.value = '';
        renderImageTags(tagsDiv, img, onTagChange);
        onTagChange();
        input.focus();
      }
    };

    body.append(top, fields, tagsDiv, input, tagDatalist);
    card.append(handle, imgEl, body);
    container.append(card);
  }
}

function renderAll() {
  renderDatalists();
  renderWarnings();
  renderSidebar();
  renderScreens();
  renderNewProjectSoftwareUI();
  renderNewProjectPlacementsUI();
  renderNewProjectCoverUI();
  renderEditor();
}

function closeNewProjectScreen() {
  isCreatingProject = false;
  renderAll();
}

document.getElementById('new-proj-btn').onclick = () => {
  isCreatingProject = true;
  const catSel = document.getElementById('np-category');
  const folderSel = document.getElementById('np-folder');
  populateFolderSelect(catSel, folderSel, catSel.value || taxonomy[0]?.slug, folderSel.value);
  npPlacements = [{ categorySlug: catSel.value, folderSlug: folderSel.value }];
  renderAll();
};
document.getElementById('np-cancel-btn').onclick = closeNewProjectScreen;
document.getElementById('np-cancel-btn-bottom').onclick = closeNewProjectScreen;

document.getElementById('np-category').onchange = () => {
  const catSel = document.getElementById('np-category');
  const folderSel = document.getElementById('np-folder');
  populateFolderSelect(catSel, folderSel, catSel.value, '');
};
document.getElementById('np-cat-create').onclick = async () => {
  const input = document.getElementById('np-cat-new');
  const val = input.value.trim();
  if (!val) return;
  const created = await createTaxonomyEntry({ categoryName: val });
  if (!created) return;
  input.value = '';
  renderAll();
  populateFolderSelect(
    document.getElementById('np-category'),
    document.getElementById('np-folder'),
    created.categorySlug,
    created.folderSlug
  );
  npPlacements = [{ categorySlug: created.categorySlug, folderSlug: created.folderSlug }];
  renderNewProjectPlacementsUI();
};
document.getElementById('np-folder-create').onclick = async () => {
  const input = document.getElementById('np-folder-new');
  const val = input.value.trim();
  if (!val) return;
  const catVal = document.getElementById('np-category').value;
  const created = await createTaxonomyEntry({ currentCategorySlug: catVal, folderName: val });
  if (!created) return;
  input.value = '';
  renderAll();
  populateFolderSelect(
    document.getElementById('np-category'),
    document.getElementById('np-folder'),
    created.categorySlug,
    created.folderSlug
  );
  npPlacements = [{ categorySlug: created.categorySlug, folderSlug: created.folderSlug }];
  renderNewProjectPlacementsUI();
};

document.getElementById('np-placement-add').onclick = () => {
  const catVal = document.getElementById('np-category').value;
  const folderVal = document.getElementById('np-folder').value;
  if (!catVal || !folderVal) return;
  const key = `${catVal}/${folderVal}`;
  if (!npPlacements.some((p) => `${p.categorySlug}/${p.folderSlug}` === key)) {
    npPlacements.push({ categorySlug: catVal, folderSlug: folderVal });
  }
  renderNewProjectPlacementsUI();
};

document.getElementById('np-pixel').onchange = renderNewProjectCoverUI;
document.getElementById('np-cover-select').onchange = (e) => {
  npSelectedCover = e.target.value;
  renderNewProjectCoverUI();
};
document.getElementById('np-cover-file').onchange = async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const dataUrl = await readFileAsDataUrl(file);
  npSeparateCover = { name: file.name, file: file.name, dataBase64: dataUrl };
  npSelectedCover = `__separate__:${file.name}`;
  renderNewProjectCoverUI();
};

document.getElementById('np-software-add-select').onclick = () => {
  const val = document.getElementById('np-software-select').value;
  if (!val) return;
  npSoftware = resolveOrCreateSoftware(npSoftware, val);
  renderNewProjectSoftwareUI();
};
document.getElementById('np-software-add-new').onclick = () => {
  const input = document.getElementById('np-software-new');
  if (!input.value.trim()) return;
  npSoftware = resolveOrCreateSoftware(npSoftware, input.value);
  input.value = '';
  renderNewProjectSoftwareUI();
};

document.getElementById('np-files').onchange = async (e) => {
  stagedImages = [];
  const wrap = document.getElementById('np-staged');
  wrap.innerHTML = '';
  for (const f of Array.from(e.target.files || [])) {
    const dataUrl = await readFileAsDataUrl(f);
    const item = { name: f.name, file: f.name, alt: f.name, caption: '', tags: [], dataBase64: dataUrl };
    stagedImages.push(item);
    const row = document.createElement('div');
    row.className = 'row';
    row.style.marginBottom = '6px';
    row.innerHTML = `<img src="${dataUrl}" style="width:60px;height:45px;object-fit:cover;border-radius:4px;" /><span>${f.name}</span>`;
    wrap.appendChild(row);
  }
  renderNewProjectCoverUI();
};

document.getElementById('np-create-btn').onclick = async () => {
  const status = document.getElementById('status');
  status.textContent = 'Creating...';
  const categorySlug = document.getElementById('np-category').value;
  const folderSlug = document.getElementById('np-folder').value;
  const payload = {
    title: document.getElementById('np-title').value,
    slug: document.getElementById('np-slug').value,
    categorySlug,
    folderSlug,
    placements: npPlacements.length ? npPlacements : [{ categorySlug, folderSlug }],
    date: document.getElementById('np-date').value,
    software: npSoftware,
    summary: npMarkdown.getValue(),
    isPixelArt: document.getElementById('np-pixel').checked,
    hidden: document.getElementById('np-hidden').checked,
    separateCover: npSeparateCover,
    selectedCover: npSelectedCover,
    images: stagedImages,
  };
  const res = await fetch('/api/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    status.textContent = 'Error: ' + (data.error || 'Could not create project');
    return;
  }
  stagedImages = [];
  npSoftware = [];
  npPlacements = [];
  npSeparateCover = null;
  npSelectedCover = '';
  isCreatingProject = false;
  document.getElementById('np-title').value = '';
  document.getElementById('np-slug').value = '';
  document.getElementById('np-date').value = '';
  npMarkdown.setValue('');
  document.getElementById('np-staged').innerHTML = '';
  const listRes = await fetch('/api/projects');
  projects = await listRes.json();
  activeSlug = data.dirSlug;
  status.textContent = 'Created ' + data.dirSlug + '!';
  renderAll();
};

document.getElementById('bulk-add').onclick = () => {
  const tag = normalizeTag(document.getElementById('bulk-input').value);
  if (!tag) return;
  for (const key of selectedKeys) {
    const [slug, file] = key.split(':');
    const p = projects.find((x) => x.dirSlug === slug);
    const img = p?.images.find((i) => i.file === file);
    if (img) addTagToImage(img, tag);
  }
};

document.getElementById('bulk-remove').onclick = () => {
  const tag = normalizeTag(document.getElementById('bulk-input').value);
  if (!tag) return;
  for (const key of selectedKeys) {
    const [slug, file] = key.split(':');
    const p = projects.find((x) => x.dirSlug === slug);
    const img = p?.images.find((i) => i.file === file);
    if (img) removeTagFromImage(img, tag);
  }
};

document.getElementById('select-all').onclick = () => {
  const proj = projects.find((p) => p.dirSlug === activeSlug);
  if (!proj) return;
  const keys = proj.images.map((img) => `${proj.dirSlug}:${img.file}`);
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
  try {
    const [taxRes, projRes, ignoredRes] = await Promise.all([
      fetch('/api/taxonomy'),
      fetch('/api/projects'),
      fetch('/api/ignored-tag-pairs'),
    ]);

    taxonomy = taxRes.ok ? await taxRes.json() : [];
    projects = projRes.ok ? await projRes.json() : [];

    ignoredPairs.clear();
    if (ignoredRes.ok) {
      const savedPairs = await ignoredRes.json();
      if (Array.isArray(savedPairs)) {
        for (const pair of savedPairs) {
          if (Array.isArray(pair) && pair.length === 2) {
            const key = pairKey(pair[0], pair[1]);
            if (key !== '||') ignoredPairs.add(key);
          }
        }
      }
    }

    activeSlug = projects[0]?.dirSlug ?? null;
    renderAll();
  } catch (err) {
    console.error('Studio init failed:', err);
    document.getElementById('status').textContent = 'Failed to load studio data.';
  }
})();
