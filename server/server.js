'use strict';
/*
 * Aurora server: serves the Aurora page and a small document database with
 * accounts, roles and live updates. No third-party packages.
 *
 * Roles
 *   admin   – owner: reads and writes everything, manages accounts
 *   viewer  – accountant: reads everything, writes nothing
 *   manager – reads the roster, reads and writes attendance only
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const WEB_DIR = path.join(__dirname, '..', 'web');
const SETUP_TOKEN = process.env.SETUP_TOKEN || '';
const COOKIE_SECURE = process.env.COOKIE_SECURE !== '0';
const SESSION_DAYS = 30;
const MAX_BODY = 25 * 1024 * 1024;

fs.mkdirSync(path.join(DATA_DIR, 'backups'), { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'aurora.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS docs (
    col TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL, updated_by TEXT,
    PRIMARY KEY (col, id));
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL, role TEXT NOT NULL, pass TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS writes (
    at TEXT NOT NULL, user TEXT, col TEXT, id TEXT, op TEXT);
`);

const ROLES = ['admin', 'viewer', 'manager'];
const canRead = (role, col) => role === 'admin' || role === 'viewer' || (role === 'manager' && (col === 'att' || col === 'roster'));
const canWrite = (role, col) => role === 'admin' || (role === 'manager' && col === 'att');
const COL_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ID_RE = /^[A-Za-z0-9_.:\-]{1,200}$/;
const now = () => new Date().toISOString();

/* ---------- passwords and sessions ---------- */
function hashPass(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `s1$${salt.toString('base64')}$${key.toString('base64')}`;
}
function checkPass(pw, stored) {
  const [v, s, k] = String(stored).split('$');
  if (v !== 's1') return false;
  const key = crypto.scryptSync(pw, Buffer.from(s, 'base64'), 64, { N: 16384, r: 8, p: 1 });
  const want = Buffer.from(k, 'base64');
  return want.length === key.length && crypto.timingSafeEqual(want, key);
}
const validPass = pw => typeof pw === 'string' && pw.length >= 8 && pw.length <= 200;
const validUser = u => typeof u === 'string' && /^[A-Za-z0-9_.\-@]{3,64}$/.test(u);

function newSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const exp = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  db.prepare('INSERT INTO sessions (token,user_id,created_at,expires_at) VALUES (?,?,?,?)').run(token, userId, now(), exp);
  return token;
}
function sessionUser(req) {
  const m = /(?:^|;\s*)aurora_sid=([A-Za-z0-9_-]+)/.exec(req.headers.cookie || '');
  if (!m) return null;
  const row = db.prepare(`SELECT u.id,u.username,u.name,u.role,s.expires_at,s.token FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?`).get(m[1]);
  if (!row) return null;
  if (row.expires_at < now()) { db.prepare('DELETE FROM sessions WHERE token=?').run(row.token); return null; }
  return row;
}
const cookie = (token, maxAge) => `aurora_sid=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${COOKIE_SECURE ? '; Secure' : ''}`;
const userCount = () => db.prepare('SELECT COUNT(*) AS n FROM users').get().n;

/* login throttling: 10 failures per 15 minutes per address */
const fails = new Map();
function throttled(ip) {
  const f = fails.get(ip);
  return f && f.n >= 10 && Date.now() - f.t < 15 * 60e3;
}
function failed(ip) {
  const f = fails.get(ip);
  if (!f || Date.now() - f.t > 15 * 60e3) fails.set(ip, { n: 1, t: Date.now() });
  else f.n++;
}

/* ---------- live updates (server-sent events) ---------- */
const clients = new Set();
function broadcast(ev) {
  const line = `event: change\ndata: ${JSON.stringify(ev)}\n\n`;
  for (const c of clients) if (canRead(c.role, ev.c)) { try { c.res.write(line); } catch (e) { /* closed */ } }
}
setInterval(() => { for (const c of clients) { try { c.res.write(': ping\n\n'); } catch (e) { /* closed */ } } }, 25e3).unref();

/* ---------- documents ---------- */
const getCol = col => db.prepare('SELECT id,data,version,updated_at FROM docs WHERE col=? ORDER BY id').all(col)
  .map(r => ({ id: r.id, data: JSON.parse(r.data), version: r.version, updatedAt: r.updated_at }));
function putDoc(col, id, data, who) {
  const at = now();
  const prev = db.prepare('SELECT version FROM docs WHERE col=? AND id=?').get(col, id);
  const version = prev ? prev.version + 1 : 1;
  db.prepare(`INSERT INTO docs (col,id,data,version,updated_at,updated_by) VALUES (?,?,?,?,?,?)
    ON CONFLICT(col,id) DO UPDATE SET data=excluded.data,version=excluded.version,updated_at=excluded.updated_at,updated_by=excluded.updated_by`)
    .run(col, id, JSON.stringify(data), version, at, who);
  db.prepare('INSERT INTO writes (at,user,col,id,op) VALUES (?,?,?,?,?)').run(at, who, col, id, 'set');
  broadcast({ c: col, id, op: 'set', data, version, updatedAt: at });
  return { id, version, updatedAt: at };
}
function delDoc(col, id, who) {
  db.prepare('DELETE FROM docs WHERE col=? AND id=?').run(col, id);
  db.prepare('INSERT INTO writes (at,user,col,id,op) VALUES (?,?,?,?,?)').run(now(), who, col, id, 'delete');
  broadcast({ c: col, id, op: 'delete' });
}
function exportAll() {
  const cols = {};
  for (const r of db.prepare('SELECT col,id,data FROM docs ORDER BY col,id').all()) (cols[r.col] = cols[r.col] || {})[r.id] = JSON.parse(r.data);
  return { app: 'aurora', exportedAt: now(), cols };
}

/* daily backup, 30 kept */
function backup() {
  try {
    const dir = path.join(DATA_DIR, 'backups');
    const f = path.join(dir, `aurora-${now().slice(0, 10)}.json`);
    fs.writeFileSync(f, JSON.stringify(exportAll()));
    const old = fs.readdirSync(dir).filter(n => /^aurora-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().slice(0, -30);
    old.forEach(n => fs.unlinkSync(path.join(dir, n)));
  } catch (e) { console.error('backup failed', e.message); }
}
setTimeout(backup, 60e3).unref();
setInterval(backup, 24 * 3600e3).unref();

/* ---------- http helpers ---------- */
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
function send(res, code, body, headers = {}) {
  const isObj = typeof body !== 'string' && !Buffer.isBuffer(body);
  res.writeHead(code, { ...SEC_HEADERS, 'Cache-Control': 'no-store', ...(isObj ? { 'Content-Type': 'application/json; charset=utf-8' } : {}), ...headers });
  res.end(isObj ? JSON.stringify(body) : body);
}
const fail = (res, code, msg) => send(res, code, { error: msg });
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { reject(Object.assign(new Error('too large'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(Object.assign(new Error('bad json'), { code: 400 })); } });
    req.on('error', reject);
  });
}
const clientIp = req => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

/* ---------- static files ---------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
function serveIndex(res) {
  let html = fs.readFileSync(path.join(WEB_DIR, 'index.html'), 'utf8');
  const head = '<link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#4a1529"><link rel="icon" href="/icon.svg"><link rel="apple-touch-icon" href="/icon-192.png"><script src="/aurora-adapter.js"></script>';
  html = html.replace('</head>', head + '</head>');
  send(res, 200, html, { 'Content-Type': TYPES['.html'] });
}
function serveStatic(req, res, p) {
  const f = path.normalize(path.join(WEB_DIR, p));
  if (!f.startsWith(WEB_DIR + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return serveIndex(res);
  send(res, 200, fs.readFileSync(f), { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
}

/* ---------- api ---------- */
async function api(req, res, url) {
  const p = url.pathname.slice(4);   /* after /api */
  const m = req.method;
  if (m !== 'GET' && req.headers['x-aurora'] !== '1') return fail(res, 403, 'missing header');
  const ip = clientIp(req);

  if (p === '/health') return send(res, 200, { ok: true });

  if (p === '/state' && m === 'GET') {
    const u = sessionUser(req);
    return send(res, 200, { setup: userCount() === 0, needsToken: !!SETUP_TOKEN, user: u ? { username: u.username, name: u.name, role: u.role } : null });
  }

  if (p === '/setup' && m === 'POST') {
    if (userCount() > 0) return fail(res, 409, 'already set up');
    if (throttled(ip)) return fail(res, 429, 'too many attempts');
    const b = await readBody(req);
    if (SETUP_TOKEN && b.token !== SETUP_TOKEN) { failed(ip); return fail(res, 403, 'wrong setup code'); }
    if (!validUser(b.username) || !validPass(b.password)) return fail(res, 400, 'invalid username or password');
    const r = db.prepare('INSERT INTO users (username,name,role,pass,created_at) VALUES (?,?,?,?,?)').run(b.username, String(b.name || b.username).slice(0, 80), 'admin', hashPass(b.password), now());
    const t = newSession(Number(r.lastInsertRowid));
    return send(res, 200, { ok: true }, { 'Set-Cookie': cookie(t, SESSION_DAYS * 86400) });
  }

  if (p === '/login' && m === 'POST') {
    if (throttled(ip)) return fail(res, 429, 'too many attempts');
    const b = await readBody(req);
    const u = db.prepare('SELECT id,pass FROM users WHERE username=?').get(String(b.username || ''));
    if (!u || !checkPass(String(b.password || ''), u.pass)) { failed(ip); return fail(res, 401, 'wrong username or password'); }
    fails.delete(ip);
    const t = newSession(u.id);
    return send(res, 200, { ok: true }, { 'Set-Cookie': cookie(t, SESSION_DAYS * 86400) });
  }

  const user = sessionUser(req);
  if (!user) return fail(res, 401, 'not signed in');

  if (p === '/logout' && m === 'POST') {
    db.prepare('DELETE FROM sessions WHERE token=?').run(user.token);
    return send(res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
  }

  if (p === '/me/password' && m === 'POST') {
    const b = await readBody(req);
    const row = db.prepare('SELECT pass FROM users WHERE id=?').get(user.id);
    if (!checkPass(String(b.old || ''), row.pass)) return fail(res, 403, 'wrong current password');
    if (!validPass(b.password)) return fail(res, 400, 'password too short');
    db.prepare('UPDATE users SET pass=? WHERE id=?').run(hashPass(b.password), user.id);
    db.prepare('DELETE FROM sessions WHERE user_id=? AND token<>?').run(user.id, user.token);
    return send(res, 200, { ok: true });
  }

  if (p === '/events' && m === 'GET') {
    res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 3000\n\n');
    const c = { res, role: user.role };
    clients.add(c);
    req.on('close', () => clients.delete(c));
    return;
  }

  let mm;
  if ((mm = /^\/col\/([^/]+)$/.exec(p))) {
    const col = decodeURIComponent(mm[1]);
    if (!COL_RE.test(col)) return fail(res, 400, 'bad collection');
    if (m === 'GET') {
      if (!canRead(user.role, col)) return fail(res, 403, 'permission-denied');
      return send(res, 200, { docs: getCol(col) });
    }
    if (m === 'POST') {
      if (!canWrite(user.role, col)) return fail(res, 403, 'permission-denied');
      const b = await readBody(req);
      if (!b || typeof b.data !== 'object' || Array.isArray(b.data)) return fail(res, 400, 'bad data');
      return send(res, 200, putDoc(col, crypto.randomBytes(12).toString('base64url'), b.data, user.username));
    }
  }
  if ((mm = /^\/doc\/([^/]+)\/([^/]+)$/.exec(p))) {
    const col = decodeURIComponent(mm[1]), id = decodeURIComponent(mm[2]);
    if (!COL_RE.test(col) || !ID_RE.test(id)) return fail(res, 400, 'bad path');
    if (m === 'GET') {
      if (!canRead(user.role, col)) return fail(res, 403, 'permission-denied');
      const r = db.prepare('SELECT data,version,updated_at FROM docs WHERE col=? AND id=?').get(col, id);
      return send(res, 200, r ? { exists: true, data: JSON.parse(r.data), version: r.version, updatedAt: r.updated_at } : { exists: false });
    }
    if (!canWrite(user.role, col)) return fail(res, 403, 'permission-denied');
    if (m === 'PUT') {
      const b = await readBody(req);
      if (!b || typeof b.data !== 'object' || Array.isArray(b.data) || b.data === null) return fail(res, 400, 'bad data');
      let data = b.data;
      if (b.merge) {
        const r = db.prepare('SELECT data FROM docs WHERE col=? AND id=?').get(col, id);
        data = { ...(r ? JSON.parse(r.data) : {}), ...b.data };
      }
      return send(res, 200, putDoc(col, id, data, user.username));
    }
    if (m === 'DELETE') { delDoc(col, id, user.username); return send(res, 200, { ok: true }); }
  }

  /* admin only from here */
  if (user.role !== 'admin') return fail(res, 403, 'permission-denied');

  if (p === '/export' && m === 'GET') {
    return send(res, 200, JSON.stringify(exportAll()), { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="aurora-data-${now().slice(0, 10)}.json"` });
  }
  if (p === '/import' && m === 'POST') {
    const b = await readBody(req);
    if (!b || b.app !== 'aurora' || typeof b.cols !== 'object') return fail(res, 400, 'not an Aurora export');
    const have = db.prepare('SELECT COUNT(*) AS n FROM docs').get().n;
    if (have > 0 && b.replace !== true) return fail(res, 409, 'database is not empty');
    backup();
    let n = 0;
    db.exec('BEGIN');
    try {
      if (b.replace === true) db.exec('DELETE FROM docs');
      const ins = db.prepare('INSERT INTO docs (col,id,data,version,updated_at,updated_by) VALUES (?,?,?,1,?,?)');
      const at = now();
      for (const [col, docs] of Object.entries(b.cols)) {
        if (!COL_RE.test(col) || typeof docs !== 'object') continue;
        for (const [id, data] of Object.entries(docs)) { if (ID_RE.test(id) && data && typeof data === 'object') { ins.run(col, id, JSON.stringify(data), at, user.username); n++; } }
      }
      db.prepare('INSERT INTO writes (at,user,col,id,op) VALUES (?,?,?,?,?)').run(at, user.username, '*', '*', 'import ' + n);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    for (const c of clients) { try { c.res.write('event: reload\ndata: {}\n\n'); } catch (e) { /* closed */ } }
    return send(res, 200, { ok: true, documents: n });
  }

  if (p === '/users' && m === 'GET') {
    return send(res, 200, { users: db.prepare('SELECT id,username,name,role,created_at AS createdAt FROM users ORDER BY id').all(), me: user.id });
  }
  if (p === '/users' && m === 'POST') {
    const b = await readBody(req);
    if (!validUser(b.username)) return fail(res, 400, 'username: 3-64 latin letters, digits, . _ - @');
    if (!validPass(b.password)) return fail(res, 400, 'password: at least 8 characters');
    if (!ROLES.includes(b.role)) return fail(res, 400, 'bad role');
    try {
      db.prepare('INSERT INTO users (username,name,role,pass,created_at) VALUES (?,?,?,?,?)').run(b.username, String(b.name || b.username).slice(0, 80), b.role, hashPass(b.password), now());
    } catch (e) { return fail(res, 409, 'username taken'); }
    return send(res, 200, { ok: true });
  }
  if ((mm = /^\/users\/(\d+)$/.exec(p))) {
    const id = Number(mm[1]);
    const target = db.prepare('SELECT id,role FROM users WHERE id=?').get(id);
    if (!target) return fail(res, 404, 'no such user');
    const admins = () => db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin'").get().n;
    if (m === 'DELETE') {
      if (id === user.id) return fail(res, 400, 'cannot delete yourself');
      db.prepare('DELETE FROM users WHERE id=?').run(id);
      return send(res, 200, { ok: true });
    }
    if (m === 'PUT') {
      const b = await readBody(req);
      if (b.role !== undefined) {
        if (!ROLES.includes(b.role)) return fail(res, 400, 'bad role');
        if (target.role === 'admin' && b.role !== 'admin' && admins() <= 1) return fail(res, 400, 'keep at least one owner');
        db.prepare('UPDATE users SET role=? WHERE id=?').run(b.role, id);
      }
      if (b.name !== undefined) db.prepare('UPDATE users SET name=? WHERE id=?').run(String(b.name).slice(0, 80), id);
      if (b.password !== undefined) {
        if (!validPass(b.password)) return fail(res, 400, 'password: at least 8 characters');
        db.prepare('UPDATE users SET pass=? WHERE id=?').run(hashPass(b.password), id);
        db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
      }
      return send(res, 200, { ok: true });
    }
  }
  return fail(res, 404, 'not found');
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'method');
    if (url.pathname === '/' || url.pathname === '/index.html') return serveIndex(res);
    return serveStatic(req, res, decodeURIComponent(url.pathname));
  } catch (e) {
    if (!res.headersSent) fail(res, e.code === 413 ? 413 : e.code === 400 ? 400 : 500, e.code ? e.message : 'server error');
    if (!e.code) console.error(e);
  }
});
server.listen(PORT, () => console.log(`Aurora listening on ${PORT}`));
process.on('SIGTERM', () => { server.close(); db.close(); process.exit(0); });

