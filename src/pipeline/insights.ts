// Ottelukohtaiset taustatiedot: viiden viimeisen ottelun taulukko vastustajan sijoituksineen, kuntopisteet sekä
// 10 viimeisen sarjaottelun ennustettavuus ja ailahtelevuus. Kaikki lasketaan haetuista tuloksista ja sarjataulukoista.
//
// Luokitus (vastustajan NYKYISEN sarjasijan mukaan, ei ottelun hetken):
//   voitto alempana olevasta  = odotettu voitto      tappio ylempänä olevalle = odotettu tappio
//   voitto ylempänä olevasta  = yllätysvoitto        tappio alempana olevalle = yllätystappio
//   tasapeli alempana olevan kanssa = tasapeli heikomman kanssa;  tasapeli ylempänä olevan kanssa = tasapeli vahvemman kanssa
// Ennustettavuuspisteet = odotetut − yllätykset − tasapelit heikomman kanssa.
// Ailahtelevuuspisteet  = yllätykset + 0,5 × (yllätykset, joissa sijaero ≥ 5) + 1, jos joukkueella on sekä yllätysvoittoja että -tappioita.

import type { ResultRow, StandingRow } from '../scrape/be-standings.js';

export type Cls = 'expected_win' | 'expected_loss' | 'upset_win' | 'upset_loss' | 'draw_weaker' | 'draw_stronger';
export type Res = 'V' | 'T' | 'H';

export interface MatchLine {
  date: string;
  /** K = kotipeli, V = vieraspeli (kohdejoukkueen kannalta) */
  venue: 'K' | 'V';
  opp: string;
  /** kohdejoukkueen maalit ensin */
  gf: number;
  ga: number;
  res: Res;
  /** ratkesi jatkoajalla/rangaistuksilla: varsinaisella peliajalla tasan (res = T) */
  ot?: true;
  oppPos: number;
  /** vastustajan sija sen omassa koti- (K) tai vierastaulukossa (V), sen mukaan missä ottelu pelattiin */
  oppVenue: 'K' | 'V';
  oppVenuePos: number;
  oppVenueGf: number;
  oppVenueGa: number;
  cls: Cls;
  url: string;
}

export interface VenueRecord {
  kind: 'home' | 'away';
  pos: number;
  played: number;
  w: number;
  d: number;
  l: number;
  gf: number;
  ga: number;
  pts: number;
}

/** Sarjataulukon rivi: kokonais-, koti- tai vierastaulukko */
export interface Rec {
  pos: number;
  played: number;
  w: number;
  d: number;
  l: number;
  gf: number;
  ga: number;
  pts: number;
}

export interface TeamInsight {
  /** BetExplorerin nimi */
  name: string;
  pos: number;
  played: number;
  w: number;
  d: number;
  l: number;
  gf: number;
  ga: number;
  pts: number;
  venue: VenueRecord | null;
  /** kauden taulukot: kaikki / kotona / vieraissa */
  season: { all: Rec; home: Rec | null; away: Rec | null };
  /** kauden kaikki yllätysottelut (yllätysvoitto/-tappio), uusin ensin */
  upsets: MatchLine[];
  /** viimeiset ottelut uusin ensin (sarjaottelut); viisi ensimmäistä = kuntotaulukko */
  last10: MatchLine[];
  formPts: number;
  formMax: number;
  expected: number;
  surprises: number;
  drawsWeaker: number;
  drawsStronger: number;
  predictability: number;
  volatility: number;
}

export interface LeagueTables {
  overall: StandingRow[];
  home: StandingRow[];
  away: StandingRow[];
}

const by = (rows: StandingRow[], name: string) => rows.find((r) => r.name === name);
const toRec = (r: StandingRow | undefined): Rec | null => (r ? { pos: r.rank, played: r.played, w: r.w, d: r.d, l: r.l, gf: r.gf, ga: r.ga, pts: r.pts } : null);

export function classify(res: Res, ownPos: number, oppPos: number): Cls {
  if (res === 'V') return oppPos > ownPos ? 'expected_win' : 'upset_win';
  if (res === 'H') return oppPos < ownPos ? 'expected_loss' : 'upset_loss';
  return oppPos > ownPos ? 'draw_weaker' : 'draw_stronger';
}

export const FORM_PTS: Record<Res, number> = { V: 3, T: 1, H: 0 };

/** Joukkueen sarjaottelut uusin ensin. */
export function teamLines(team: string, results: readonly ResultRow[], t: LeagueTables): MatchLine[] {
  const own = by(t.overall, team);
  if (!own) return [];
  const lines: Array<MatchLine & { i: number }> = [];
  results.forEach((r, i) => {
    const isHome = r.home === team;
    if (!isHome && r.away !== team) return;
    const opp = isHome ? r.away : r.home;
    const o = by(t.overall, opp);
    if (!o) return;
    const gf = isHome ? r.hg : r.ag;
    const ga = isHome ? r.ag : r.hg;
    const res: Res = r.ot ? 'T' : gf > ga ? 'V' : gf < ga ? 'H' : 'T';
    const ov = by(isHome ? t.away : t.home, opp); // vastustaja pelasi kotijoukkueen vastakkaisella paikalla
    lines.push({
      date: r.date,
      venue: isHome ? 'K' : 'V',
      opp,
      gf,
      ga,
      res,
      ...(r.ot ? { ot: true as const } : {}),
      oppPos: o.rank,
      oppVenue: isHome ? 'V' : 'K',
      oppVenuePos: ov?.rank ?? 0,
      oppVenueGf: ov?.gf ?? 0,
      oppVenueGa: ov?.ga ?? 0,
      cls: classify(res, own.rank, o.rank),
      url: r.url,
      i,
    });
  });
  // sama päivä: tulossivulla uudempi kierros on ylempänä → pienempi indeksi = uudempi
  lines.sort((a, b) => (a.date === b.date ? a.i - b.i : a.date < b.date ? 1 : -1));
  return lines.map(({ i: _i, ...l }) => l);
}

export function buildTeamInsight(team: string, venueKind: 'home' | 'away' | null, results: readonly ResultRow[], t: LeagueTables): TeamInsight | null {
  const own = by(t.overall, team);
  if (!own) return null;
  const lines = teamLines(team, results, t);
  const last5 = lines.slice(0, 5);
  const last10 = lines.slice(0, 10);
  const count = (c: Cls) => last10.filter((l) => l.cls === c).length;
  const expected = count('expected_win') + count('expected_loss');
  const upW = count('upset_win');
  const upL = count('upset_loss');
  const surprises = upW + upL;
  const bigGap = last10.filter((l) => (l.cls === 'upset_win' || l.cls === 'upset_loss') && Math.abs(l.oppPos - own.rank) >= 5).length;
  const drawsWeaker = count('draw_weaker');
  const vr = venueKind ? by(venueKind === 'home' ? t.home : t.away, team) : undefined;
  return {
    name: team,
    pos: own.rank,
    played: own.played,
    w: own.w,
    d: own.d,
    l: own.l,
    gf: own.gf,
    ga: own.ga,
    pts: own.pts,
    venue: vr && venueKind ? { kind: venueKind, pos: vr.rank, played: vr.played, w: vr.w, d: vr.d, l: vr.l, gf: vr.gf, ga: vr.ga, pts: vr.pts } : null,
    season: { all: toRec(own)!, home: toRec(by(t.home, team)) , away: toRec(by(t.away, team)) },
    upsets: lines.filter((l) => l.cls === 'upset_win' || l.cls === 'upset_loss'),
    formPts: last5.reduce((s, l) => s + FORM_PTS[l.res], 0),
    formMax: last5.length * 3,
    last10,
    expected,
    surprises,
    drawsWeaker,
    drawsStronger: count('draw_stronger'),
    predictability: expected - surprises - drawsWeaker,
    volatility: surprises + 0.5 * bigGap + (upW > 0 && upL > 0 ? 1 : 0),
  };
}

export interface RankedTeam {
  name: string;
  pos: number;
  expected: number;
  surprises: number;
  drawsWeaker: number;
  predictability: number;
  volatility: number;
  games: number;
}

export interface LeagueRanking {
  league: string;
  label: string;
  /** ennustettavimmat ensin */
  predictable: RankedTeam[];
  /** ailahtelevimmat ensin */
  volatile: RankedTeam[];
}

export function rankTeams(league: string, label: string, teams: readonly TeamInsight[]): LeagueRanking {
  const uniq = [...new Map(teams.map((t) => [t.name, t])).values()];
  const rt: RankedTeam[] = uniq.map((t) => ({
    name: t.name,
    pos: t.pos,
    expected: t.expected,
    surprises: t.surprises,
    drawsWeaker: t.drawsWeaker,
    predictability: t.predictability,
    volatility: t.volatility,
    games: t.last10.length,
  }));
  const predictable = [...rt].sort((a, b) => b.predictability - a.predictability || b.expected - a.expected || a.surprises - b.surprises || a.name.localeCompare(b.name));
  const volatile = [...rt].sort((a, b) => b.volatility - a.volatility || b.surprises - a.surprises || b.drawsWeaker - a.drawsWeaker || a.name.localeCompare(b.name));
  return { league, label, predictable, volatile };
}

export const CLS_FI: Record<Cls, string> = {
  expected_win: 'Odotettu voitto',
  expected_loss: 'Odotettu tappio',
  upset_win: 'Yllätysvoitto',
  upset_loss: 'Yllätystappio',
  draw_weaker: 'Tasapeli heikomman kanssa',
  draw_stronger: 'Tasapeli vahvemman kanssa',
};
