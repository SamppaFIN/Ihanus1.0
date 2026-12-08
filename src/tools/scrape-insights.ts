// Ottelukohtaiset taustatiedot kuponin kaikille kohteille → data/insights/<kuponki>.json
//   - sarjataulukot (kokonais/koti/vieras) ja kauden tulokset: BetExplorer (staattinen HTML)
//   - poissaolot: useasta lähteestä yhdistettynä (FPL, FotMobin joukkuesivut, Transfermarktin loukkaantuneet-taulukko)
// Ei API-avaimia. Kaikki lähteet ovat "paras yritys": puuttuva osa jätetään pois ja merkitään huomautuksiin.
//
// Käyttö: npm run scrape:insights [-- --id <kuponki>]   (ilman --id: tämän päivän ja tulevat kupongit joille sarja tiedetään)

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Coupon } from '../engine/types.js';
import { bestMatch } from '../scrape/names.js';
import { getText, getTextBrowser, getTextCurl } from '../scrape/http.js';
import { SPORT_PREFIXES, leagueUrl, parseResults, parseStandings, resultsUrl, seasonStartYear, standingsAjaxUrl, standingsTs, type ResultRow, type TableKind } from '../scrape/be-standings.js';
import { FOTMOB, FOTMOB_LEAGUES, FPL_BOOTSTRAP, FPL_FIXTURES, FPL_URL, TM_LEAGUES, fillFromFpl, mergeAbsenceLists, parseFotmobLeague, parseFotmobTeam, parseFplAbsences, parseTransfermarkt, sameAbsence, sortAbsences, tmAbsences, tmInjuryUrl, type Absence, type FplAbsences } from '../scrape/absences.js';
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

export type Part = 'tables' | 'absences';

export interface InsightsFile {
  couponId: string;
  /** viimeisin haku (mikä tahansa osa) */
  fetchedAt: string;
  /** milloin kukin osa on viimeksi haettu onnistuneesti; absences null = ei lähdettä */
  updated: { tables: string; absences: string | null };
  sources: Array<{ label: string; url: string; part: Part }>;
  notes: string[];
  /** huomautukset osittain (jotta toista osaa voi päivittää säilyttäen toisen) */
  notesBy: { tables: string[]; absences: string[] };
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

/** Välimuistit yhden ajon ajaksi (sama liiga/joukkue haetaan kerran, vaikka useampi kierros käyttäisi sitä) */
interface RunCtx {
  leagueCache: Map<string, Awaited<ReturnType<typeof loadLeague>>>;
  fpl: FplAbsences | null | undefined;
  fotmobTeams: Map<string, Array<{ id: number; name: string; pageUrl: string }> | null>;
  fotmobAbs: Map<number, Absence[] | null>;
  /** Transfermarkt: liiga → seura → poissaolot (null = haku epäonnistui) */
  tm: Map<string, Map<string, Absence[]> | null>;
}
const newCtx = (): RunCtx => ({ leagueCache: new Map(), fpl: undefined, fotmobTeams: new Map(), fotmobAbs: new Map(), tm: new Map() });

/** Yhdistä uusi poissaololista edelliseen: säilytä "ensimmäinen havainto" ja merkitse uudet. */
export function mergeFirstSeen(next: Absence[] | null, prev: Absence[] | null | undefined, now: string): Absence[] | null {
  if (!next) return null;
  return next.map((a) => {
    const old = prev?.find((p) => sameAbsence(p, a));
    // prev == null: ensimmäinen haku → tiedetään vain että tieto on olemassa, ei milloin se ilmestyi
    return { ...a, firstSeen: old ? (old.firstSeen ?? null) : prev ? now : null };
  });
}

export async function updateInsights(id: string, parts: ReadonlySet<Part>, ctx: RunCtx = newCtx()): Promise<InsightsFile | null> {
  const dir = join(root, 'data/coupons');
  const oddsPath = join(root, 'data/odds', `${id}.json`);
  const outPath = join(root, 'data/insights', `${id}.json`);
  const coupon = JSON.parse(readFileSync(join(dir, `${id}.json`), 'utf8')) as Coupon;
  const rule = COUPON_LEAGUES.find((l) => l.re.test(coupon.label));
  let odds: OddsMatch[];
  if (existsSync(oddsPath)) {
    odds = (JSON.parse(readFileSync(oddsPath, 'utf8')) as { matches: OddsMatch[] }).matches;
  } else if (rule) {
    odds = coupon.matches.map((m) => ({ n: m.n, event: `${m.home} - ${m.away}`, league: rule.league }));
  } else {
    console.log(`${id}: ei kerroinaineistoa eikä sarjasääntöä (sarja ja joukkueet tulevat siitä) — ohitetaan`);
    return null;
  }
  const prev: InsightsFile | null = existsSync(outPath) ? (JSON.parse(readFileSync(outPath, 'utf8')) as InsightsFile) : null;
  const doTables = parts.has('tables') || !prev; // ilman edellistä tiedostoa ei voi päivittää pelkkiä poissaoloja
  const doAbs = parts.has('absences') || doTables;
  const now = new Date().toISOString();

  const tNotes: string[] = [];
  const aNotes: string[] = [];
  const tSources: InsightsFile['sources'] = [];
  const aSources: InsightsFile['sources'] = [];
  const matches: MatchInsight[] = [];
  const byLeague = new Map<string, TeamInsight[]>();
  let absOk = false;
  let absAny = false; // onko poissaololähdettä lainkaan

  for (const om of odds) {
    const teams = om.event ? splitEvent(om.event) : null;
    if (!teams || !om.league) {
      tNotes.push(`Ottelu ${om.n}: sarjaa tai joukkueita ei tunnistettu kerroinaineistosta`);
      continue;
    }
    const prevM = prev?.matches.find((x) => x.n === om.n) ?? null;
    const [hName, aName] = teams;
    let home: TeamInsight | null = null;
    let away: TeamInsight | null = null;

    if (doTables) {
      if (!ctx.leagueCache.has(om.league)) {
        console.log(`  ${om.league}: haetaan taulukot ja tulokset…`);
        ctx.leagueCache.set(om.league, await loadLeague(om.league, tNotes));
      }
      const lg = ctx.leagueCache.get(om.league);
      if (lg) {
        tSources.push({ label: `BetExplorer — ${labelOf(om.league)} (taulukot, tulokset)`, url: resultsUrl(om.league), part: 'tables' });
        const h = resolveName(hName, lg.tables.overall);
        const a = resolveName(aName, lg.tables.overall);
        const opts = { history: true, hockey: SPORT_PREFIXES.some((p) => om.league!.startsWith(p)) };
        if (h) home = buildTeamInsight(h, 'home', lg.results, lg.tables, opts);
        if (a) away = buildTeamInsight(a, 'away', lg.results, lg.tables, opts);
        if (!h || !a) tNotes.push(`Ottelu ${om.n}: joukkuetta ei löytynyt taulukosta (${!h ? hName : ''}${!h && !a ? ', ' : ''}${!a ? aName : ''})`);
        for (const t of [home, away]) if (t) byLeague.set(om.league, [...(byLeague.get(om.league) ?? []), t]);
      } else if (prevM) {
        // haku epäonnistui → pidä edellinen
        home = prevM.home;
        away = prevM.away;
        for (const t of [home, away]) if (t) byLeague.set(om.league, [...(byLeague.get(om.league) ?? []), t]);
        tNotes.push(`${labelOf(om.league)}: taulukoiden päivitys epäonnistui, näytetään edellinen haku (${prev!.updated.tables.slice(0, 16).replace('T', ' ')} UTC)`);
      }
    } else {
      home = prevM?.home ?? null;
      away = prevM?.away ?? null;
    }

    // Poissaolot
    let homeAbs: Absence[] | null = prevM?.homeAbsences ?? null;
    let awayAbs: Absence[] | null = prevM?.awayAbsences ?? null;
    if (doAbs) {
      const league = om.league;
      const hn = home?.name ?? hName;
      const an = away?.name ?? aName;
      const lists: Record<'h' | 'a', Absence[][]> = { h: [], a: [] };
      let fplSquadH: Parameters<typeof fillFromFpl>[1] | null = null;
      let fplSquadA: Parameters<typeof fillFromFpl>[1] | null = null;

      // 1) Fantasy Premier League (vain Valioliiga)
      if (league === 'england/premier-league') {
        absAny = true;
        if (ctx.fpl === undefined) {
          try {
            const boot = JSON.parse(await getText(FPL_BOOTSTRAP));
            const fx = JSON.parse(await getText(FPL_FIXTURES));
            ctx.fpl = parseFplAbsences(boot, fx);
          } catch (e) {
            ctx.fpl = null;
            aNotes.push(`FPL (Valioliigan poissaolot): haku epäonnistui (${(e as Error).message})`);
          }
        }
        if (ctx.fpl) {
          const fp = ctx.fpl;
          aSources.push({ label: 'Fantasy Premier League (poissaolot, pelatut minuutit)', url: FPL_URL, part: 'absences' });
          const key = (n: string) => bestMatch(n, fp.teamNames, 0.7)?.candidate ?? null;
          const kh = key(hn);
          const ka = key(an);
          if (kh) {
            lists.h.push(fp.byTeam.get(kh) ?? []);
            fplSquadH = fp.squads.get(kh) ?? null;
          }
          if (ka) {
            lists.a.push(fp.byTeam.get(ka) ?? []);
            fplSquadA = fp.squads.get(ka) ?? null;
          }
          absOk = true;
        }
      }

      // 2) FotMob (joukkuesivut)
      const fm = FOTMOB_LEAGUES[league];
      if (fm) {
        absAny = true;
        if (!ctx.fotmobTeams.has(league)) {
          try {
            ctx.fotmobTeams.set(league, parseFotmobLeague(await getText(`${FOTMOB}/leagues/${fm.id}/table/${fm.slug}`, { desktop: true })));
          } catch (e) {
            ctx.fotmobTeams.set(league, null);
            aNotes.push(`FotMob (${labelOf(league)}): poissaolot, haku epäonnistui (${(e as Error).message})`);
          }
        }
        const refs = ctx.fotmobTeams.get(league);
        if (refs) aSources.push({ label: `FotMob — ${labelOf(league)} (poissaolot)`, url: `${FOTMOB}/leagues/${fm.id}/overview/${fm.slug}`, part: 'absences' });
        const abs = async (n: string): Promise<Absence[] | null> => {
          if (!refs) return null;
          const ref = refs.find((r) => r.name === n) ?? refs.find((r) => r.name === bestMatch(n, refs.map((x) => x.name), 0.7)?.candidate);
          if (!ref) return null;
          if (!ctx.fotmobAbs.has(ref.id)) {
            try {
              ctx.fotmobAbs.set(ref.id, parseFotmobTeam(await getText(`${FOTMOB}${ref.pageUrl}`, { desktop: true }), ref.id, `${FOTMOB}${ref.pageUrl}`));
            } catch (e) {
              ctx.fotmobAbs.set(ref.id, null);
              aNotes.push(`FotMob: ${n}: poissaolot, haku epäonnistui (${(e as Error).message})`);
            }
          }
          return ctx.fotmobAbs.get(ref.id) ?? null;
        };
        const fh = await abs(hn);
        const fa = await abs(an);
        if (fh) lists.h.push(fh);
        if (fa) lists.a.push(fa);
        if (fh || fa) absOk = true;
      }

      // 3) Transfermarkt (sarjan loukkaantuneiden taulukko, kaikki seurat yhdellä sivulla)
      const tmUrl = tmInjuryUrl(league);
      if (tmUrl && TM_LEAGUES[league]) {
        absAny = true;
        if (!ctx.tm.has(league)) {
          try {
            const html = await getTextCurl(tmUrl).catch((e: unknown) => {
              // Konesalien IP-osoitteet saavat haasteen (202/403) → haetaan oikealla selaimella
              if (!/HTTP (202|403|429)\b/.test(String((e as Error).message))) throw e;
              return getTextBrowser(tmUrl, { waitFor: 'table.items' });
            });
            const rows = parseTransfermarkt(html);
            if (!rows.length) throw new Error('taulukko tyhjä tai muoto muuttunut');
            ctx.tm.set(league, tmAbsences(rows));
          } catch (e) {
            ctx.tm.set(league, null);
            aNotes.push(`Transfermarkt (${labelOf(league)}): poissaolot, haku epäonnistui (${(e as Error).message})`);
          }
        }
        const byClub = ctx.tm.get(league);
        if (byClub) {
          aSources.push({ label: `Transfermarkt — ${labelOf(league)} (loukkaantuneet)`, url: tmUrl, part: 'absences' });
          const clubs = [...byClub.keys()];
          const pick = (n: string) => {
            const c = bestMatch(n, clubs, 0.7)?.candidate;
            return c ? (byClub.get(c) ?? []) : [];
          };
          lists.h.push(pick(hn));
          lists.a.push(pick(an));
          absOk = true;
        }
      }

      const finish = (ls: Absence[][], squad: typeof fplSquadH): Absence[] | null => {
        if (!ls.length) return null;
        const merged = mergeAbsenceLists(ls);
        return sortAbsences(squad ? fillFromFpl(merged, squad) : merged);
      };
      let nh: Absence[] | null = finish(lists.h, fplSquadH);
      let na: Absence[] | null = finish(lists.a, fplSquadA);
      if (!fm && !tmUrl && league !== 'england/premier-league') {
        aNotes.push(`${labelOf(league)}: poissaolojen lähdettä ei ole (vammat ja pelikiellot eivät ole saatavilla ilman maksullista rajapintaa tai selainta)`);
      }
      // onnistunut haku korvaa, epäonnistunut jättää edellisen näkyviin
      if (nh) homeAbs = mergeFirstSeen(nh, prevM?.homeAbsences, now);
      else if (prevM?.homeAbsences && absAny) aNotes.push(`Poissaolojen päivitys epäonnistui osalle joukkueista, näytetään edellinen haku`);
      if (na) awayAbs = mergeFirstSeen(na, prevM?.awayAbsences, now);
      else if (prevM?.awayAbsences && absAny) aNotes.push(`Poissaolojen päivitys epäonnistui osalle joukkueista, näytetään edellinen haku`);
    }
    matches.push({ n: om.n, league: om.league, leagueLabel: labelOf(om.league), home, away, homeAbsences: homeAbs, awayAbsences: awayAbs });
  }

  const rankings = doTables ? [...byLeague.entries()].map(([lg, ts]) => rankTeams(lg, labelOf(lg), ts)) : prev!.rankings;
  if (matches.some((m) => m.homeAbsences || m.awayAbsences)) {
    aNotes.push('Poissaolot yhdistetään useasta lähteestä (Valioliiga: FPL, FotMob ja Transfermarkt; muut sarjat: FotMob ja Transfermarkt), koska yksikään lähde ei listaa kaikkia. "Tiedon lisäyspäivä" on lähteen ilmoittama päivä, ei välttämättä vamman todellinen alkupäivä. "Uusi" = ilmestyi listalle viimeisen 36 tunnin aikana oman seurantamme mukaan. Tärkeys 1–10 on laskettu pelatuista minuuteista vain Valioliigalle; muille sarjoille lähde ei anna peliaikaa.');
  }
  const notesBy = {
    tables: doTables ? [...new Set(tNotes)] : (prev?.notesBy?.tables ?? []),
    absences: doAbs ? [...new Set(aNotes)] : (prev?.notesBy?.absences ?? []),
  };
  const sources = [
    ...(doTables ? tSources : (prev?.sources ?? []).filter((x) => x.part === 'tables')),
    ...(doAbs ? aSources : (prev?.sources ?? []).filter((x) => x.part === 'absences')),
  ];
  // Osien aikaleimat: onnistunut haku → nyt; muuten edellinen (vanhassa muodossa fetchedAt koski molempia)
  const prevTables = prev ? (prev.updated?.tables ?? prev.fetchedAt) : null;
  const prevAbs = prev ? (prev.updated ? prev.updated.absences : prev.matches.some((m) => m.homeAbsences || m.awayAbsences) ? prev.fetchedAt : null) : null;
  const tablesOk = doTables && matches.some((m) => m.home || m.away) && !tNotes.some((n) => n.includes('päivitys epäonnistui'));
  const tablesAt = tablesOk ? now : (prevTables ?? now);
  const absencesAt = doAbs && absOk ? now : prevAbs;
  const out: InsightsFile = {
    couponId: id,
    fetchedAt: now,
    updated: { tables: tablesAt, absences: absencesAt },
    sources: [...new Map(sources.map((x) => [x.url, x])).values()],
    notes: [...new Set([...notesBy.tables, ...notesBy.absences])],
    notesBy,
    matches,
    rankings,
  };
  writeFileSync(outPath, JSON.stringify(out, null, 2) + '\n');
  console.log(`${id}: ${[doTables ? 'taulukot' : '', doAbs ? 'poissaolot' : ''].filter(Boolean).join('+')} → ${matches.length} ottelua, ${rankings.length} sarjaa${out.notes.length ? `, ${out.notes.length} huomautusta` : ''}`);
  return out;
}

/** Kierrokset joille taustatiedot haetaan oletuksena: tämän päivän ja tulevat, joille sarja tiedetään. */
export function defaultIds(): string[] {
  const dir = join(root, 'data/coupons');
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.replace(/\.json$/, ''))
    .filter((id) => {
      const c = JSON.parse(readFileSync(join(dir, `${id}.json`), 'utf8')) as Coupon;
      if (!existsSync(join(root, 'data/odds', `${id}.json`)) && !COUPON_LEAGUES.some((l) => l.re.test(c.label))) return false;
      // vain tulevat/tämän päivän kierrokset: vanhoille ei haeta taustatietoja uudelleen
      return c.date >= new Date().toISOString().slice(0, 10) && c.matches.some((m) => !m.result);
    });
}

async function main() {
  const only = arg('only');
  if (only && only !== 'tables' && only !== 'absences') throw new Error('--only tables | absences');
  const parts = new Set<Part>(only ? [only as Part] : ['tables', 'absences']);
  const ids = arg('id') ? [arg('id')!] : defaultIds();
  if (!ids.length) {
    console.log('Ei kuponkeja joille taustatiedot haetaan.');
    return;
  }
  mkdirSync(join(root, 'data/insights'), { recursive: true });
  const ctx = newCtx();
  for (const id of ids) await updateInsights(id, parts, ctx);
}

// Ajetaan vain komentoriviltä (ei kun toinen moduuli tuo tämän)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
