// GET    /api/reizen          -> lijst van bewaarde reisgidsen (openbaar)
// DELETE /api/reizen?id=...   -> reisgids verwijderen (alleen beheerder)
import { list, del } from '@vercel/blob';
import { currentAdmin, sameOrigin, json } from './_auth.js';

export async function GET() {
  try {
    const { blobs } = await list({ prefix: 'reizen/', limit: 100 });
    const items = await Promise.all(blobs.sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt)).slice(0, 60).map(async b => {
      try {
        const r = await (await fetch(b.url)).json();
        return { id: r.id, titel: r.titel, regio: r.regio, dagen: r.dagen?.length || r.duur_dagen, organisator: r.organisator, foto: r.dagen?.find(d => d.fotos?.length)?.fotos[0]?.src || null, gemaakt: r.gemaakt };
      } catch { return null; }
    }));
    return json(items.filter(Boolean));
  } catch (e) { console.error(e); return json([]); }
}

export async function DELETE(request) {
  if (!sameOrigin(request)) return json({ error: 'Niet toegestaan' }, 403);
  if (!(await currentAdmin(request))) return json({ error: 'Log eerst in als beheerder.' }, 401);
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!/^[a-z0-9-]{3,70}$/.test(id)) return json({ error: 'Onbekende reis' }, 400);
  const { blobs } = await list({ prefix: `reizen/${id}.json`, limit: 1 });
  if (!blobs.length) return json({ error: 'Reis niet gevonden' }, 404);
  await del(blobs[0].url);
  return json({ ok: true });
}
