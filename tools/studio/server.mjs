import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addTaxonomyToFoldersTs, loadTaxonomyFromFoldersTs, sanitizeSlug } from './taxonomy.mjs';
import {
  MIME,
  PROJECTS_DIR,
  createProjectManifest,
  loadProjects,
  sanitizeFileName,
  saveProjects,
} from './manifests.mjs';
import { ROOT } from './taxonomy.mjs';

const IGNORED_PAIRS_FILE = path.join(ROOT, 'src', 'data', 'ignored-tag-pairs.json');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.join(__dirname, 'ui');

function normalizePairKey(pair) {
  if (!Array.isArray(pair) || pair.length !== 2) return null;
  const a = String(pair[0] || '').trim().toLowerCase().replace(/\s+/g, '-');
  const b = String(pair[1] || '').trim().toLowerCase().replace(/\s+/g, '-');
  if (!a || !b || a === b) return null;
  return [a, b].sort();
}

function loadIgnoredTagPairs() {
  if (!fs.existsSync(IGNORED_PAIRS_FILE)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(IGNORED_PAIRS_FILE, 'utf8'));
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const out = [];
    for (const entry of raw) {
      const pair = Array.isArray(entry) ? entry : String(entry || '').split('||');
      const norm = normalizePairKey(pair);
      if (!norm) continue;
      const key = norm.join('||');
      if (!seen.has(key)) {
        seen.add(key);
        out.push(norm);
      }
    }
    return out;
  } catch {
    return [];
  }
}

function saveIgnoredTagPairs(pairs) {
  const seen = new Set();
  const out = [];
  for (const entry of Array.isArray(pairs) ? pairs : []) {
    const pair = Array.isArray(entry) ? entry : String(entry || '').split('||');
    const norm = normalizePairKey(pair);
    if (!norm) continue;
    const key = norm.join('||');
    if (!seen.has(key)) {
      seen.add(key);
      out.push(norm);
    }
  }
  fs.mkdirSync(path.dirname(IGNORED_PAIRS_FILE), { recursive: true });
  fs.writeFileSync(IGNORED_PAIRS_FILE, JSON.stringify(out, null, 2) + '\n', 'utf8');
  return out;
}

const UI_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
};

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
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

export function startStudioServer() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname.startsWith('/ui/'))) {
      const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/ui\//, '');
      const resolved = path.resolve(UI_DIR, rel);
      const ext = path.extname(resolved).toLowerCase();
      if (resolved.startsWith(UI_DIR + path.sep) && UI_MIME[ext] && fs.existsSync(resolved)) {
        res.writeHead(200, { 'Content-Type': UI_MIME[ext] });
        fs.createReadStream(resolved).pipe(res);
        return;
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/taxonomy') {
      return sendJson(res, 200, loadTaxonomyFromFoldersTs());
    }

    if (req.method === 'POST' && url.pathname === '/api/taxonomy') {
      try {
        const payload = await readJsonBody(req);
        return sendJson(res, 200, { ok: true, ...addTaxonomyToFoldersTs(payload) });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/ignored-tag-pairs') {
          return sendJson(res, 200, loadIgnoredTagPairs());
        }

        if (req.method === 'POST' && url.pathname === '/api/ignored-tag-pairs') {
          try {
            const parsed = await readJsonBody(req);
            const pairs = saveIgnoredTagPairs(parsed.pairs || []);
            return sendJson(res, 200, { ok: true, pairs });
          } catch (err) {
            return sendJson(res, 400, { ok: false, error: String(err) });
          }
        }

    if (req.method === 'GET' && url.pathname === '/api/projects') {
      return sendJson(res, 200, loadProjects());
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
        if (fs.existsSync(targetFile)) fs.unlinkSync(targetFile);
        return sendJson(res, 200, { ok: true });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/projects') {
      try {
        const payload = await readJsonBody(req);
        const created = createProjectManifest(payload);
        return sendJson(res, 201, { ok: true, ...created });
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { ok: false, error: String(err) });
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
}
