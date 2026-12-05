# Motorreizen (Vercel)

Website met reisgidsen voor motorreizen, gepubliceerd via Vercel (Root Directory: `Motorreizen`).

- `/` – homepagina: lijst met reizen + vak om een link van een reispagina te plakken
- `/alpen-passenparade/` – de Alpen Passenparade-reisgids (met 3D-weergave)
- `/reis?id=…` – reisgidsen die via de homepagina zijn gemaakt
- `api/maak.js` – leest een reispagina, laat AI (Vercel AI Gateway, model `anthropic/claude-sonnet-5.5`) het dagprogramma uitlezen, zoekt coördinaten (Nominatim), routes (OSRM) en foto's (Wikimedia Commons) en bewaart het resultaat in Vercel Blob
- `api/reizen.js`, `api/reis.js` – lijst en ophalen van bewaarde reisgidsen

## Instellingen (Vercel → Settings → Environment Variables)
- `BLOB_READ_WRITE_TOKEN` – wordt automatisch gezet als de Blob-opslag aan het project gekoppeld is
- `MAAK_CODE` (optioneel) – zet je dit, dan werkt "Maak reisgids" alleen met deze code
- `REIS_MODEL` (optioneel) – ander AI-model via de AI Gateway

AI-kosten: ±€0,05–0,15 per gemaakte reisgids, via het AI Gateway-tegoed van je Vercel-account.
