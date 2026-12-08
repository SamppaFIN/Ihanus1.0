// Ottelukohtaiset taustatiedot: viiden viimeisen ottelun taulukko vastustajan sijoituksineen, kuntopisteet sekä
// 10 viimeisen sarjaottelun ennustettavuus ja ailahtelevuus. Kaikki lasketaan haetuista tuloksista ja sarjataulukoista.
//
// Luokitus (sarjasijat OTTELUPÄIVÄN tilanteen mukaan: taulukko lasketaan kauden tuloksista ottelua edeltäneeltä päivältä;
// alkukaudella, kun jommallakummalla on alle MIN_PLAYED ottelua, ottelua ei luokitella):
//   voitto alempana olevasta  = odotettu voitto      tappio ylempänä olevalle = odotettu tappio
//   voitto ylempänä olevasta  = yllätysvoitto        tappio alempana olevalle = yllätystappio
//   tasapeli alempana olevan kanssa = tasapeli heikomman kanssa;  tasapeli ylempänä olevan kanssa = tasapeli vahvemman kanssa
// Luonne lasketaan KOKO KAUDEN otteluista, joissa viimeiset 10 ottelua painotetaan (paino 1) ja aiemmat kevyemmin (OLD_WEIGHT).
// Pisteet ovat painotettuja osuuksia ×10 (eli samassa mittakaavassa kuin "10 viimeistä ottelua").
// Ennustettavuuspisteet = odotetut − yllätykset − tasapelit heikomman kanssa.
// Ailahtelevuuspisteet  = yllätykset + 0,5 × (yllätykset, joissa sijaero ≥ 5) + 0,5 × tasapelit heikomman kanssa
//                         + 1, jos viimeisen 10:n joukossa on sekä yllätysvoittoja että -tappioita.

import type { ResultRow, StandingRow } from '../scrape/be-standings.js';

export type Cls = 'expected_win' | 'expected_loss' | 'upset_win' | 'upset_loss' | 'draw_weaker' | 'draw_stronger' | 'unrated';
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
  /** vastustajan kokonaissija ottelupäivänä (ennen ottelua); ilman ottelupäivän taulukkoa nykyinen sija */
  oppPos: number;
  /** vastustajan sija sen omassa koti- (K) tai vierastaulukossa (V), sen mukaan missä ottelu pelattiin; ottelupäivänä */
  oppVenue: 'K' | 'V';
  oppVenuePos: number;
  /** kohdejoukkueen oma kokonaissija ottelupäivänä; null = ei ottelupäivän taulukkoa */
  ownPos?: number | null;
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
  /** koko kauden luokitellut ottelut (viimeiset 10 painotettu pisteissä) */
  seasonChar?: { rated: number; expected: number; surprises: number; drawsWeaker: number; drawsStronger: number };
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

/** Ottelu luokitellaan vasta, kun molemmilla on näin monta ottelua pelattuna (alkukauden sijat ovat satunnaisia). */
export const MIN_PLAYED = 4;
/** Luonteen painotus: viimeiset RECENT_N ottelua painavat täyden painon, kauden aiemmat OLD_WEIGHT. */
export const RECENT_N = 10;
export const OLD_WEIGHT = 0.4;

// ---------- Sarjataulukko ottelupäivälle ----------

interface Acc {
  played: number;
  pts: number;
  gf: number;
  ga: number;
  /** voitot varsinaisella peliajalla */
  rw: number;
}
export interface PosRow {
  rank: number;
  played: number;
  gf: number;
  ga: number;
}
/** Taulukot ennen kyseisen päivän otteluita */
export interface Snapshot {
  overall: Map<string, PosRow>;
  home: Map<string, PosRow>;
  away: Map<string, PosRow>;
}
export type History = (date: string) => Snapshot | null;

/** Tasapisteet: jalkapallo maaliero ja tehdyt maalit; jääkiekko ensin voitot varsinaisella peliajalla (todettu BetExplorerin taulukkoa vastaan). */
const rankMap = (acc: Map<string, Acc>, hockey: boolean): Map<string, PosRow> => {
  const key = (a: Acc) => (hockey ? [a.rw, a.gf - a.ga, a.gf] : [a.gf - a.ga, a.gf]);
  const rows = [...acc.entries()].sort(([an, a], [bn, b]) => {
    if (b.pts !== a.pts) return b.pts - a.pts;
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) if (kb[i]! !== ka[i]!) return kb[i]! - ka[i]!;
    return an.localeCompare(bn);
  });
  return new Map(rows.map(([name, a], i) => [name, { rank: i + 1, played: a.played, gf: a.gf, ga: a.ga }]));
};

/**
 * Laskee sarjataulukon (kokonais, koti, vieras) jokaisen ottelupäivän alkutilanteesta kauden tuloksista.
 * Pisteet: jalkapallo 3/1/0; jääkiekko (hockey) varsinaisella ajalla 3/0, jatkoajalla 2/1.
 * Tasapisteet: maaliero, tehdyt maalit, nimi.
 */
export function buildHistory(results: readonly ResultRow[], hockey = false, official?: readonly StandingRow[]): History {
  const order = results.map((r, i) => ({ r, i })).sort((a, b) => (a.r.date === b.r.date ? b.i - a.i : a.r.date < b.r.date ? -1 : 1));
  const all = new Map<string, Acc>();
  const home = new Map<string, Acc>();
  const away = new Map<string, Acc>();
  for (const { r } of order) for (const m of [all, home, away]) for (const t of [r.home, r.away]) if (!m.has(t)) m.set(t, { played: 0, pts: 0, gf: 0, ga: 0, rw: 0 });
  const points = (gf: number, ga: number, ot: boolean): number => (gf > ga ? (hockey ? (ot ? 2 : 3) : 3) : gf < ga ? (hockey && ot ? 1 : 0) : 1);
  if (official) {
    // Viralliset pistevähennykset (esim. liiton päätös) eivät näy tuloksissa: lisätään ero kokonaistaulukon lähtöpisteisiin.
    // Vähennyksen ajankohta ei ole tiedossa, joten se oletetaan voimassa koko kauden (vaikuttaa vain alkukauden, harvoin luokiteltuihin sijoihin).
    const total = new Map<string, number>();
    for (const { r } of order) {
      total.set(r.home, (total.get(r.home) ?? 0) + points(r.hg, r.ag, r.ot));
      total.set(r.away, (total.get(r.away) ?? 0) + points(r.ag, r.hg, r.ot));
    }
    for (const row of official) {
      const a = all.get(row.name);
      const diff = row.pts - (total.get(row.name) ?? 0);
      if (a && diff !== 0 && Math.abs(diff) <= 20) a.pts = diff;
    }
  }
  const add = (m: Map<string, Acc>, team: string, gf: number, ga: number, pts: number, ot: boolean) => {
    const a = m.get(team)!;
    a.played += 1;
    if (gf > ga && !ot) a.rw += 1;
    a.gf += gf;
    a.ga += ga;
    a.pts += pts;
  };
  const snaps = new Map<string, Snapshot>();
  let i = 0;
  while (i < order.length) {
    const date = order[i]!.r.date;
    snaps.set(date, { overall: rankMap(all, hockey), home: rankMap(home, hockey), away: rankMap(away, hockey) });
    for (; i < order.length && order[i]!.r.date === date; i++) {
      const { r } = order[i]!;
      const ph = points(r.hg, r.ag, r.ot);
      const pa = points(r.ag, r.hg, r.ot);
      add(all, r.home, r.hg, r.ag, ph, r.ot);
      add(all, r.away, r.ag, r.hg, pa, r.ot);
      add(home, r.home, r.hg, r.ag, ph, r.ot);
      add(away, r.away, r.ag, r.hg, pa, r.ot);
    }
  }
  return (date) => snaps.get(date) ?? null;
}

/** Joukkueen sarjaottelut uusin ensin. Ilman history-parametria sijat ovat nykyisiä (vanha toiminta). */
export function teamLines(team: string, results: readonly ResultRow[], t: LeagueTables, history?: History): MatchLine[] {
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
    const snap = history?.(r.date) ?? null;
    let oppPos = o.rank;
    const cur = by(isHome ? t.away : t.home, opp); // vastustaja pelasi kotijoukkueen vastakkaisella paikalla
    let ov: { rank: number; gf: number; ga: number } | undefined = cur ? { rank: cur.rank, gf: cur.gf, ga: cur.ga } : undefined;
    let ownPos: number | null = null;
    let cls: Cls = classify(res, own.rank, o.rank);
    if (history) {
      const so = snap?.overall.get(opp);
      const sw = snap?.overall.get(team);
      const sv = (isHome ? snap?.away : snap?.home)?.get(opp);
      if (snap && so && sw) {
        oppPos = so.rank;
        ownPos = sw.rank;
        ov = sv ? { rank: sv.rank, gf: sv.gf, ga: sv.ga } : undefined;
        cls = so.played >= MIN_PLAYED && sw.played >= MIN_PLAYED ? classify(res, sw.rank, so.rank) : 'unrated';
      } else {
        cls = 'unrated';
      }
    }
    lines.push({
      date: r.date,
      venue: isHome ? 'K' : 'V',
      opp,
      gf,
      ga,
      res,
      ...(r.ot ? { ot: true as const } : {}),
      oppPos,
      oppVenue: isHome ? 'V' : 'K',
      oppVenuePos: ov?.rank ?? 0,
      ...(history ? { ownPos } : {}),
      oppVenueGf: ov?.gf ?? 0,
      oppVenueGa: ov?.ga ?? 0,
      cls,
      url: r.url,
      i,
    });
  });
  // sama päivä: tulossivulla uudempi kierros on ylempänä → pienempi indeksi = uudempi
  lines.sort((a, b) => (a.date === b.date ? a.i - b.i : a.date < b.date ? 1 : -1));
  return lines.map(({ i: _i, ...l }) => l);
}

export interface BuildOpts {
  /** laske sijat ottelupäivälle ja luonne koko kaudelta painotettuna (muuten nykyiset sijat ja 10 viimeistä) */
  history?: boolean;
  hockey?: boolean;
}

const histCache = new WeakMap<object, Map<boolean, History>>();
const historyFor = (results: readonly ResultRow[], hockey: boolean, official: readonly StandingRow[]): History => {
  let m = histCache.get(results);
  if (!m) histCache.set(results, (m = new Map()));
  let h = m.get(hockey);
  if (!h) m.set(hockey, (h = buildHistory(results, hockey, official)));
  return h;
};

export function buildTeamInsight(team: string, venueKind: 'home' | 'away' | null, results: readonly ResultRow[], t: LeagueTables, opts: BuildOpts = {}): TeamInsight | null {
  const own = by(t.overall, team);
  if (!own) return null;
  const lines = teamLines(team, results, t, opts.history ? historyFor(results, !!opts.hockey, t.overall) : undefined);
  const last5 = lines.slice(0, 5);
  const last10 = lines.slice(0, RECENT_N);
  const count = (c: Cls) => last10.filter((l) => l.cls === c).length;
  const expected = count('expected_win') + count('expected_loss');
  const upW = count('upset_win');
  const upL = count('upset_loss');
  const surprises = upW + upL;
  const gap = (l: MatchLine) => Math.abs(l.oppPos - (l.ownPos ?? own.rank));
  const isUpset = (l: MatchLine) => l.cls === 'upset_win' || l.cls === 'upset_loss';
  const drawsWeaker = count('draw_weaker');
  let predictability = expected - surprises - drawsWeaker;
  let volatility = surprises + 0.5 * last10.filter((l) => isUpset(l) && gap(l) >= 5).length + (upW > 0 && upL > 0 ? 1 : 0);
  let seasonChar: TeamInsight['seasonChar'];
  if (opts.history) {
    // koko kausi, viimeiset RECENT_N painotettuna; vain luokitellut ottelut
    let W = 0;
    let e = 0;
    let s = 0;
    let dw = 0;
    let bg = 0;
    seasonChar = { rated: 0, expected: 0, surprises: 0, drawsWeaker: 0, drawsStronger: 0 };
    lines.forEach((l, k) => {
      if (l.cls === 'unrated') return;
      const w = k < RECENT_N ? 1 : OLD_WEIGHT;
      W += w;
      seasonChar!.rated += 1;
      if (l.cls === 'expected_win' || l.cls === 'expected_loss') {
        e += w;
        seasonChar!.expected += 1;
      } else if (isUpset(l)) {
        s += w;
        seasonChar!.surprises += 1;
        if (gap(l) >= 5) bg += w;
      } else if (l.cls === 'draw_weaker') {
        dw += w;
        seasonChar!.drawsWeaker += 1;
      } else if (l.cls === 'draw_stronger') seasonChar!.drawsStronger += 1;
    });
    if (W > 0) {
      const r1 = (x: number) => Math.round(x * 10) / 10;
      predictability = r1((10 * (e - s - dw)) / W);
      volatility = r1((10 * (s + 0.5 * bg + 0.5 * dw)) / W + (upW > 0 && upL > 0 ? 1 : 0));
    } else {
      predictability = 0;
      volatility = 0;
    }
  }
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
    upsets: lines.filter(isUpset),
    formPts: last5.reduce((s, l) => s + FORM_PTS[l.res], 0),
    formMax: last5.length * 3,
    last10,
    expected,
    surprises,
    drawsWeaker,
    drawsStronger: count('draw_stronger'),
    predictability,
    volatility,
    ...(seasonChar ? { seasonChar } : {}),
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
  unrated: 'Alkukausi, ei luokiteltu',
};
