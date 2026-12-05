// GET /api/reis?id=... -> één bewaarde reisgids
import { head } from '@vercel/blob';
export async function GET(request) {
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!/^[a-z0-9-]{3,70}$/.test(id)) return Response.json({ fout: 'Onbekende reis' }, { status: 400 });
  try {
    const meta = await head(`reizen/${id}.json`);
    const r = await fetch(meta.url, { cache: 'no-store' });
    return new Response(await r.text(), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=60' } });
  } catch {
    return Response.json({ fout: 'Deze reis bestaat niet (meer).' }, { status: 404 });
  }
}
