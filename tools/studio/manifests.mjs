import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadTaxonomyFromFoldersTs, normalizePlacements, sanitizeSlug } from './taxonomy.mjs';

export const PROJECTS_DIR = path.join(ROOT, 'src', 'content-data', 'projects');

export const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

export function sanitizeFileName(name) {
  const ext = path.extname(name || '').toLowerCase();
  const base =
    path
      .basename(name || 'image', ext)
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'image';
  return `${base}${MIME[ext] ? ext : '.webp'}`;
}

export function normalizeSoftware(input) {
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

export function normalizeTags(input) {
  return Array.from(
    new Set(
      (Array.isArray(input) ? input : [])
        .map((t) => String(t).trim().toLowerCase().replace(/\s+/g, '-'))
        .filter(Boolean)
    )
  ).sort();
}

export function listManifestFiles() {
  if (!fs.existsSync(PROJECTS_DIR)) return [];
  return fs
    .readdirSync(PROJECTS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => ({
      dirSlug: d.name,
      filePath: path.join(PROJECTS_DIR, d.name, 'manifest.json'),
    }))
    .filter((item) => fs.existsSync(item.filePath));
}

export function loadProjects() {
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

export function saveProjects(updates) {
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
    if (typeof update.summary === 'string') raw.summary = update.summary;
    if (update.software !== undefined) raw.software = normalizeSoftware(update.software);

    if (update.isPixelArt) raw.isPixelArt = true;
    else delete raw.isPixelArt;

    if (update.hidden) raw.hidden = true;
    else delete raw.hidden;

    // Preserves the reordered sequence sent by the client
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

export function createProjectManifest(payload) {
  const slug = sanitizeSlug(payload.slug || payload.title);
  if (!slug) throw new Error('Invalid slug');

  const targetDir = path.join(PROJECTS_DIR, slug);
  if (fs.existsSync(targetDir)) {
    const err = new Error(`Project "${slug}" already exists`);
    err.statusCode = 409;
    throw err;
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
    ...(payload.summary ? { summary: String(payload.summary) } : {}),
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

  return { dirSlug: slug, manifest };
}
