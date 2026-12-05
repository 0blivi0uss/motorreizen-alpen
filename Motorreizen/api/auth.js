// GET  /api/auth  -> { admin: {email} | null, setupOpen }
// POST /api/auth  { action: 'login' | 'logout' | 'setup' | 'wachtwoord', ... }
import { json, currentAdmin, readAccounts, writeAccounts, makeSessionCookie, clearSessionCookie, sameOrigin,
  hashPassword, checkPassword, passwordProblem, normEmail, validEmail, safeEqual, LOCK_AFTER, LOCK_MIN } from './_auth.js';

const DUMMY = hashPassword('niet-gebruikt-wachtwoord-1');
const hasAdmin = d => Object.values(d.users || {}).some(u => u.role === 'admin' && u.hash);

export async function GET(request) {
  try {
    const admin = await currentAdmin(request);
    const { data } = await readAccounts();
    return json({ admin, setupOpen: !hasAdmin(data) });
  } catch (e) { console.error(e); return json({ admin: null, setupOpen: false }); }
}

export async function POST(request) {
  if (!sameOrigin(request)) return json({ error: 'Niet toegestaan' }, 403);
  let b; try { b = await request.json(); } catch { b = {}; }
  try {
    if (b.action === 'logout') return json({ ok: true }, 200, { 'set-cookie': clearSessionCookie() });

    if (b.action === 'setup') { // eenmalig: eerste beheerder aanmaken, alleen met de instelcode
      const code = process.env.SETUP_CODE || '';
      if (!code || !safeEqual(String(b.code || '').trim(), code)) return json({ error: 'Onjuiste instelcode.' }, 403);
      const { data, blobs } = await readAccounts();
      if (hasAdmin(data)) return json({ error: 'Er is al een beheerder. Log in.' }, 409);
      const email = normEmail(b.email);
      if (!validEmail(email)) return json({ error: 'Vul een geldig e-mailadres in.' }, 400);
      const p = passwordProblem(b.password); if (p) return json({ error: p }, 400);
      data.users = { [email]: { role: 'admin', hash: hashPassword(b.password), ver: 1, fails: 0, created: new Date().toISOString() } };
      await writeAccounts(data, blobs);
      return json({ ok: true, admin: { email } }, 200, { 'set-cookie': makeSessionCookie(email, 1) });
    }

    if (b.action === 'login') {
      const email = normEmail(b.email), pw = String(b.password || '');
      const { data, blobs } = await readAccounts();
      const u = data.users?.[email];
      if (!u || !u.hash) { checkPassword(pw, DUMMY); return json({ error: 'E-mailadres of wachtwoord klopt niet.' }, 401); }
      if (u.lockUntil && u.lockUntil > Date.now()) return json({ error: `Te veel pogingen. Probeer het over ${Math.ceil((u.lockUntil - Date.now()) / 60000)} minuten opnieuw.` }, 429);
      if (!checkPassword(pw, u.hash)) {
        u.fails = (u.fails || 0) + 1;
        if (u.fails >= LOCK_AFTER) { u.lockUntil = Date.now() + LOCK_MIN * 60000; u.fails = 0; }
        await writeAccounts(data, blobs);
        return json({ error: 'E-mailadres of wachtwoord klopt niet.' }, 401);
      }
      if (u.fails || u.lockUntil) { u.fails = 0; delete u.lockUntil; await writeAccounts(data, blobs); }
      return json({ ok: true, admin: { email } }, 200, { 'set-cookie': makeSessionCookie(email, u.ver || 0) });
    }

    if (b.action === 'wachtwoord') { // ingelogd: wachtwoord wijzigen
      const admin = await currentAdmin(request); if (!admin) return json({ error: 'Log eerst in.' }, 401);
      const { data, blobs } = await readAccounts(); const u = data.users[admin.email];
      if (!checkPassword(b.oud, u.hash)) return json({ error: 'Huidig wachtwoord klopt niet.' }, 400);
      const p = passwordProblem(b.nieuw); if (p) return json({ error: p }, 400);
      u.hash = hashPassword(b.nieuw); u.ver = (u.ver || 0) + 1;
      await writeAccounts(data, blobs);
      return json({ ok: true }, 200, { 'set-cookie': makeSessionCookie(admin.email, u.ver) });
    }
    return json({ error: 'Onbekende actie' }, 400);
  } catch (e) { console.error('auth-fout', e); return json({ error: 'Er ging iets mis. Probeer het opnieuw.' }, 500); }
}
