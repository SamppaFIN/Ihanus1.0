// Ottelukohtaiset taustatiedot kuponin kaikille kohteille → data/insights/<kuponki>.json
//   - sarjataulukot (kokonais/koti/vieras) ja kauden tulokset: BetExplorer (staattinen HTML)
//   - poissaolot: Valioliiga Fantasy Premier Leaguen JSON, muut sarjat FotMobin joukkuesivut
// Ei API-avaimia. Kaikki lähteet ovat "paras yritys": puuttuva osa jätetään pois ja merkitään huomautuksiin.
//
// Käyttö: npm run scrape:insights [-- --id <kuponki>]   (ilman --id: tämän päivän ja tulevat kupongit joille sarja tiedetään)

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Coupon } from '../engine/types.js';
import { bestMatch } from '../scrape/names.js';
import { getText } from '../scrape/http.js';
import { leagueUrl, parseResults, parseStandings, resultsUrl, seasonStartYear, standingsAjaxUrl, standingsTs, type ResultRow, type TableKind } from '../scrape/be-standings.js';
import { FOTMOB, FOTMOB_LEAGUES, FPL_BOOTSTRAP, FPL_FIXTURES, parseFotmobLeague, parseFotmobTeam, parseFplAbsences, type Absence, type FplAbsences } from '../scrape/absences.js';
import { buildTeamInsight, rankTeams, type LeagueRanking, type LeagueTables, type TeamInsight } from '../pipeline/insights.js';

const root = new URL('../../', import.meta.url).pathname;
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

const LEAGUE_LABEL: Record<string, string> = {
  'hockey/finland/liiga': 'Liiga',
  'england/premier-league': 'Valioliiga',
  'england/championship': 'Championship',
  'england/league-one': 'League One',
  'england/league-two': 'League Two',
};
const labelOf = (league: string) => LEAGUE_LABEL[league] ?? league;

/** Kupongit joilla ei ole kerroinaineistoa: sarja päätellään kupongin nimestä, joukkueet otetaan kupongilta. */
const COUPON_LEAGUES: Array<{ re: RegExp; league: string }> = [{ re: /(?<!\p{L})liiga-vakio/iu, league: 'hockey/finland/liiga' }];

interface OddsMatch {
  n: number;
  event?: string;
  league?: string;
}

export interface MatchInsight {
  n: number;
  league: string;
  leagueLabel: string;
  home: TeamInsight | null;
  away: TeamInsight | null;
  homeAbsences: Absence[] | null;
  awayAbsences: Absence[] | null;
}

export interface InsightsFile {
  couponId: string;
  fetchedAt: string;
  sources: Array<{ label: string; url: string }>;
  notes: string[];
  matches: MatchInsight[];
  rankings: LeagueRanking[];
}

const splitEvent = (e: string): [string, string] | null => {
  const i = e.indexOf(' - ');
  return i > 0 ? [e.slice(0, i).trim(), e.slice(i + 3).trim()] : null;
};

async function loadLeague(league: string, notes: string[]): Promise<{ tables: LeagueTables; results: ResultRow[] } | null> {
  try {
    const page = await getText(leagueUrl(league));
    const ts = standingsTs(page);
    if (!ts) throw new Error('ts-tunniste puuttuu');
    const tables: Partial<Record<TableKind, ReturnType<typeof parseStandings>>> = {};
    for (const kind of ['overall', 'home', 'away'] as const) {
      const html = await getText(standingsAjaxUrl(league, kind, ts), { headers: { 'x-requested-with': 'XMLHttpRequest', referer: `${leagueUrl(league)}standings/` } });
      tables[kind] = parseStandings(html);
    }
    const results = parseResults(await getText(resultsUrl(league)), seasonStartYear(new Date()));
    if (!tables.overall?.length || !results.length) throw new Error('tyhjä taulukko tai tulosluettelo');
    return { tables: { overall: tables.overall!, home: tables.home ?? [], away: tables.away ?? [] }, results };
  } catch (e) {
    notes.push(`${labelOf(league)}: sarjataulukko/tulokset puuttuvat (${(e as Error).message})`);
    return null;
  }
}

/** Etsi nimi taulukosta: tarkka osuus ensin, sitten sumea. */
function resolveName(name: string, rows: ReadonlyArray<{ name: string }>): string | null {
  const exact = rows.find((r) => r.name === name);
  if (exact) return exact.name;
  return bestMatch(name, rows.map((r) => r.name))?.candidate ?? null;
}

async function main() {
  const dir = join(root, 'data/coupons');
  const ids = arg('id')
    ? [arg('id')!]
    : readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.replace(/\.json$/, ''))
        .filter((id) => {
          const c = JSON.parse(readFileSync(join(dir, `${id}.json`), 'utf8')) as Coupon;
          if (!existsSync(join(root, 'data/odds', `${id}.json`)) && !COUPON_LEAGUES.some((l) => l.re.test(c.label))) return false;
          // vain tulevat/tämän päivän kierrokset: vanhoille ei haeta taustatietoja uudelleen
          return c.date >= new Date().toISOString().slice(0, 10) && c.matches.some((m) => !m.result);
        });
  if (!ids.length) {
    console.log('Ei kuponkeja joille taustatiedot haetaan.');
    return;
  }
  mkdirSync(join(root, 'data/insights'), { recursive: true });

  const leagueCache = new Map<string, Awaited<ReturnType<typeof loadLeague>>>();
  let fpl: FplAbsences | null | undefined;
  const fotmobTeams = new Map<string, Array<{ id: number; name: string; pageUrl: string }> | null>();
  const fotmobAbs = new Map<number, Absence[] | null>();

  for (const id of ids) {
    const oddsPath = join(root, 'data/odds', `${id}.json`);
    const coupon = JSON.parse(readFileSync(join(dir, `${id}.json`), 'utf8')) as Coupon;
    const rule = COUPON_LEAGUES.find((l) => l.re.test(coupon.label));
    let odds: OddsMatch[];
    if (existsSync(oddsPath)) {
      odds = (JSON.parse(readFileSync(oddsPath, 'utf8')) as { matches: OddsMatch[] }).matches;
    } else if (rule) {
      odds = coupon.matches.map((m) => ({ n: m.n, event: `${m.home} - ${m.away}`, league: rule.league }));
    } else {
      console.log(`${id}: ei kerroinaineistoa eikä sarjasääntöä (sarja ja joukkueet tulevat siitä) — ohitetaan`);
      continue;
    }
    const notes: string[] = [];
    const sources: InsightsFile['sources'] = [];
    const matches: MatchInsight[] = [];
    const byLeague = new Map<string, TeamInsight[]>();

    for (const om of odds) {
      const teams = om.event ? splitEvent(om.event) : null;
      if (!teams || !om.league) {
        notes.push(`Ottelu ${om.n}: sarjaa tai joukkueita ei tunnistettu kerroinaineistosta`);
        continue;
      }
      if (!leagueCache.has(om.league)) {
        console.log(`  ${om.league}: haetaan taulukot ja tulokset…`);
        leagueCache.set(om.league, await loadLeague(om.league, notes));
        if (leagueCache.get(om.league)) sources.push({ label: `BetExplorer — ${labelOf(om.league)} (taulukot, tulokset)`, url: resultsUrl(om.league) });
      }
      const lg = leagueCache.get(om.league);
      const [hName, aName] = teams;
      let home: TeamInsight | null = null;
      let away: TeamInsight | null = null;
      if (lg) {
        const h = resolveName(hName, lg.tables.overall);
        const a = resolveName(aName, lg.tables.overall);
        if (h) home = buildTeamInsight(h, 'home', lg.results, lg.tables);
        if (a) away = buildTeamInsight(a, 'away', lg.results, lg.tables);
        if (!h || !a) notes.push(`Ottelu ${om.n}: joukkuetta ei löytynyt taulukosta (${!h ? hName : ''}${!h && !a ? ', ' : ''}${!a ? aName : ''})`);
        for (const t of [home, away]) if (t) byLeague.set(om.league, [...(byLeague.get(om.league) ?? []), t]);
      }

      // Poissaolot
      let homeAbs: Absence[] | null = null;
      let awayAbs: Absence[] | null = null;
      if (om.league === 'england/premier-league') {
        if (fpl === undefined) {
          try {
            const boot = JSON.parse(await getText(FPL_BOOTSTRAP));
            const fx = JSON.parse(await getText(FPL_FIXTURES));
            fpl = parseFplAbsences(boot, fx);
            sources.push({ label: 'Fantasy Premier League (poissaolot, pelatut minuutit)', url: 'https://fantasy.premierleague.com/' });
          } catch (e) {
            fpl = null;
            notes.push(`Valioliigan poissaolot puuttuvat (${(e as Error).message})`);
          }
        }
        if (fpl) {
          const pick = (n: string) => {
            const k = bestMatch(n, fpl!.teamNames, 0.7)?.candidate;
            return k ? (fpl!.byTeam.get(k) ?? []) : null;
          };
          homeAbs = pick(home?.name ?? hName);
          awayAbs = pick(away?.name ?? aName);
        }
      } else if (FOTMOB_LEAGUES[om.league]) {
        const fm = FOTMOB_LEAGUES[om.league]!;
        if (!fotmobTeams.has(om.league)) {
          try {
            fotmobTeams.set(om.league, parseFotmobLeague(await getText(`${FOTMOB}/leagues/${fm.id}/table/${fm.slug}`, { desktop: true })));
            sources.push({ label: `FotMob — ${labelOf(om.league)} (poissaolot)`, url: `${FOTMOB}/leagues/${fm.id}/overview/${fm.slug}` });
          } catch (e) {
            fotmobTeams.set(om.league, null);
            notes.push(`${labelOf(om.league)}: poissaolot puuttuvat (${(e as Error).message})`);
          }
        }
        const refs = fotmobTeams.get(om.league);
        const abs = async (n: string): Promise<Absence[] | null> => {
          if (!refs) return null;
          const ref = refs.find((r) => r.name === n) ?? refs.find((r) => r.name === bestMatch(n, refs.map((x) => x.name), 0.7)?.candidate);
          if (!ref) return null;
          if (!fotmobAbs.has(ref.id)) {
            try {
              fotmobAbs.set(ref.id, parseFotmobTeam(await getText(`${FOTMOB}${ref.pageUrl}`, { desktop: true }), ref.id));
            } catch (e) {
              fotmobAbs.set(ref.id, null);
              notes.push(`${n}: poissaolot puuttuvat (${(e as Error).message})`);
            }
          }
          return fotmobAbs.get(ref.id) ?? null;
        };
        homeAbs = await abs(home?.name ?? hName);
        awayAbs = await abs(away?.name ?? aName);
      } else {
        notes.push(`${labelOf(om.league)}: poissaolojen lähdettä ei ole (vammat ja pelikiellot eivät ole saatavilla ilman maksullista rajapintaa tai selainta)`);
      }
      matches.push({ n: om.n, league: om.league, leagueLabel: labelOf(om.league), home, away, homeAbsences: homeAbs, awayAbsences: awayAbs });
    }

    const rankings = [...byLeague.entries()].map(([lg, ts]) => rankTeams(lg, labelOf(lg), ts));
    if (matches.some((m) => m.homeAbsences || m.awayAbsences)) {
      notes.push('Poissaolojen "tiedon lisäyspäivä" on lähteen ilmoittama päivä, ei välttämättä vamman todellinen alkupäivä. Tärkeys 1–10 on laskettu pelatuista minuuteista vain Valioliigalle; muille sarjoille lähde ei anna peliaikaa.');
    }
    const out: InsightsFile = { couponId: id, fetchedAt: new Date().toISOString(), sources: [...new Map(sources.map((s) => [s.url, s])).values()], notes: [...new Set(notes)], matches, rankings };
    writeFileSync(join(root, 'data/insights', `${id}.json`), JSON.stringify(out, null, 2) + '\n');
    console.log(`${id}: ${matches.length} ottelua, ${rankings.length} sarjaa${out.notes.length ? `, ${out.notes.length} huomautusta` : ''}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
