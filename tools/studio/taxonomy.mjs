import fs from 'node:fs';
import path from 'node:path';

export const ROOT = process.cwd();
export const FOLDERS_FILE = path.join(ROOT, 'src', 'data', 'folders.ts');
export const FOLDERS_BACKUP = path.join(ROOT, 'src', 'data', 'folders.ts.bak');

export function sanitizeSlug(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function titleFromSlug(slug) {
  return String(slug || '')
    .split('-')
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}

export function normalizePlacements(input, taxonomy) {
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

export function loadTaxonomyFromFoldersTs() {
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

export function addTaxonomyToFoldersTs({ categoryName, categorySlug, folderName, folderSlug }) {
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

    nextSource = `${original.slice(0, bounds.closeBracket)}${newCatBlock}${original.slice(bounds.closeBracket)}`;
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
