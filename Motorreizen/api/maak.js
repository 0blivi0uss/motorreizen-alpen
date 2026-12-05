// POST /api/maak  { url, start }  ->  NDJSON-stream met voortgang, eindigt met {klaar:true,id} of {fout}
// Leest een reispagina, laat AI (Vercel AI Gateway) de reis uitlezen, zoekt coördinaten, routes en foto's
// en bewaart het resultaat als JSON in Vercel Blob.
import { generateText, Output } from 'ai';
import { z } from 'zod';
import { put } from '@vercel/blob';
import dns from 'node:dns/promises';
import net from 'node:net';
import { currentAdmin, sameOrigin, json } from './_auth.js';


// Gemini 2.5 Flash werkt met het gratis AI Gateway-tegoed; met betaald tegoed kan REIS_MODEL bijv. op anthropic/claude-sonnet-5.5
const MODEL = process.env.REIS_MODEL || 'google/gemini-2.5-flash';
const UA = 'Motorreizen-reisgids/1.0 (vercel; persoonlijk project)';
class Fout extends Error {}
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- schema dat de AI moet invullen ----------
const Waypoint = z.object({
  naam: z.string().describe('Plaats, pas of bezienswaardigheid zoals op de pagina, zonder extra tekst'),
  soort: z.enum(['plaats', 'pas', 'bezienswaardigheid', 'hotel']),
  land: z.string().describe('Land in het Nederlands'),
  hoogte_m: z.number().nullable().describe('Alleen bij passen: hoogte in meters (van de pagina, anders algemeen bekend)'),
  lat: z.number(), lon: z.number(),
});
const Dag = z.object({
  n: z.number().int(),
  titel: z.string(),
  km_kort: z.number().nullable().describe('Kilometers volgens de pagina (korte of enige variant)'),
  km_lang: z.number().nullable().describe('Kilometers lange variant als die genoemd wordt, anders null'),
  type: z.string().describe('Bijv. "Rondrit vanuit X", "Transfer", "Aanreis", "Rustdag"'),
  overnachting: z.string().describe('Plaats van overnachting na deze dag, of "Thuis"'),
  tekst: z.string().describe('Samenvatting in het Nederlands, 2-4 zinnen, alleen op basis van de pagina'),
  hoogtepunten: z.array(z.string()).describe('3-5 korte punten'),
  waypoints: z.array(Waypoint).describe('Route in rijvolgorde: start (hotel/plaats), genoemde plaatsen en passen, eindpunt. 3-15 punten.'),
  foto_zoektermen: z.array(z.string()).describe('1-2 zoektermen voor een landschapsfoto op Wikimedia Commons, bijv. "Passo Giau" of "Lago di Braies"'),
});
const Reis = z.object({
  is_reis: z.boolean().describe('false als de pagina geen reis met een dagprogramma beschrijft'),
  titel: z.string(),
  organisator: z.string().nullable(),
  regio: z.string().describe('Bijv. "Oostenrijk · Zwitserland · Italië"'),
  samenvatting: z.string().describe('2-3 zinnen in het Nederlands'),
  duur_dagen: z.number().int().nullable(),
  prijs: z.array(z.string()).describe('Prijsregels zoals op de pagina, bijv. "Motorrijder: € 1.290 p.p."'),
  inbegrepen: z.array(z.string()),
  hotels: z.array(z.object({ plaats: z.string(), naam: z.string().nullable(), nachten: z.string().describe('bijv. "nacht 2-5"'), lat: z.number(), lon: z.number() })),
  let_op: z.array(z.string()).describe('Praktische aandachtspunten die op de pagina staan'),
  dagen: z.array(Dag),
});

// ---------- hulpfuncties ----------
function isPrivate(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const l = ip.toLowerCase();
  return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l.startsWith('::ffff:');
}
async function veiligeUrl(raw) {
  let u; try { u = new URL(String(raw).trim()); } catch { throw new Fout('Dat is geen geldige link.'); }
  if (!/^https?:$/.test(u.protocol)) throw new Fout('Alleen http- en https-links werken.');
  if (u.username || u.password) throw new Fout('Links met inloggegevens worden niet geaccepteerd.');
  const host = u.hostname;
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) throw new Fout('Deze link is niet toegestaan.');
  const ips = await dns.lookup(host, { all: true }).catch(() => { throw new Fout('Deze website is niet te vinden.'); });
  if (ips.some(i => isPrivate(i.address))) throw new Fout('Deze link is niet toegestaan.');
  return u;
}
async function haalPagina(u) {
  let url = u, res;
  for (let i = 0; i < 4; i++) { // redirects handmatig, zodat elke stap gecontroleerd wordt
    res = await fetch(url, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0 (compatible; Motorreizen-reisgids/1.0)', accept: 'text/html' }, signal: AbortSignal.timeout(20000) });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { url = await veiligeUrl(new URL(res.headers.get('location'), url)); continue; }
    break;
  }
  if (!res.ok) throw new Fout(`De pagina gaf een foutcode (${res.status}).`);
  const html = (await res.text()).slice(0, 2_000_000);
  const titel = (html.match(/<title[^>]*>([^<]*)/i) || [])[1] || '';
  const tekst = html
    .replace(/<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&euro;/g, '€').replace(/&#(\d+);/g, (_, d) => String.fromCharCode(d))
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
  return { titel: titel.trim(), tekst: tekst.slice(0, 120000), url: String(url) };
}
const afstand = (a, b) => { const R = 6371, r = x => x * Math.PI / 180; const dLa = r(b[0] - a[0]), dLo = r(b[1] - a[1]); const h = Math.sin(dLa / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };

async function nominatim(q, near) {
  const p = new URLSearchParams({ q, format: 'jsonv2', limit: '3', 'accept-language': 'nl' });
  if (near) { const d = 0.6; p.set('viewbox', `${near[1] - d},${near[0] + d},${near[1] + d},${near[0] - d}`); }
  const r = await fetch('https://nominatim.openstreetmap.org/search?' + p, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) return null;
  const j = await r.json();
  return j.map(x => [+x.lat, +x.lon]);
}

function vereenvoudig(pts, eps) { // Douglas-Peucker
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1; const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); const [ay, ax] = pts[a], [by, bx] = pts[b]; const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1e-12;
    let mi = -1, md = 0;
    for (let i = a + 1; i < b; i++) { const [py, px] = pts[i]; const d = Math.abs(dy * px - dx * py + bx * ay - by * ax) / L; if (d > md) { md = d; mi = i; } }
    if (md > eps) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
async function osrm(coords) {
  if (coords.length < 2) return null;
  const c = coords.map(([la, lo]) => `${lo.toFixed(5)},${la.toFixed(5)}`).join(';');
  for (let t = 0; t < 3; t++) {
    try {
      const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${c}?overview=full&geometries=geojson&continue_straight=false`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(25000) });
      if (r.status === 429) { await sleep(1500); continue; }
      const j = await r.json(); if (j.code !== 'Ok') return null;
      const rt = j.routes[0];
      const geo = vereenvoudig(rt.geometry.coordinates.map(([lo, la]) => [la, lo]), 0.00015).map(([a, b]) => [+a.toFixed(5), +b.toFixed(5)]);
      return { km: Math.round(rt.distance / 1000), uur: +(rt.duration / 3600).toFixed(2), geo };
    } catch { await sleep(800); }
  }
  return null;
}
async function commonsFoto(term) {
  const p = new URLSearchParams({ action: 'query', format: 'json', generator: 'search', gsrnamespace: '6', gsrlimit: '8', gsrsearch: term + ' filetype:bitmap', prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiurlwidth: '1000', origin: '*' });
  try {
    const r = await fetch('https://commons.wikimedia.org/w/api.php?' + p, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(12000) });
    const j = await r.json();
    const pages = Object.values(j.query?.pages || {}).sort((a, b) => a.index - b.index);
    for (const pg of pages) {
      const i = pg.imageinfo?.[0]; if (!i || i.width < i.height * 1.15 || i.width < 900 || !/^https:\/\/upload\.wikimedia\.org\//.test(i.thumburl || '')) continue;
      const m = i.extmetadata || {}; const lic = m.LicenseShortName?.value || '';
      if (!/cc|public domain|pd/i.test(lic)) continue;
      const strip = s => (s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      return { src: i.thumburl, bijschrift: strip(m.ImageDescription?.value).slice(0, 110) || pg.title.replace(/^File:|\.\w+$/g, ''), maker: strip(m.Artist?.value).slice(0, 60) || 'onbekend', licentie: lic, bron: i.descriptionshorturl || i.descriptionurl };
    }
  } catch { }
  return null;
}
const slugify = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'reis';

// ---------- handler ----------
export async function POST(request) {
  if (!sameOrigin(request)) return json({ fout: 'Niet toegestaan' }, 403);
  if (!(await currentAdmin(request))) return json({ fout: 'Alleen de beheerder kan reisgidsen maken. Log eerst in.' }, 401);
  const enc = new TextEncoder();
  let body; try { body = await request.json(); } catch { body = {}; }
  const stream = new ReadableStream({
    async start(ctrl) {
      const send = o => ctrl.enqueue(enc.encode(JSON.stringify(o) + '\n'));
      const stap = (n, tekst) => send({ stap: n, tekst });
      try {
        stap(1, 'Reispagina ophalen…');
        const u = await veiligeUrl(body.url);
        const pagina = await haalPagina(u);
        if (pagina.tekst.length < 400) throw new Fout('Op deze pagina staat te weinig tekst om een reis uit te halen.');

        stap(2, 'AI leest het reisprogramma uit (±30–60 s)…');
        const { output: reis } = await generateText({
          model: MODEL,
          output: Output.object({ schema: Reis }),
          maxOutputTokens: 30000,
          system: 'Je zet reispagina\'s van (motor)reizen om in gestructureerde data voor een Nederlandstalige reisgids. Neem feiten (dagen, kilometers, prijzen, hotels, passen) alleen over van de pagina; verzin niets. Coördinaten en pashoogtes mag je aanvullen uit algemene kennis, zo nauwkeurig mogelijk. Schrijf alle teksten in het Nederlands.',
          prompt: `Pagina: ${pagina.url}\nTitel: ${pagina.titel}\n\n---\n${pagina.tekst}\n---\n\nHaal de reis met het volledige dagprogramma uit deze pagina.`,
        });
        if (!reis?.is_reis || !reis.dagen?.length) throw new Fout('Op deze pagina kon geen reis met dagprogramma gevonden worden.');

        stap(3, 'Plaatsen en passen op de kaart zetten…');
        const cache = new Map(); let nCalls = 0;
        for (const d of reis.dagen) for (const w of d.waypoints) {
          const key = w.naam + '|' + w.land;
          if (!cache.has(key) && nCalls < 45) {
            nCalls++;
            const hits = await nominatim(`${w.naam}, ${w.land}`, [w.lat, w.lon]).catch(() => null);
            const best = (hits || []).find(h => afstand(h, [w.lat, w.lon]) < 25);
            cache.set(key, best || null);
            await sleep(1050); // Nominatim: max 1 verzoek per seconde
          }
          const g = cache.get(key); if (g) { w.lat = g[0]; w.lon = g[1]; }
        }

        stap(4, 'Routes per dag berekenen…');
        for (const d of reis.dagen) {
          d.route = await osrm(d.waypoints.map(w => [w.lat, w.lon]));
          await sleep(250);
        }
        let aanrijden = null;
        const start = String(body.start || '').trim().slice(0, 80);
        if (start) {
          const s = (await nominatim(start).catch(() => null))?.[0];
          await sleep(1050);
          const eerste = reis.dagen[0].waypoints[0], laatste = reis.dagen.at(-1).waypoints.at(-1);
          if (s && eerste && laatste) {
            const heen = await osrm([s, [eerste.lat, eerste.lon]]), terug = await osrm([[laatste.lat, laatste.lon], s]);
            aanrijden = { start, lat: s[0], lon: s[1], naar: eerste.naam, van: laatste.naam, heen, terug };
          }
        }

        stap(5, 'Foto\'s van de omgeving zoeken…');
        const gezien = new Set();
        await Promise.all(reis.dagen.map(async d => {
          d.fotos = [];
          for (const t of (d.foto_zoektermen || []).slice(0, 2)) {
            const f = await commonsFoto(t);
            if (f && !gezien.has(f.src)) { gezien.add(f.src); d.fotos.push(f); }
          }
        }));

        stap(6, 'Reisgids opslaan…');
        const id = slugify(reis.titel) + '-' + Math.random().toString(36).slice(2, 7);
        const data = { id, bron: pagina.url, gemaakt: new Date().toISOString(), aanrijden, ...reis };
        await put(`reizen/${id}.json`, JSON.stringify(data), { access: 'public', contentType: 'application/json', addRandomSuffix: false, cacheControlMaxAge: 60 });
        send({ klaar: true, id });
      } catch (e) {
        console.error('maak-fout', e);
        const m = String(e?.message || '') + ' ' + String(e?.cause?.responseBody || '');
        let fout = e instanceof Fout ? e.message : 'Er ging iets mis bij het maken van de reisgids. Probeer het later opnieuw.';
        if (/customer_verification_required|add a credit card/i.test(m)) fout = 'De AI kon niet gestart worden: het AI-tegoed van Vercel is nog niet geactiveerd. Voeg in het Vercel-dashboard (AI Gateway) een betaalkaart toe om het gratis tegoed te gebruiken.';
        else if (/free tier users do not have access/i.test(m)) fout = 'Dit AI-model zit niet in het gratis tegoed van Vercel. Koop AI Gateway-tegoed of kies een gratis model (instelling REIS_MODEL).';
        else if (/insufficient|quota|credit|balance|402/i.test(m)) fout = 'Het AI-tegoed van Vercel is op. Vul het aan in het Vercel-dashboard (AI Gateway).';
        else if (/rate.?limit|429/i.test(m)) fout = 'De AI is even te druk. Probeer het over een minuut opnieuw.';
        send({ fout });
      }
      ctrl.close();
    },
  });
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' } });
}
