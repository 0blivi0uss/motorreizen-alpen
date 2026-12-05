// GET /api/reizen -> lijst van bewaarde reisgidsen
import { list } from '@vercel/blob';
export async function GET() {
  try {
    const { blobs } = await list({ prefix: 'reizen/', limit: 100 });
    const items = await Promise.all(blobs.sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt)).slice(0, 40).map(async b => {
      try {
        const r = await (await fetch(b.url)).json();
        return { id: r.id, titel: r.titel, regio: r.regio, dagen: r.dagen?.length || r.duur_dagen, organisator: r.organisator, foto: r.dagen?.find(d => d.fotos?.length)?.fotos[0]?.src || null, gemaakt: r.gemaakt };
      } catch { return null; }
    }));
    return Response.json(items.filter(Boolean), { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    console.error(e);
    return Response.json([], { status: 200, headers: { 'cache-control': 'no-store' } });
  }
}
