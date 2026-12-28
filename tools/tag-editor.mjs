import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PROJECTS_DIR = path.join(ROOT, 'src', 'content-data', 'projects');
const FOLDERS_FILE = path.join(ROOT, 'src', 'data', 'folders.ts');
const FOLDERS_BACKUP = path.join(ROOT, 'src', 'data', 'folders.ts.bak');

const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function sanitizeSlug(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function titleFromSlug(slug) {
  return String(slug || '')
    .split('-')
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}

function sanitizeFileName(name) {
  const ext = path.extname(name || '').toLowerCase();
  const base =
    path
      .basename(name || 'image', ext)
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'image';
  return `${base}${MIME[ext] ? ext : '.webp'}`;
}

function normalizeSoftware(input) {
  const list = Array.isArray(input) ? input : String(input || '').split(',');
  const seen = new Map();
  for (const s of list) {
    const clean = String(s || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) seen.set(key, clean);
  }
  return Array.from(seen.values());
}

function normalizePlacements(input, taxonomy) {
  const fallbackCat = taxonomy[0]?.slug || 'illustration';
  const fallbackFolder = taxonomy[0]?.folders[0]?.slug || 'character';
  const list = Array.isArray(input) ? input : [];
  const seen = new Set();
  const out = [];

  for (const item of list) {
    const catSlug = sanitizeSlug(item?.categorySlug);
    const folderSlug = sanitizeSlug(item?.folderSlug);
    const cat = taxonomy.find((c) => c.slug === catSlug);
    if (!cat) continue;
    const folder = cat.folders.find((f) => f.slug === folderSlug) || cat.folders[0];
    if (!folder) continue;
    const key = `${cat.slug}/${folder.slug}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ categorySlug: cat.slug, folderSlug: folder.slug });
    }
  }

  if (out.length === 0) {
    out.push({ categorySlug: fallbackCat, folderSlug: fallbackFolder });
  }
  return out;
}

function normalizeTags(input) {
  return Array.from(
    new Set(
      (Array.isArray(input) ? input : [])
        .map((t) => String(t).trim().toLowerCase().replace(/\s+/g, '-'))
        .filter(Boolean)
    )
  ).sort();
}

function loadTaxonomyFromFoldersTs() {
  const fallback = [
    {
      slug: 'illustration',
      name: 'Illustration',
      folders: [
        { slug: 'character', name: 'Character' },
        { slug: 'background', name: 'Background' },
        { slug: 'asset', name: 'Asset' },
        { slug: 'key-art', name: 'Key Art' },
      ],
    },
    {
      slug: 'animation',
      name: 'Animation',
      folders: [
        { slug: 'hand-drawn', name: 'Hand-drawn' },
        { slug: 'by-bones', name: 'By bones' },
      ],
    },
    {
      slug: 'concept-art',
      name: 'Concept Art',
      folders: [
        { slug: 'character', name: 'Character' },
        { slug: 'background', name: 'Background' },
      ],
    },
  ];

  if (!fs.existsSync(FOLDERS_FILE)) return fallback;

  const source = fs.readFileSync(FOLDERS_FILE, 'utf8');
  const startIdx = source.indexOf('export const CATEGORIES');
  if (startIdx === -1) return fallback;

  const slice = source.slice(startIdx);
  const categories = [];
  const catRegex = /slug:\s*['"]([^'"]+)['"]\s*,\s*name:\s*['"]([^'"]+)['"][\s\S]*?folders:\s*\[([\s\S]*?)\]/g;

  let match;
  while ((match = catRegex.exec(slice)) !== null) {
    const catSlug = sanitizeSlug(match[1]);
    const catName = match[2].trim();
    const foldersBlock = match[3];
    const folders = [];
    const folderRegex = /slug:\s*['"]([^'"]+)['"]\s*,\s*name:\s*['"]([^'"]+)['"]/g;
    let fMatch;
    while ((fMatch = folderRegex.exec(foldersBlock)) !== null) {
      folders.push({
        slug: sanitizeSlug(fMatch[1]),
        name: fMatch[2].trim(),
      });
    }
    if (catSlug && folders.length > 0) {
      categories.push({ slug: catSlug, name: catName, folders });
    }
  }

  return categories.length > 0 ? categories : fallback;
}

function findCategoriesArrayBounds(source) {
  const declIdx = source.indexOf('export const CATEGORIES');
  if (declIdx === -1) return null;
  const eqIdx = source.indexOf('=', declIdx);
  if (eqIdx === -1) return null;
  const openBracket = source.indexOf('[', eqIdx);
  if (openBracket === -1) return null;

  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;

  for (let i = openBracket; i < source.length; i++) {
    const ch = source[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (ch === '`') inTemplate = false;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inTemplate = true;
    else if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) {
        return { openBracket, closeBracket: i };
      }
    }
  }
  return null;
}

function addTaxonomyToFoldersTs({ categoryName, categorySlug, folderName, folderSlug }) {
  if (!fs.existsSync(FOLDERS_FILE)) {
    throw new Error('src/data/folders.ts not found');
  }

  const original = fs.readFileSync(FOLDERS_FILE, 'utf8');
  const bounds = findCategoriesArrayBounds(original);
  if (!bounds) {
    throw new Error('Could not locate CATEGORIES array in src/data/folders.ts');
  }

  const taxonomy = loadTaxonomyFromFoldersTs();
  const cleanCatName = String(categoryName || '').trim() || titleFromSlug(categorySlug);
  const cleanCatSlug = sanitizeSlug(categorySlug || cleanCatName);
  if (!cleanCatSlug) throw new Error('Invalid category name/slug');

  const existingCat = taxonomy.find(
    (c) => c.slug === cleanCatSlug || c.name.toLowerCase() === cleanCatName.toLowerCase()
  );

  const cleanFolderName = String(folderName || '').trim() || titleFromSlug(folderSlug);
  const cleanFolderSlug = folderName || folderSlug ? sanitizeSlug(folderSlug || cleanFolderName) : '';

  let nextSource = original;
  let createdCategory = false;
  let createdFolder = false;

  if (!existingCat) {
    const firstFolderSlug = cleanFolderSlug || 'general';
    const firstFolderName = cleanFolderName || 'General';
    const newCatBlock =
      `  {\n` +
      `    slug: '${cleanCatSlug}',\n` +
      `    name: '${cleanCatName.replace(/'/g, "\\'")}',\n` +
      `    image: PLACEHOLDER_FOLDER_IMG,\n` +
      `    folders: [\n` +
      `      { slug: '${firstFolderSlug}', name: '${firstFolderName.replace(/'/g, "\\'")}', image: PLACEHOLDER_FOLDER_IMG },\n` +
      `    ],\n` +
      `  },\n`;

    const beforeClose = original.slice(0, bounds.closeBracket);
    const afterClose = original.slice(bounds.closeBracket);
    nextSource = `${beforeClose}${newCatBlock}${afterClose}`;
    createdCategory = true;
    createdFolder = true;
  } else if (cleanFolderSlug) {
    const existingFolder = existingCat.folders.find(
      (f) => f.slug === cleanFolderSlug || f.name.toLowerCase() === cleanFolderName.toLowerCase()
    );
    if (!existingFolder) {
      const catSlugPattern = new RegExp(
        `slug:\\s*['"]${existingCat.slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"][\\s\\S]*?folders:\\s*\\[`,
        'm'
      );
      const match = catSlugPattern.exec(original);
      if (!match) {
        throw new Error(`Could not locate folders array for category "${existingCat.slug}"`);
      }
      const insertPos = match.index + match[0].length;
      const newFolderEntry =
        `\n      { slug: '${cleanFolderSlug}', name: '${cleanFolderName.replace(/'/g, "\\'")}', image: PLACEHOLDER_FOLDER_IMG },`;
      nextSource = `${original.slice(0, insertPos)}${newFolderEntry}${original.slice(insertPos)}`;
      createdFolder = true;
    }
  }

  if (nextSource !== original) {
    if (!fs.existsSync(FOLDERS_BACKUP)) {
      fs.writeFileSync(FOLDERS_BACKUP, original, 'utf8');
    }
    fs.writeFileSync(FOLDERS_FILE, nextSource, 'utf8');
  }

  return {
    taxonomy: loadTaxonomyFromFoldersTs(),
    categorySlug: existingCat ? existingCat.slug : cleanCatSlug,
    folderSlug: cleanFolderSlug || (existingCat?.folders[0]?.slug ?? 'general'),
    createdCategory,
    createdFolder,
  };
}

function readJsonBody(req, limitBytes = 80 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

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
  const taxonomy = loadTaxonomyFromFoldersTs();
  const defaultCat = taxonomy[0]?.slug || 'illustration';
  const defaultFolder = taxonomy[0]?.folders[0]?.slug || 'character';

  return listManifestFiles().map(({ dirSlug, filePath }) => {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const images = Array.isArray(raw.images) ? raw.images : [];
    const catMatch = taxonomy.find((c) => c.slug === sanitizeSlug(raw.categorySlug));
    const categorySlug = catMatch ? catMatch.slug : defaultCat;
    const folderMatch = (catMatch?.folders || []).find((f) => f.slug === sanitizeSlug(raw.folderSlug));
    const folderSlug = folderMatch ? folderMatch.slug : (catMatch?.folders[0]?.slug || defaultFolder);
    const placements = Array.isArray(raw.placements) && raw.placements.length > 0
      ? normalizePlacements(raw.placements, taxonomy)
      : [{ categorySlug, folderSlug }];

    return {
      dirSlug,
      slug: raw.slug || dirSlug,
      title: raw.title || dirSlug,
      categorySlug: placements[0].categorySlug,
      folderSlug: placements[0].folderSlug,
      placements,
      cover: raw.cover || images[0]?.file || '',
      date: raw.date || '',
      summary: raw.summary || '',
      software: Array.isArray(raw.software) ? raw.software : [],
      isPixelArt: Boolean(raw.isPixelArt),
      hidden: Boolean(raw.hidden),
      images: images.map((img, idx) => ({
        index: idx,
        file: img.file || '',
        alt: img.alt || '',
        caption: img.caption || '',
        isPixelArt: Boolean(img.isPixelArt),
        fitMaxHeight: Boolean(img.fitMaxHeight),
        fullWidth: Boolean(img.fullWidth),
        tags: Array.isArray(img.tags) ? img.tags : [],
      })),
    };
  });
}

function saveProjects(updates) {
  const taxonomy = loadTaxonomyFromFoldersTs();
  const bySlug = new Map(updates.map((u) => [u.dirSlug, u]));

  for (const { dirSlug, filePath } of listManifestFiles()) {
    const update = bySlug.get(dirSlug);
    if (!update) continue;

    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));

    if (typeof update.title === 'string') raw.title = update.title.trim();

    const requestedCat = sanitizeSlug(update.categorySlug ?? raw.categorySlug);
    const catEntry = taxonomy.find((c) => c.slug === requestedCat) || taxonomy[0];
    if (catEntry) {
      raw.categorySlug = catEntry.slug;
      const requestedFolder = sanitizeSlug(update.folderSlug ?? raw.folderSlug);
      const folderEntry =
        catEntry.folders.find((f) => f.slug === requestedFolder) || catEntry.folders[0];
      if (folderEntry) raw.folderSlug = folderEntry.slug;
      const placements = Array.isArray(update.placements) && update.placements.length > 0
        ? normalizePlacements(update.placements, taxonomy)
        : [{ categorySlug: raw.categorySlug, folderSlug: raw.folderSlug }];

      raw.placements = placements;
      raw.categorySlug = placements[0].categorySlug;
      raw.folderSlug = placements[0].folderSlug;
    }

    if (typeof update.cover === 'string' && update.cover.trim()) {
      raw.cover = sanitizeFileName(update.cover.trim());
    }
    if (typeof update.date === 'string') raw.date = update.date.trim();
    if (typeof update.summary === 'string') raw.summary = update.summary.trim();
    if (update.software !== undefined) raw.software = normalizeSoftware(update.software);

    if (update.isPixelArt) raw.isPixelArt = true;
    else delete raw.isPixelArt;

    if (update.hidden) raw.hidden = true;
    else delete raw.hidden;

    if (Array.isArray(update.images)) {
      raw.images = update.images.map((imgUpdate, idx) => {
        const existing = Array.isArray(raw.images)
          ? raw.images.find((r) => r.file === imgUpdate.file) || raw.images[idx] || {}
          : {};
        const next = {
          ...existing,
          file: String(imgUpdate.file || existing.file || '').trim(),
          alt: String(imgUpdate.alt ?? existing.alt ?? '').trim(),
          tags: normalizeTags(imgUpdate.tags),
        };

        const caption =
          imgUpdate.caption !== undefined ? String(imgUpdate.caption).trim() : existing.caption;
        if (caption) next.caption = caption;
        else delete next.caption;

        if (imgUpdate.isPixelArt) next.isPixelArt = true;
        else delete next.isPixelArt;

        if (imgUpdate.fitMaxHeight) next.fitMaxHeight = true;
        else delete next.fitMaxHeight;

        if (imgUpdate.fullWidth) next.fullWidth = true;
        else delete next.fullWidth;

        return next;
      });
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
  <title>Local Portfolio Studio</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: system-ui, sans-serif; margin: 0; background: #18161a; color: #f6efe6; display: grid; grid-template-columns: 280px 1fr; min-height: 100vh; }
    aside { border-right: 1px solid #332d38; padding: 16px; overflow-y: auto; }
    main { padding: 20px 24px; overflow-y: auto; }
    .proj-btn { display: block; width: 100%; text-align: left; background: none; color: inherit; border: 1px solid transparent; padding: 8px 10px; border-radius: 6px; cursor: pointer; margin-bottom: 4px; }
    .proj-btn.active { background: #2c2430; border-color: #ff932d; }
    .toolbar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 16px; }
    button { background: #ff932d; color: #1b141c; border: none; padding: 8px 14px; border-radius: 999px; font-weight: 600; cursor: pointer; }
    button.secondary { background: #2d2732; color: #f6efe6; border: 1px solid #4a4152; }
    button.danger { background: #4a1e24; color: #ffd4d8; border: 1px solid #a13c4a; }
    input[type="text"], textarea, select { background: #242029; color: #f6efe6; border: 1px solid #4a4152; padding: 7px 10px; border-radius: 6px; width: 100%; }
    textarea { resize: vertical; min-height: 64px; }
    label.field { display: flex; flex-direction: column; gap: 4px; font-size: 0.85rem; color: #cfc5d3; }
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .warnings { background: #2c2118; border: 1px solid #ff932d; border-radius: 8px; padding: 12px 14px; margin-bottom: 18px; }
    .panel { background: #221e26; border: 1px solid #352f3b; border-radius: 10px; padding: 14px; margin-bottom: 16px; }
    .img-card { display: grid; grid-template-columns: 140px 1fr; gap: 16px; background: #221e26; border: 1px solid #352f3b; border-radius: 10px; padding: 12px; margin-bottom: 12px; }
    .img-card img { width: 140px; height: 105px; object-fit: cover; border-radius: 6px; background: #141216; }
    .tags { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0; }
    .tag { display: inline-flex; align-items: center; gap: 6px; background: #342d3b; padding: 4px 9px; border-radius: 999px; font-size: 0.88rem; }
    .tag button { background: none; color: #ffb870; padding: 0; font-size: 1rem; }
    .muted { color: #b9aebc; font-size: 0.85rem; }
    .row { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
    .inline-create { display: flex; gap: 6px; margin-top: 4px; }
    .cover-box { display: grid; grid-template-columns: 280px 1fr; gap: 14px; align-items: start; margin-top: 10px; padding: 10px; background: #1b1720; border: 1px solid #352f3b; border-radius: 8px; }
    .cover-preview { width: 280px; aspect-ratio: 4 / 3; overflow: hidden; border-radius: 10px; background: #141216; border: 1px solid #4a4152; display: flex; align-items: center; justify-content: center; }
    .cover-preview img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .pixel-art { image-rendering: pixelated; }
  </style>
</head>
<body>
  <aside>
    <button id="new-proj-btn" style="width:100%; margin-bottom:12px;">+ New Project</button>
    <h3 style="margin-top:0">Projects</h3>
    <div id="project-list"></div>
  </aside>
  <main>
    <div class="toolbar" id="top-toolbar">
      <button id="save-btn">Save All Manifests</button>
      <span id="status" class="muted"></span>
    </div>

    <div id="edit-screen">
      <div class="warnings" id="warnings-box" hidden>
        <strong>Near-match tag warnings:</strong>
        <ul id="warnings-list" style="margin:6px 0 0"></ul>
      </div>

      <div class="toolbar" style="background:#221e26;padding:12px;border-radius:8px;">
        <strong>Bulk edit selected images:</strong>
        <input id="bulk-input" type="text" list="all-tags-list" placeholder="tag name" style="width:auto;" />
        <button class="secondary" id="bulk-add">Add to selected</button>
        <button class="secondary" id="bulk-remove">Remove from selected</button>
        <button class="secondary" id="select-all">Toggle select all</button>
      </div>

      <datalist id="all-tags-list"></datalist>
      <datalist id="all-software-list"></datalist>
      <div id="editor"></div>
    </div>

    <div class="panel" id="new-project-screen" hidden>
      <div class="row" style="justify-content:space-between; margin-bottom:12px;">
        <h2 style="margin:0;">Create New Project</h2>
        <button type="button" class="secondary" id="np-cancel-btn">Back to Projects</button>
      </div>
      <div class="grid-2">
        <label class="field">Title <input id="np-title" type="text" placeholder="My Cool Artwork" /></label>
        <label class="field">Slug (folder name) <input id="np-slug" type="text" placeholder="my-cool-artwork" /></label>

        <div class="field">
          <span>Category</span>
          <select id="np-category"></select>
          <div class="inline-create">
            <input id="np-cat-new" type="text" placeholder="Or create new category..." />
            <button type="button" class="secondary" id="np-cat-create">Create & Use</button>
          </div>
        </div>

        <div class="field">
          <span>Folder</span>
          <select id="np-folder"></select>
          <div class="inline-create">
            <input id="np-folder-new" type="text" placeholder="Or create new folder..." />
            <button type="button" class="secondary" id="np-folder-create">Create & Use</button>
          </div>
        </div>

        <label class="field">Date <input id="np-date" type="text" placeholder="December 2026" /></label>
        <div class="field">
          <span>Software</span>
          <div class="inline-create" style="margin-top:0;">
            <select id="np-software-select"></select>
            <button type="button" class="secondary" id="np-software-add-select">Add</button>
          </div>
          <div class="inline-create">
            <input id="np-software-new" type="text" list="all-software-list" placeholder="Or create new software..." />
            <button type="button" class="secondary" id="np-software-add-new">Create & Add</button>
          </div>
          <div class="tags" id="np-software-pills"></div>
        </div>
      </div>

      <div class="row" style="margin-top:6px;">
        <button type="button" class="secondary" id="np-placement-add">+ Add Category/Folder</button>
      </div>
      <div class="tags" id="np-placement-pills"></div>

      <div class="cover-box">
        <div class="cover-preview" id="np-cover-preview">
          <span class="muted">No cover yet</span>
        </div>
        <div style="display:flex; flex-direction:column; gap:8px;">
          <label class="field">Cover source <select id="np-cover-select"></select></label>
          <label class="secondary" style="padding:6px 12px; border-radius:999px; cursor:pointer; background:#2d2732; border:1px solid #4a4152; align-self:flex-start;">
            Upload Separate Cover <input id="np-cover-file" type="file" accept="image/*" style="display:none;" />
          </label>
          <span class="muted">Separate covers save in the project folder and set <code>cover</code> without adding to <code>images[]</code>.</span>
        </div>
      </div>

      <label class="field" style="margin-top:10px;">Summary <textarea id="np-summary"></textarea></label>
      <div class="row" style="margin-top:10px;">
        <label><input id="np-pixel" type="checkbox" /> Pixel Art</label>
        <label><input id="np-hidden" type="checkbox" checked /> Hidden (draft)</label>
      </div>
      <div style="margin-top:12px;">
        <label class="field">Images <input id="np-files" type="file" multiple accept="image/*" /></label>
      </div>
      <div id="np-staged" style="margin-top:12px;"></div>
      <div class="row" style="margin-top:12px;">
        <button id="np-create-btn">Create Project</button>
        <button type="button" class="secondary" id="np-cancel-btn-bottom">Cancel</button>
      </div>
    </div>
  </main>

  <script>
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

    function normalizeTag(raw) {
      return String(raw || '').trim().toLowerCase().replace(/\\s+/g, '-');
    }

    function normalizeSoftwareName(raw) {
      return String(raw || '').trim().replace(/\\s+/g, ' ');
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
        pill.append(document.createTextNode(\`\${pl.categorySlug} / \${pl.folderSlug}\`));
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
        ? \`Added category "\${data.categorySlug}" to folders.ts\`
        : data.createdFolder
          ? \`Added folder "\${data.folderSlug}" to "\${data.categorySlug}"\`
          : \`Reused existing "\${data.categorySlug}/\${data.folderSlug}"\`;
      return data;
    }

    function populateFolderSelect(catSelect, folderSelect, selectedCat, selectedFolder) {
      const cat = taxonomy.find((c) => c.slug === selectedCat) || taxonomy[0];
      if (!cat) return;
      catSelect.innerHTML = taxonomy
        .map((c) => \`<option value="\${c.slug}" \${c.slug === cat.slug ? 'selected' : ''}>\${c.name}</option>\`)
        .join('');
      const folders = cat.folders || [];
      const activeFolder = folders.find((f) => f.slug === selectedFolder) || folders[0];
      folderSelect.innerHTML = folders
        .map((f) => \`<option value="\${f.slug}" \${f.slug === activeFolder?.slug ? 'selected' : ''}>\${f.name}</option>\`)
        .join('');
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

    function renderDatalists() {
      const tags = getAllTags();
      document.getElementById('all-tags-list').innerHTML =
        tags.map((t) => \`<option value="\${t}"></option>\`).join('');

      const software = getAllSoftware();
      document.getElementById('all-software-list').innerHTML =
        software.map((s) => \`<option value="\${s}"></option>\`).join('');
    }

    function renderNewProjectSoftwareUI() {
      const allSoft = getAllSoftware();
      const sel = document.getElementById('np-software-select');
      sel.innerHTML =
        '<option value="">-- Existing software --</option>' +
        allSoft.map((s) => \`<option value="\${s}">\${s}</option>\`).join('');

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
        options.push({ value: \`__separate__:\${npSeparateCover.file}\`, label: \`Separate cover: \${npSeparateCover.file}\` });
      }
      for (const img of stagedImages) {
        options.push({ value: \`image:\${img.file}\`, label: \`Project image: \${img.file}\` });
      }

      if (!npSelectedCover && options[0]) npSelectedCover = options[0].value;
      sel.innerHTML = options.length
        ? options.map((o) => \`<option value="\${o.value}" \${o.value === npSelectedCover ? 'selected' : ''}>\${o.label}</option>\`).join('')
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
        ? \`<img src="\${src}" class="\${isPixel ? 'pixel-art' : ''}" alt="Cover preview" />\`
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
        ? \`/media/\${encodeURIComponent(proj.dirSlug)}/\${encodeURIComponent(proj.cover)}\`
        : '';

      const meta = document.createElement('div');
      meta.className = 'panel';
      meta.innerHTML = \`
        <div class="row" style="justify-content:space-between; margin-bottom:10px;">
          <h2 style="margin:0;">\${proj.title}</h2>
          <button type="button" id="save-one-btn">Save This Project</button>
        </div>
        <div class="grid-2">
          <label class="field">Title <input id="m-title" type="text" value="\${proj.title}" /></label>
          <div class="field">
            <span>Category</span>
            <select id="m-cat"></select>
            <div class="inline-create">
              <input id="m-cat-new" type="text" placeholder="Or create new category..." />
              <button type="button" class="secondary" id="m-cat-create">Create & Use</button>
            </div>
          </div>
          <div class="field">
            <span>Folder</span>
            <select id="m-folder"></select>
            <div class="inline-create">
              <input id="m-folder-new" type="text" placeholder="Or create new folder..." />
              <button type="button" class="secondary" id="m-folder-create">Create & Use</button>
            </div>
          </div>
          <label class="field">Date <input id="m-date" type="text" value="\${proj.date || ''}" /></label>
        </div>

        <div class="row" style="margin-top:8px;">
          <button type="button" class="secondary" id="m-placement-add">+ Add Category/Folder</button>
        </div>
        <div class="tags" id="m-placement-pills"></div>

        <div class="cover-box">
          <div class="cover-preview">
            \${coverSrc
              ? \`<img src="\${coverSrc}" class="\${proj.isPixelArt ? 'pixel-art' : ''}" alt="Cover preview" />\`
              : '<span class="muted">No cover</span>'}
          </div>
          <div style="display:flex; flex-direction:column; gap:8px;">
            <label class="field">Cover file
              <select id="m-cover">
                \${coverCandidates.map((f) => \`<option value="\${f}" \${f === proj.cover ? 'selected' : ''}>\${f}</option>\`).join('')}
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
              \${allSoft.map((s) => \`<option value="\${s}">\${s}</option>\`).join('')}
            </select>
            <button type="button" class="secondary" id="m-soft-add-select">Add</button>
          </div>
          <div class="inline-create">
            <input id="m-soft-new" type="text" list="all-software-list" placeholder="Or create new software..." />
            <button type="button" class="secondary" id="m-soft-add-new">Create & Add</button>
          </div>
          <div class="tags" id="m-soft-pills"></div>
        </div>

        <label class="field" style="margin-top:10px;">Summary <textarea id="m-sum">\${proj.summary || ''}</textarea></label>
        <div class="row" style="margin-top:10px;">
          <label><input id="m-pixel" type="checkbox" \${proj.isPixelArt ? 'checked' : ''} /> Pixel Art</label>
          <label><input id="m-hidden" type="checkbox" \${proj.hidden ? 'checked' : ''} /> Hidden (draft)</label>
          <label class="secondary" style="margin-left:auto; padding:6px 12px; border-radius:999px; cursor:pointer; background:#2d2732; border:1px solid #4a4152;">
            + Add Images <input id="add-imgs-input" type="file" multiple accept="image/*" style="display:none;" />
          </label>
        </div>
      \`;
      container.appendChild(meta);

      meta.querySelector('#save-one-btn').onclick = async () => {
        const status = document.getElementById('status');
        status.textContent = \`Saving \${proj.title}...\`;
        const res = await fetch('/api/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projects: [proj] }),
        });
        status.textContent = res.ok ? \`Saved \${proj.dirSlug}/manifest.json!\` : 'Save failed.';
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
        const key = \`\${next.categorySlug}/\${next.folderSlug}\`;
        if (!proj.placements.some((p) => \`\${p.categorySlug}/\${p.folderSlug}\` === key)) {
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
      meta.querySelector('#m-sum').oninput = (e) => { proj.summary = e.target.value; };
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

      for (const [idx, img] of proj.images.entries()) {
        img.index = idx;
        const key = \`\${proj.dirSlug}:\${idx}\`;
        const card = document.createElement('div');
        card.className = 'img-card';

        const imgEl = document.createElement('img');
        imgEl.src = \`/media/\${encodeURIComponent(proj.dirSlug)}/\${encodeURIComponent(img.file)}\`;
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
            ? \`Remove "\${img.file}" from manifest AND delete the file from disk?\`
            : \`Remove "\${img.file}" from this project's manifest?\`;
          if (!confirm(msg)) return;

          proj.images.splice(idx, 1);
          proj.images.forEach((entry, i) => { entry.index = i; });
          if (proj.cover === img.file) {
            proj.cover = proj.images[0]?.file || '';
          }
          selectedKeys.clear();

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

          document.getElementById('status').textContent = \`Removed \${img.file}.\`;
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

        const listId = \`img-tags-\${proj.dirSlug}-\${idx}\`;
        const tagDatalist = document.createElement('datalist');
        tagDatalist.id = listId;

        const syncTagDatalist = () => {
          const applied = new Set(img.tags.map(normalizeTag));
          const available = getAllTags().filter((t) => !applied.has(t));
          tagDatalist.innerHTML = available.map((t) => \`<option value="\${t}"></option>\`).join('');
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
            if (!existing.has(tag)) {
              img.tags = [...img.tags, tag].sort();
            }
            input.value = '';
            renderImageTags(tagsDiv, img, onTagChange);
            onTagChange();
            input.focus();
          }
        };

        body.append(top, fields, tagsDiv, input, tagDatalist);
        card.append(imgEl, body);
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
      const created = await createTaxonomyEntry({
        currentCategorySlug: catVal,
        folderName: val,
      });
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
      const key = \`\${catVal}/\${folderVal}\`;
      if (!npPlacements.some((p) => \`\${p.categorySlug}/\${p.folderSlug}\` === key)) {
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
      npSelectedCover = \`__separate__:\${file.name}\`;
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
        row.innerHTML = \`<img src="\${dataUrl}" style="width:60px;height:45px;object-fit:cover;border-radius:4px;" /><span>\${f.name}</span>\`;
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
        summary: document.getElementById('np-summary').value,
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
      document.getElementById('np-summary').value = '';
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
        const [slug, idxStr] = key.split(':');
        const p = projects.find((x) => x.dirSlug === slug);
        const img = p?.images[Number(idxStr)];
        if (img) addTagToImage(img, tag);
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
      const [taxRes, projRes] = await Promise.all([
        fetch('/api/taxonomy'),
        fetch('/api/projects'),
      ]);
      taxonomy = await taxRes.json();
      projects = await projRes.json();
      activeSlug = projects[0]?.dirSlug ?? null;
      renderAll();
    })();
  </script>
</body>
</html>`;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');

  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(HTML);
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/taxonomy') {
    sendJson(res, 200, loadTaxonomyFromFoldersTs());
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/taxonomy') {
    try {
      const payload = await readJsonBody(req);
      const result = addTaxonomyToFoldersTs(payload);
      return sendJson(res, 200, { ok: true, ...result });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: String(err) });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/projects') {
    sendJson(res, 200, loadProjects());
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/upload') {
    try {
      const { dirSlug, files } = await readJsonBody(req);
      const safeSlug = sanitizeSlug(dirSlug);
      const targetDir = path.join(PROJECTS_DIR, safeSlug);
      if (!safeSlug || !fs.existsSync(targetDir)) {
        return sendJson(res, 404, { ok: false, error: 'Project folder not found' });
      }
      const saved = [];
      for (const f of Array.isArray(files) ? files : []) {
        const safeName = sanitizeFileName(f.name);
        const base64 = String(f.dataBase64 || '').replace(/^data:[^;]+;base64,/, '');
        fs.writeFileSync(path.join(targetDir, safeName), Buffer.from(base64, 'base64'));
        saved.push(safeName);
      }
      return sendJson(res, 200, { ok: true, files: saved });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: String(err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/delete-image') {
    try {
      const { dirSlug, file } = await readJsonBody(req);
      const safeSlug = sanitizeSlug(dirSlug);
      const safeFile = sanitizeFileName(file);
      const targetDir = path.resolve(PROJECTS_DIR, safeSlug);
      const targetFile = path.resolve(targetDir, safeFile);

      if (!safeSlug || !targetFile.startsWith(targetDir + path.sep)) {
        return sendJson(res, 400, { ok: false, error: 'Invalid path' });
      }
      if (fs.existsSync(targetFile)) {
        fs.unlinkSync(targetFile);
      }
      return sendJson(res, 200, { ok: true });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: String(err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/projects') {
    try {
      const payload = await readJsonBody(req);
      const slug = sanitizeSlug(payload.slug || payload.title);
      if (!slug) return sendJson(res, 400, { ok: false, error: 'Invalid slug' });

      const targetDir = path.join(PROJECTS_DIR, slug);
      if (fs.existsSync(targetDir)) {
        return sendJson(res, 409, { ok: false, error: `Project "${slug}" already exists` });
      }

      const taxonomy = loadTaxonomyFromFoldersTs();
      const catEntry =
        taxonomy.find((c) => c.slug === sanitizeSlug(payload.categorySlug)) || taxonomy[0];
      const folderEntry =
        catEntry?.folders.find((f) => f.slug === sanitizeSlug(payload.folderSlug)) ||
        catEntry?.folders[0];

      fs.mkdirSync(targetDir, { recursive: true });

      const images = [];
      for (const img of Array.isArray(payload.images) ? payload.images : []) {
        const safeName = sanitizeFileName(img.file || img.name);
        if (img.dataBase64) {
          const base64 = String(img.dataBase64).replace(/^data:[^;]+;base64,/, '');
          fs.writeFileSync(path.join(targetDir, safeName), Buffer.from(base64, 'base64'));
        }
        images.push({
          file: safeName,
          alt: String(img.alt || safeName).trim(),
          ...(img.caption ? { caption: String(img.caption).trim() } : {}),
          tags: normalizeTags(img.tags),
          ...(img.isPixelArt ? { isPixelArt: true } : {}),
          ...(img.fitMaxHeight ? { fitMaxHeight: true } : {}),
          ...(img.fullWidth ? { fullWidth: true } : {}),
        });
      }

      let separateCoverFile = '';
      if (payload.separateCover?.dataBase64) {
        separateCoverFile = sanitizeFileName(payload.separateCover.file || payload.separateCover.name || 'cover.webp');
        if (images.some((i) => i.file === separateCoverFile)) {
          const ext = path.extname(separateCoverFile);
          const base = path.basename(separateCoverFile, ext);
          separateCoverFile = `${base}-cover${ext}`;
        }
        const base64 = String(payload.separateCover.dataBase64).replace(/^data:[^;]+;base64,/, '');
        fs.writeFileSync(path.join(targetDir, separateCoverFile), Buffer.from(base64, 'base64'));
      }

      let cover = images[0]?.file || 'cover.webp';
      if (typeof payload.selectedCover === 'string') {
        if (payload.selectedCover.startsWith('__separate__:') && separateCoverFile) {
          cover = separateCoverFile;
        } else if (payload.selectedCover.startsWith('image:')) {
          const chosen = sanitizeFileName(payload.selectedCover.slice('image:'.length));
          if (images.some((i) => i.file === chosen)) cover = chosen;
        }
      } else if (separateCoverFile) {
        cover = separateCoverFile;
      }

      const placements = normalizePlacements(
        Array.isArray(payload.placements) && payload.placements.length > 0
          ? payload.placements
          : [{ categorySlug: catEntry?.slug, folderSlug: folderEntry?.slug }],
        taxonomy
      );

      const manifest = {
        slug,
        title: String(payload.title || slug).trim(),
        categorySlug: placements[0].categorySlug,
        folderSlug: placements[0].folderSlug,
        placements,
        cover,
        ...(payload.date ? { date: String(payload.date).trim() } : {}),
        ...(payload.summary ? { summary: String(payload.summary).trim() } : {}),
        software: normalizeSoftware(payload.software),
        ...(payload.isPixelArt ? { isPixelArt: true } : {}),
        ...(payload.hidden ? { hidden: true } : {}),
        images,
      };

      fs.writeFileSync(
        path.join(targetDir, 'manifest.json'),
        JSON.stringify(manifest, null, 2) + '\n',
        'utf8'
      );

      return sendJson(res, 201, { ok: true, dirSlug: slug, manifest });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: String(err) });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/save') {
    try {
      const parsed = await readJsonBody(req);
      saveProjects(parsed.projects || []);
      return sendJson(res, 200, { ok: true });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: String(err) });
    }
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
