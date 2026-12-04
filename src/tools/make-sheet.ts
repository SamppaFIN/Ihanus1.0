// Rakentaa kierroksen tilastomallin taulukon (data/sheets/<id>.json) kokonaan haetuista lähteistä, "paperimallin" tapaan:
//   thisSeason / info / recentPts / tier  ← data/insights/<id>.json (BetExplorerin sarjataulukot ja tulokset)
//   lastSeasonVenue + leagueChange        ← BetExplorerin viime kauden arkisto (kotijoukkueen KOTItilasto, vierasjoukkueen VIERAStilasto
//                                            siinä sarjassa, jossa joukkue pelasi viime kaudella; nousijat/putoajat tunnistetaan sarjatasosta)
// Tuettu: Englannin neljä ylintä sarjaa (tier 1–4). Muille sarjoille taulukkoa ei tehdä.
//
// Käyttö: npm run make:sheet -- --id <kuponki> [--force]
//         npm run make:sheet -- --auto     (kaikki tämän päivän ja tulevat kierrokset joille on taustatiedot; ei koske käsin tehtyihin taulukoihin)

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Coupon } from '../engine/types.js';
import type { TeamSheet, Record5 } from '../engine/sheet.js';
import type { InsightsFile } from './scrape-insights.js';
import type { TeamInsight } from '../pipeline/insights.js';
import { bestMatch } from '../scrape/names.js';
import { getText } from '../scrape/http.js';
import { leagueUrl, parseStandings, seasonStartYear, standingsAjaxUrl, standingsTs, type StandingRow } from '../scrape/be-standings.js';

const root = new URL('../../', import.meta.url).pathname;
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

const TIER: Record<string, number> = { 'england/premier-league': 1, 'england/championship': 2, 'england/league-one': 3, 'england/league-two': 4 };
const LABEL: Record<string, string> = { 'england/premier-league': 'Valioliiga', 'england/championship': 'Championship', 'england/league-one': 'League One', 'england/league-two': 'League Two' };

const rec5 = (r: { w: number; d: number; l: number; gf: number; ga: number }): Record5 => ({ w: r.w, d: r.d, l: r.l, gf: r.gf, ga: r.ga });
const row5 = (r: StandingRow): Record5 => rec5(r);

interface PrevLeague {
  league: string;
  tier: number;
  home: StandingRow[];
  away: StandingRow[];
}

async function loadPrev(league: string, prevSlug: string): Promise<PrevLeague> {
  const archive = `${league}-${prevSlug}`;
  const page = await getText(leagueUrl(archive));
  const ts = standingsTs(page);
  if (!ts) throw new Error(`ts puuttuu: ${archive}`);
  const get = async (kind: 'home' | 'away') =>
    parseStandings(await getText(standingsAjaxUrl(archive, kind, ts), { headers: { 'x-requested-with': 'XMLHttpRequest', referer: `${leagueUrl(archive)}standings/` } }));
  return { league, tier: TIER[league]!, home: await get('home'), away: await get('away') };
}

function findPrev(name: string, prev: PrevLeague[], side: 'home' | 'away'): { rec: Record5; tier: number; league: string } | null {
  for (const p of prev) {
    const rows = p[side];
    const hit = rows.find((r) => r.name === name) ?? rows.find((r) => r.name === bestMatch(name, rows.map((x) => x.name), 0.9)?.candidate);
    if (hit) return { rec: row5(hit), tier: p.tier, league: p.league };
  }
  return null;
}

function teamSheet(couponName: string, t: TeamInsight, league: string, side: 'home' | 'away', prev: PrevLeague[]): { sheet: TeamSheet; line: string } {
  const tier = TIER[league]!;
  const venueRec = side === 'home' ? t.season.home : t.season.away;
  const last3 = t.last10.slice(0, 3).map((l) => (l.res === 'V' ? 3 : l.res === 'T' ? 1 : 0)).reverse();
  const p = findPrev(t.name, prev, side);
  const change = p ? (p.tier > tier ? 'promoted' : p.tier < tier ? 'relegated' : null) : null;
  const sheet: TeamSheet = {
    name: couponName,
    lastSeasonVenue: p ? p.rec : null,
    thisSeason: rec5(t.season.all),
    recentPts: last3,
    ...(change ? { leagueChange: change } : {}),
    tier,
    info: venueRec ? { league: LABEL[league] ?? league, pos: t.pos, venue: rec5(venueRec) } : null,
  };
  const line = p ? `${t.name}: viime kausi ${LABEL[p.league]}${change ? ` (${change === 'promoted' ? 'nousija' : 'putoaja'})` : ''}` : `${t.name}: viime kauden tilastoa ei löytynyt (ei Englannin neljän ylimmän sarjan joukkue)`;
  return { sheet, line };
}

/** Hae viime kauden taulukot kerran per ajo */
let prevCache: PrevLeague[] | null = null;
async function prevLeagues(): Promise<{ prev: PrevLeague[]; prevSlug: string; start: number }> {
  const start = seasonStartYear(new Date());
  const prevSlug = `${start - 1}-${start}`;
  if (!prevCache) {
    console.log(`Haetaan viime kauden (${prevSlug}) kotitaulukot ja vierastaulukot…`);
    prevCache = [];
    for (const lg of Object.keys(TIER)) prevCache.push(await loadPrev(lg, prevSlug));
  }
  return { prev: prevCache, prevSlug, start };
}

async function makeSheet(id: string, force: boolean): Promise<boolean> {
  const insPath = join(root, 'data/insights', `${id}.json`);
  if (!existsSync(insPath)) throw new Error(`Ei taustatietoja: aja ensin npm run scrape:insights -- --id ${id}`);
  const outPath = join(root, 'data/sheets', `${id}.json`);
  if (existsSync(outPath) && !force && !(JSON.parse(readFileSync(outPath, 'utf8')) as { generated?: boolean }).generated) {
    console.log(`${id}: käsin tehty taulukko on jo olemassa — ei ylikirjoiteta (--force ohittaa)`);
    return false;
  }
  const ins = JSON.parse(readFileSync(insPath, 'utf8')) as InsightsFile;
  const coupon = JSON.parse(readFileSync(join(root, 'data/coupons', `${id}.json`), 'utf8')) as Coupon;
  if (ins.matches.length !== coupon.matches.length || ins.matches.some((m) => !TIER[m.league] || !m.home || !m.away)) {
    console.log(`${id}: taulukkoa ei tehdä (sarja ei ole Englannin neljän ylimmän joukossa tai joukkue puuttuu taulukosta)`);
    return false;
  }
  const { prev, start } = await prevLeagues();
  const lines: string[] = [];
  const matches = coupon.matches.map((cm) => {
    const x = ins.matches.find((m) => m.n === cm.n)!;
    const h = teamSheet(cm.home, x.home!, x.league, 'home', prev);
    const a = teamSheet(cm.away, x.away!, x.league, 'away', prev);
    lines.push(h.line, a.line);
    return { n: cm.n, home: h.sheet, away: a.sheet };
  });
  const missing = lines.filter((l) => l.includes('ei löytynyt'));
  const note = [
    `Täytetty paperitaulukon tapaan kokonaan haetuista lähteistä ${new Date().toLocaleDateString('fi-FI')}.`,
    `thisSeason, sijoitus (info), recentPts (kolme viimeisintä sarjaottelua) ja tier: BetExplorerin sarjataulukko ja tulokset ${ins.fetchedAt.slice(0, 10)}.`,
    `lastSeasonVenue = viime kauden (${start - 1}–${String(start).slice(2)}) kotijoukkueen KOTItilasto ja vierasjoukkueen VIERAStilasto siinä sarjassa, jossa joukkue silloin pelasi (BetExplorerin arkistosivut: ${prev.map((p) => LABEL[p.league]).join(', ')}).`,
    'leagueChange: nousija tai putoaja, kun viime kauden sarjataso poikkeaa nykyisestä (tier 1 = Valioliiga … 4 = League Two).',
    missing.length ? `Viime kauden tilastoa ei löytynyt: ${missing.map((l) => l.split(':')[0]).join(', ')} (laskenta nojaa vain tämän kauden lukuihin).` : '',
    'Ei saatavilla: pelaajien kokoonpanot (poissaolot näytetään erikseen, mutta ne eivät vaikuta malliin).',
  ].filter(Boolean).join(' ');
  writeFileSync(outPath, JSON.stringify({ couponId: id, generated: true, generatedAt: new Date().toISOString(), note, matches }, null, 2) + '\n');
  console.log(lines.join('\n'));
  console.log(`→ data/sheets/${id}.json`);
  return true;
}

async function main() {
  const force = process.argv.includes('--force');
  if (process.argv.includes('--auto')) {
    const today = new Date().toISOString().slice(0, 10);
    const ids = readdirSync(join(root, 'data/insights')).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).filter((id) => id.slice(0, 10) >= today).sort();
    for (const id of ids) await makeSheet(id, false);
    return;
  }
  const id = arg('id');
  if (!id) throw new Error('Käyttö: npm run make:sheet -- --id <kuponki> | --auto');
  await makeSheet(id, force);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
