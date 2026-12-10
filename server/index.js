'use strict';
process.env.TZ = process.env.TZ || 'Asia/Kolkata';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { currentUser } = require('./auth');
const { routes, HttpError } = require('./routes');
const seed = require('./seed');

const PORT = parseInt(process.env.PORT || '3000', 10);
const PUBLIC = path.join(__dirname, '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png' };
const SECURITY = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; script-src 'self'; frame-ancestors 'none'"
};

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 100000) { reject(new HttpError(413, 'TOO_LARGE', 'Request too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); } catch { reject(new HttpError(400, 'BAD_JSON', 'Invalid JSON')); } });
  });
}

async function handleApi(req, res, url) {
  try {
    const route = routes.find(r => r.method === req.method && r.re.test(url.pathname));
    if (!route) throw new HttpError(404, 'NOT_FOUND', 'Not found');
    if (req.method === 'POST' && !String(req.headers['content-type'] || '').startsWith('application/json') && req.headers['content-length'] !== '0')
      throw new HttpError(415, 'JSON_ONLY', 'JSON required');
    const user = currentUser(req);
    if (route.roles) {
      if (!user) throw new HttpError(401, 'UNAUTHENTICATED', 'Please sign in');
      if (!route.roles.includes(user.role)) throw new HttpError(403, 'FORBIDDEN', 'You do not have access to this');
    }
    const body = req.method === 'POST' ? await readBody(req) : {};
    const params = route.re.exec(url.pathname).groups || {};
    const query = Object.fromEntries(url.searchParams);
    const data = route.fn({ req, res, user, body, params, query, ip: req.socket.remoteAddress });
    send(res, 200, { success: true, data });
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { success: false, code: e.code, message: e.message });
    console.error(e);
    send(res, 500, { success: false, code: 'SERVER_ERROR', message: 'Something went wrong on the server' });
  }
}

function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain', ...SECURITY }); return res.end('Not found');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...SECURITY });
  fs.createReadStream(file).pipe(res);
}

function createServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return handleApi(req, res, url);
    serveStatic(req, res, url);
  });
}

if (require.main === module) {
  if (seed()) console.log('Seeded demo data. See README for demo logins.');
  createServer().listen(PORT, () => console.log(`MediQueue running at http://localhost:${PORT}`));
}
module.exports = { createServer, seed };
