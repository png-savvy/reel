// Country of origin for every title, from Wikidata (property P495 "country of origin", matched by IMDb id).
// IMDb's open datasets don't include it. One download covers about 90% of the catalog and 99% of well-known titles.
const UA = 'Reel/0.1 (personal movie-finder app)';
const ENDPOINT = 'https://query.wikidata.org/sparql';
export const COUNTRY_TTL = 30 * 86400e3;
// Used one at a time only if the single big query times out.
const FALLBACK = ['US', 'GB', 'IN', 'FR', 'JP', 'DE', 'IT', 'CA', 'ES', 'KR', 'AU', 'TR', 'SE', 'CN', 'BE', 'RU', 'HK', 'MX', 'DK', 'BR', 'PL', 'NO', 'AR', 'IR', 'FI', 'IE', 'NL', 'TW', 'TH', 'NZ', 'AT', 'CH', 'ID', 'PH', 'IL', 'GR', 'CZ', 'HU', 'PT', 'EG', 'NG', 'ZA', 'CL', 'CO'];

async function sparql(query, ms) {
  const res = await fetch(`${ENDPOINT}?query=${encodeURIComponent(query)}`, { headers: { 'User-Agent': UA, Accept: 'text/tab-separated-values' }, signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`${res.status} wikidata`);
  return res.text();
}
function add(map, tsv, fixed) {
  for (const line of tsv.split('\n').slice(1)) {
    const [id, iso = fixed] = line.replace(/"/g, '').trim().split('\t');
    if (/^tt\d+$/.test(id) && /^[A-Z]{2}$/.test(iso || '')) (map.get(id) || map.set(id, new Set()).get(id)).add(iso);
  }
}
/** Downloads the IMDb id → country codes map. */
export async function fetchCountries(log = () => {}) {
  const map = new Map();
  try {
    add(map, await sparql('SELECT ?imdb ?iso WHERE { ?f wdt:P345 ?imdb; wdt:P495 ?c. ?c wdt:P297 ?iso. FILTER(STRSTARTS(?imdb,"tt")) }', 150000));
    if (map.size > 100000) return map;
  } catch (e) { log('[countries] full download failed, fetching country by country:', e.message); }
  for (const iso of FALLBACK) {
    try { add(map, await sparql(`SELECT ?imdb WHERE { ?c wdt:P297 "${iso}". ?f wdt:P495 ?c; wdt:P345 ?imdb. }`, 90000), iso); } catch (e) { log('[countries]', iso, e.message); }
    await new Promise((r) => setTimeout(r, 500));
  }
  if (map.size < 20000) throw new Error('country data could not be downloaded');
  return map;
}
export function ensureCountryTable(db, schema = '') {
  const p = schema ? `${schema}.` : '';
  db.exec(`CREATE TABLE IF NOT EXISTS ${p}title_country (title_id TEXT NOT NULL, country TEXT NOT NULL, PRIMARY KEY (country, title_id)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS ${p}idx_tc_title ON title_country(title_id);`);
}
/** Writes the map into the catalog database (`schema` is 'cat' when the catalog is attached to the user database). */
export function storeCountries(db, map, schema = '') {
  const p = schema ? `${schema}.` : '';
  ensureCountryTable(db, schema);
  const known = new Set(db.prepare(`SELECT id FROM ${p}titles`).pluck().all());
  const ins = db.prepare(`INSERT OR IGNORE INTO ${p}title_country (title_id, country) VALUES (?, ?)`);
  let n = 0;
  db.transaction(() => {
    db.exec(`DELETE FROM ${p}title_country`);
    for (const [id, set] of map) if (known.has(id)) for (const iso of set) { ins.run(id, iso); n++; }
    db.prepare(`INSERT OR REPLACE INTO ${p}meta (key, value) VALUES ('countries_at', ?)`).run(new Date().toISOString());
  })();
  return n;
}
