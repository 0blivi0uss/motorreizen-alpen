# Motorreizen (Vercel)

Website met reisgidsen voor motorreizen, gepubliceerd via Vercel (Root Directory: `Motorreizen`).

- `/` – homepagina; het vak om een reislink te plakken is alleen zichtbaar voor de ingelogde beheerder
- `/reizen` – openbaar reisoverzicht (geen inlog nodig), om te delen met reisgenoten
- `/beheer` – inloggen / beheerder instellen / wachtwoord wijzigen
- `/alpen-passenparade/` – de Alpen Passenparade-reisgids (met 3D-weergave)
- `/reis?id=…` – reisgidsen die via de homepagina zijn gemaakt
- `api/maak.js` – leest een reispagina, laat AI (Vercel AI Gateway, model `google/gemini-2.5-flash`, valt onder het gratis tegoed) het dagprogramma uitlezen, zoekt coördinaten (Nominatim), routes (OSRM) en foto's (Wikimedia Commons) en bewaart het resultaat in Vercel Blob
- `api/reizen.js`, `api/reis.js` – lijst, ophalen en (beheerder) verwijderen van reisgidsen
- `api/auth.js`, `api/_auth.js` – beheerdersaccount: scrypt-wachtwoord, ondertekende sessiecookie (12 uur), blokkade na 5 foute pogingen

## Instellingen (Vercel → Settings → Environment Variables)
- `BLOB_READ_WRITE_TOKEN` – wordt automatisch gezet als de Blob-opslag aan het project gekoppeld is
- `SESSION_SECRET` – geheime sleutel voor de beheerderssessie (verplicht)
- `SETUP_CODE` – eenmalige code om het eerste beheerdersaccount aan te maken
- `REIS_MODEL` (optioneel) – ander AI-model via de AI Gateway

AI-kosten: een fractie van een cent per reisgids met Gemini 2.5 Flash (gratis tegoed). Met betaald tegoed kun je `REIS_MODEL=anthropic/claude-sonnet-5.5` zetten (±€0,05–0,15 per reisgids).
