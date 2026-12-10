'use strict';
const crypto = require('crypto');
const { get, run } = require('./db');

const COOKIE = 'mq_sid';
const WEEK = 7 * 24 * 3600;

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return salt.toString('hex') + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
}
function verifyPassword(pw, stored) {
  const [s, h] = String(stored).split(':');
  if (!s || !h) return false;
  const a = crypto.scryptSync(pw, Buffer.from(s, 'hex'), 64), b = Buffer.from(h, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const sha = t => crypto.createHash('sha256').update(t).digest('hex');

function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  run('INSERT INTO sessions (token_hash, user_id, expires) VALUES (?,?,?)', sha(token), userId, Math.floor(Date.now() / 1000) + WEEK);
  const secure = process.env.COOKIE_SECURE === 'true' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${WEEK}${secure}`);
}
function readToken(req) {
  const m = (req.headers.cookie || '').match(new RegExp(COOKIE + '=([a-f0-9]+)'));
  return m && m[1];
}
function destroySession(req, res) {
  const t = readToken(req);
  if (t) run('DELETE FROM sessions WHERE token_hash = ?', sha(t));
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}
function currentUser(req) {
  const t = readToken(req);
  if (!t) return null;
  const u = get(`SELECT u.id, u.name, u.email, u.phone, u.role, u.active, s.expires
                 FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`, sha(t));
  if (!u || !u.active || u.expires < Date.now() / 1000) return null;
  delete u.expires;
  return u;
}

// Simple in-memory login throttle: 8 failures per 10 minutes per ip+email.
const fails = new Map();
const key = (ip, email) => ip + '|' + email;
function throttled(ip, email) {
  const f = fails.get(key(ip, email));
  return !!f && f.until > Date.now() && f.n >= 8;
}
function noteFail(ip, email) {
  const k = key(ip, email), f = fails.get(k);
  if (!f || f.until < Date.now()) fails.set(k, { n: 1, until: Date.now() + 600000 });
  else f.n++;
}
const clearFails = (ip, email) => fails.delete(key(ip, email));

module.exports = { hashPassword, verifyPassword, createSession, destroySession, currentUser, throttled, noteFail, clearFails };
