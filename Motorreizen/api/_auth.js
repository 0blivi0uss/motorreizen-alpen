// Gedeelde code voor het beheerdersaccount: wachtwoorden (scrypt), sessiecookie (HMAC) en opslag in Vercel Blob.
// Opzet gelijk aan het inkoopportaal: e-mail + wachtwoord, sessie van 12 uur, blokkade na 5 foute pogingen.
import crypto from 'node:crypto';
import { put, list, del } from '@vercel/blob';

const SECRET = process.env.SESSION_SECRET || '';
const SESSION_HOURS = 12;
export const COOKIE = 'mr_sess';
export const LOCK_AFTER = 5, LOCK_MIN = 15;
const PREFIX = 'beheer/accounts-';

// ---------- wachtwoorden ----------
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${h.toString('hex')}`;
}
export function checkPassword(pw, stored) {
  try {
    const [, s, h] = String(stored).split('$');
    const a = crypto.scryptSync(String(pw), Buffer.from(s, 'hex'), 64, { N: 16384, r: 8, p: 1 });
    const b = Buffer.from(h, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch { return false; }
}
export function passwordProblem(pw) {
  pw = String(pw || '');
  if (pw.length < 10) return 'Kies een wachtwoord van minstens 10 tekens.';
  if (pw.length > 200) return 'Dat wachtwoord is te lang.';
  if (!/[a-zA-Z]/.test(pw) || !/[0-9\W_]/.test(pw)) return 'Gebruik letters én cijfers of leestekens.';
  return null;
}
export const normEmail = e => String(e || '').trim().toLowerCase().slice(0, 200);
export const validEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
export const safeEqual = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

// ---------- accounts (Blob, pad met willekeurige toevoeging; alleen via de server te vinden) ----------
export async function readAccounts() {
  const { blobs } = await list({ prefix: PREFIX, limit: 20 });
  if (!blobs.length) return { data: { users: {} }, blobs };
  blobs.sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));
  const r = await fetch(blobs[0].url, { cache: 'no-store' });
  return { data: await r.json(), blobs };
}
export async function writeAccounts(data, oldBlobs = []) {
  await put(PREFIX + 'data.json', JSON.stringify(data), { access: 'public', addRandomSuffix: true, contentType: 'application/json', cacheControlMaxAge: 60 });
  if (oldBlobs.length) await del(oldBlobs.map(b => b.url)).catch(() => {});
}

// ---------- sessies ----------
const sign = v => crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
export function makeSessionCookie(email, ver) {
  if (!SECRET) throw new Error('SESSION_SECRET ontbreekt');
  const payload = Buffer.from(JSON.stringify({ e: email, v: ver, x: Date.now() + SESSION_HOURS * 3600e3 })).toString('base64url');
  return `${COOKIE}=${payload}.${sign(payload)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_HOURS * 3600}`;
}
export const clearSessionCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
function readCookie(request) {
  const c = request.headers.get('cookie') || '';
  const m = c.split(/;\s*/).find(x => x.startsWith(COOKIE + '='));
  return m ? m.slice(COOKIE.length + 1) : null;
}
// Geeft { email } terug als er een geldige beheerderssessie is, anders null.
export async function currentAdmin(request) {
  if (!SECRET) return null;
  const raw = readCookie(request); if (!raw) return null;
  const [payload, sig] = raw.split('.');
  if (!payload || !sig || !safeEqual(sig, sign(payload))) return null;
  let s; try { s = JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch { return null; }
  if (!s.x || s.x < Date.now()) return null;
  const { data } = await readAccounts();
  const u = data.users?.[s.e];
  if (!u || u.role !== 'admin' || (u.ver || 0) !== s.v) return null; // ver wijzigt bij nieuw wachtwoord: oude sessies vervallen
  return { email: s.e };
}
// Alleen verzoeken van de eigen site (tegen CSRF)
export function sameOrigin(request) {
  const o = request.headers.get('origin');
  if (!o) return request.headers.get('sec-fetch-site') === 'same-origin';
  try { return new URL(o).host === new URL(request.url).host; } catch { return false; }
}
export const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
