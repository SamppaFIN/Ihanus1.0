// Poissaolot (loukkaantumiset, pelikiellot) julkisista lähteistä ilman API-avainta. Yksi lähde ei riitä (jokainen jättää
// pelaajia pois), joten eri lähteiden listat yhdistetään pelaajan nimellä ja jokaiselle poissaololle merkitään lähteet:
//  - Valioliiga: Fantasy Premier Leaguen julkinen JSON (pelipaikka, syy, tieto lisätty, todennäköisyys pelata, pelatut minuutit)
//  - FotMobin joukkuesivut (tarkka pelipaikka, odotettu paluu; "avainpelaaja"-merkintä joukkueen top-3-listoista)
//  - Transfermarkt: sarjan loukkaantuneiden taulukko (tarkka pelipaikka, vamma, paluupäivä, markkina-arvo)
// Tärkeys 1–10 lasketaan FPL-datasta: pelatut minuutit ÷ joukkueen pelaamat minuutit tällä kaudella (ei ole kenenkään arvio);
// muiden lähteiden pelaajille se haetaan nimellä FPL:stä, ja muissa sarjoissa se puuttuu.
import { normName } from './names.js';
import { decodeBasic } from './be-standings.js';

export type AbsenceKind = 'injury' | 'doubtful' | 'suspension' | 'unavailable';
export type AbsenceSource = 'FPL' | 'FotMob' | 'Transfermarkt';
export interface SourceRef {
  name: AbsenceSource;
  url: string;
}

export interface Absence {
  player: string;
  /** pelipaikka suomeksi */
  position: string | null;
  kind: AbsenceKind;
  /** lähteen oma kuvaus (englanniksi) */
  reason: string;
  /** päivä jona lähde lisäsi tiedon (yyyy-mm-dd) — ei välttämättä vamman todellinen alkupäivä */
  since: string | null;
  /** odotettu paluu lähteen sanoin */
  returns: string | null;
  /** todennäköisyys pelata seuraavassa ottelussa, 0–100 */
  chance: number | null;
  /** 1–10, laskettu peliajasta; null = ei saatavilla */
  importance: number | null;
  /** FotMob: joukkueen top-3-listat joilla pelaaja on (esim. "maalikuningas") */
  key: string[];
  /** ensisijainen lähde (rikkain tieto); kaikki lähteet linkkeineen kentässä sources */
  source: AbsenceSource;
  /** kaikki lähteet jotka listaavat pelaajan poissaolevaksi, linkkeineen */
  sources?: SourceRef[];
  /** pelipaikan lyhenne: MV, OP, KP, VP, KK, OH, VH, KH, K (tarkka) tai P, H (vain luokka tiedossa) */
  pos?: string | null;
  /** koko nimi, jos lähde antaa sen (nimien täsmäytykseen) */
  full?: string | null;
  /** vamman laatu lähteen sanoin (Transfermarkt, englanniksi) */
  injury?: string | null;
  /** jokaisen lähteen oma paluuarvio: FPL "Expected back 5 Dec", FotMob "Late December 2026", Transfermarkt yyyy-mm-dd */
  ret?: Partial<Record<AbsenceSource, string>>;
  /** milloin oma seurantamme huomasi poissaolon ensimmäisen kerran (ISO); null = ei tiedossa (ensimmäinen haku) */
  firstSeen?: string | null;
}

const POS_FPL: Record<number, [string, string]> = { 1: ['maalivahti', 'MV'], 2: ['puolustaja', 'P'], 3: ['keskikenttäpelaaja', 'KK'], 4: ['hyökkääjä', 'H'] };
/** FotMobin paikkakoodi → [suomeksi, lyhenne] */
const POS_CODE: Record<string, [string, string]> = {
  GK: ['maalivahti', 'MV'],
  CB: ['keskipuolustaja', 'KP'],
  LB: ['vasen puolustaja', 'VP'],
  RB: ['oikea puolustaja', 'OP'],
  LWB: ['vasen laitapuolustaja', 'VP'],
  RWB: ['oikea laitapuolustaja', 'OP'],
  SW: ['puolustaja', 'P'],
  CDM: ['puolustava keskikenttä', 'KK'],
  CM: ['keskikenttäpelaaja', 'KK'],
  CAM: ['hyökkäävä keskikenttä', 'KK'],
  LM: ['vasen laitakeskikenttä', 'VH'],
  RM: ['oikea laitakeskikenttä', 'OH'],
  LW: ['vasen laitahyökkääjä', 'VH'],
  RW: ['oikea laitahyökkääjä', 'OH'],
  ST: ['hyökkääjä', 'K'],
  CF: ['keskushyökkääjä', 'KH'],
};
/** Transfermarktin pelipaikka → [suomeksi, lyhenne] */
const POS_TM: Record<string, [string, string]> = {
  goalkeeper: ['maalivahti', 'MV'],
  'right-back': ['oikea puolustaja', 'OP'],
  'centre-back': ['keskipuolustaja', 'KP'],
  'left-back': ['vasen puolustaja', 'VP'],
  'defensive midfield': ['puolustava keskikenttä', 'KK'],
  'central midfield': ['keskikenttäpelaaja', 'KK'],
  'attacking midfield': ['hyökkäävä keskikenttä', 'KK'],
  'right midfield': ['oikea laitakeskikenttä', 'OH'],
  'left midfield': ['vasen laitakeskikenttä', 'VH'],
  'right winger': ['oikea laitahyökkääjä', 'OH'],
  'left winger': ['vasen laitahyökkääjä', 'VH'],
  'second striker': ['hyökkääjä', 'K'],
  'centre-forward': ['keskushyökkääjä', 'KH'],
};
/** FotMobin "CM,CDM" → ensisijainen paikka suomeksi */
export const positionFromCodes = (codes: string | null | undefined): string | null => {
  const first = (codes ?? '').split(',')[0]?.trim();
  return first ? (POS_CODE[first]?.[0] ?? first) : null;
};
export const abbrFromCodes = (codes: string | null | undefined): string | null => {
  const first = (codes ?? '').split(',')[0]?.trim();
  return first ? (POS_CODE[first]?.[1] ?? null) : null;
};

export const FPL_BOOTSTRAP = 'https://fantasy.premierleague.com/api/bootstrap-static/';
export const FPL_FIXTURES = 'https://fantasy.premierleague.com/api/fixtures/';
export const FPL_URL = 'https://fantasy.premierleague.com/statistics';

interface FplElement {
  web_name: string;
  first_name?: string;
  second_name?: string;
  team: number;
  element_type: number;
  status: string;
  news: string;
  news_added: string | null;
  chance_of_playing_next_round: number | null;
  minutes: number;
}
interface FplBootstrap {
  teams: Array<{ id: number; name: string; short_name: string }>;
  elements: FplElement[];
}
interface FplFixture {
  finished: boolean;
  team_h: number;
  team_a: number;
}

export interface FplAbsences {
  /** FPL:n joukkuenimi → poissaolot (tärkeimmät ensin) */
  byTeam: Map<string, Absence[]>;
  teamNames: string[];
  /** FPL:n joukkuenimi → kaikki pelaajat peliaikaosuuksineen (muiden lähteiden poissaolijoille tärkeys nimellä) */
  squads: Map<string, Array<{ names: string[]; importance: number | null; position: [string, string] | null }>>;
}

const importanceOf = (minutes: number, games: number): number | null => (games > 0 ? Math.max(1, Math.min(10, Math.round((minutes / (games * 90)) * 10))) : null);

const KIND: Record<string, AbsenceKind> = { i: 'injury', d: 'doubtful', s: 'suspension', u: 'unavailable', n: 'unavailable' };

export function parseFplAbsences(boot: FplBootstrap, fixtures: readonly FplFixture[]): FplAbsences {
  const games = new Map<number, number>();
  for (const f of fixtures) {
    if (!f.finished) continue;
    games.set(f.team_h, (games.get(f.team_h) ?? 0) + 1);
    games.set(f.team_a, (games.get(f.team_a) ?? 0) + 1);
  }
  const byTeam = new Map<string, Absence[]>();
  const squads: FplAbsences['squads'] = new Map();
  for (const t of boot.teams) {
    byTeam.set(t.name, []);
    squads.set(t.name, []);
  }
  const name = new Map(boot.teams.map((t) => [t.id, t.name]));
  for (const e of boot.elements) {
    squads.get(name.get(e.team)!)?.push({
      names: [e.web_name, `${e.first_name ?? ''} ${e.second_name ?? ''}`.trim()].filter(Boolean),
      importance: importanceOf(e.minutes, games.get(e.team) ?? 0),
      position: POS_FPL[e.element_type] ?? null,
    });
    if (e.status === 'a' || !KIND[e.status]) continue;
    const kind = KIND[e.status]!;
    if (kind === 'unavailable') continue; // lainalla/lähtenyt: ei ole kokoonpanokysymys
    const importance = importanceOf(e.minutes, games.get(e.team) ?? 0);
    const ret = e.news.match(/(Expected back [^-]*|Suspended until [^-]*|Unknown return date)/i)?.[1]?.trim() ?? null;
    byTeam.get(name.get(e.team)!)?.push({
      player: e.web_name,
      full: `${e.first_name ?? ''} ${e.second_name ?? ''}`.trim() || null,
      position: POS_FPL[e.element_type]?.[0] ?? null,
      pos: POS_FPL[e.element_type]?.[1] ?? null,
      kind,
      reason: e.news || (kind === 'suspension' ? 'Suspended' : 'Injured'),
      since: e.news_added ? e.news_added.slice(0, 10) : null,
      returns: ret,
      chance: e.chance_of_playing_next_round,
      importance,
      key: [],
      source: 'FPL',
      sources: [{ name: 'FPL', url: FPL_URL }],
      ret: ret ? { FPL: ret } : {},
    });
  }
  for (const list of byTeam.values()) list.sort((a, b) => (b.importance ?? 0) - (a.importance ?? 0) || a.player.localeCompare(b.player));
  return { byTeam, teamNames: boot.teams.map((t) => t.name), squads };
}

// ---------- FotMob ----------

export const FOTMOB = 'https://www.fotmob.com';
/** BetExplorerin liigapolku → FotMobin liiga-id (laajennettavissa) */
export const FOTMOB_LEAGUES: Record<string, { id: number; slug: string }> = {
  'england/premier-league': { id: 47, slug: 'premier-league' },
  'england/championship': { id: 48, slug: 'championship' },
  'england/league-one': { id: 108, slug: 'league-one' },
  'england/league-two': { id: 109, slug: 'league-two' },
};

const nextData = (html: string): any => {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s);
  if (!m) throw new Error('FotMob: __NEXT_DATA__ puuttuu');
  return JSON.parse(m[1]!);
};

export interface FotmobTeamRef {
  id: number;
  name: string;
  pageUrl: string;
}

export function parseFotmobLeague(html: string): FotmobTeamRef[] {
  const d = nextData(html);
  const all = d?.props?.pageProps?.table?.[0]?.data?.table?.all;
  if (!Array.isArray(all)) return [];
  return all.map((r: any) => ({ id: Number(r.id), name: String(r.name), pageUrl: String(r.pageUrl) }));
}

const dateFi = (s: string) => s;

export function parseFotmobTeam(html: string, teamId: number, pageUrl = FOTMOB): Absence[] {
  const d = nextData(html);
  const t = d?.props?.pageProps?.fallback?.[`team-${teamId}`];
  const groups: any[] = t?.squad?.squad ?? [];
  const members = groups.flatMap((g) => (Array.isArray(g.members) ? g.members : []));
  // Joukkueen top-3-listat (maalit, syötöt, arvosana…) → avainpelaaja-merkinnät
  const keyBy = new Map<string, string[]>();
  const lists: any[] = Array.isArray(t?.stats?.players) ? t.stats.players : [];
  const LABEL: Record<string, string> = { goals: 'joukkueen maalikuninkaita', goal_assist: 'joukkueen syöttökuninkaita', rating: 'joukkueen parhaita arvosanalla', 'rating_team': 'joukkueen parhaita arvosanalla' };
  for (const l of lists) {
    const top: any[] = l?.topThree ?? l?.players ?? [];
    const statName: string = top[0]?.stat?.name ?? '';
    const label = LABEL[statName];
    if (!label) continue;
    for (const p of top) keyBy.set(String(p.name), [...(keyBy.get(String(p.name)) ?? []), label]);
  }
  const out: Absence[] = [];
  for (const m of members) {
    if (!m?.injury) continue;
    const ret = String(m.injury.expectedReturn ?? '') || null;
    out.push({
      player: String(m.name),
      full: String(m.name),
      position: positionFromCodes(m.positionIdsDesc),
      pos: abbrFromCodes(m.positionIdsDesc),
      kind: ret && /doubt/i.test(ret) ? 'doubtful' : /susp/i.test(ret ?? '') ? 'suspension' : 'injury',
      reason: ret ? `Unavailable – expected return: ${ret}` : 'Unavailable',
      since: null,
      returns: ret ? dateFi(ret) : null,
      chance: null,
      importance: null,
      key: [...new Set(keyBy.get(String(m.name)) ?? [])],
      source: 'FotMob',
      sources: [{ name: 'FotMob', url: pageUrl }],
      ret: ret ? { FotMob: ret } : {},
    });
  }
  return out;
}


// ---------- Transfermarkt ----------

export const TRANSFERMARKT = 'https://www.transfermarkt.com';
/** BetExplorerin liigapolku → Transfermarktin kilpailukoodi ja polku (loukkaantuneiden taulukko) */
export const TM_LEAGUES: Record<string, { code: string; slug: string }> = {
  'england/premier-league': { code: 'GB1', slug: 'premier-league' },
  'england/championship': { code: 'GB2', slug: 'championship' },
  'england/league-one': { code: 'GB3', slug: 'league-one' },
  'england/league-two': { code: 'GB4', slug: 'league-two' },
};
export const tmInjuryUrl = (league: string): string | null => {
  const l = TM_LEAGUES[league];
  return l ? `${TRANSFERMARKT}/${l.slug}/verletztespieler/wettbewerb/${l.code}` : null;
};

export interface TmRow {
  player: string;
  /** pelipaikka englanniksi ("Left-Back") */
  position: string | null;
  club: string;
  /** vamma englanniksi ("Hamstring injury") */
  injury: string;
  /** odotettu paluu yyyy-mm-dd */
  until: string | null;
  valueEur: number | null;
  url: string;
}

const tmDate = (s: string): string | null => {
  const m = s.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};
const tmValue = (s: string): number | null => {
  const m = s.match(/€\s*([\d.,]+)\s*([mk]?)/i);
  if (!m) return null;
  const n = Number(m[1]!.replace(',', ''));
  return Number.isFinite(n) ? Math.round(n * (m[2]!.toLowerCase() === 'm' ? 1e6 : m[2]!.toLowerCase() === 'k' ? 1e3 : 1)) : null;
};

/** Sarjan loukkaantuneiden sivu (kaikki seurat yhdellä sivulla). */
export function parseTransfermarkt(html: string): TmRow[] {
  const i = html.indexOf('class="items"');
  if (i < 0) return [];
  const out: TmRow[] = [];
  // Rivi = kaksi päärivi-luokkaa erottavaa väli. Selaimen DOM lisää pelaajan sisäkkäiseen taulukkoon <tbody>:n, joten rivin loppua ei haeta </tr>:stä.
  for (const r of html.slice(i).split(/<tr class="(?:odd|even)">/).slice(1)) {
    const who = r.match(/<a title="([^"]+)" href="(\/[^"]+\/profil\/spieler\/\d+)"/);
    const club = r.match(/<a title="([^"]+)" href="\/[^"]+\/startseite\/verein\/\d+"/);
    if (!who || !club) continue;
    const pos = r.match(/<\/tr>\s*<tr>\s*<td>([^<]*)<\/td>/)?.[1];
    const injury = r.match(/<td class="links">([^<]*)<\/td>/)?.[1] ?? '';
    const until = r.match(/<td class="zentriert">([^<]*)<\/td><td class="rechts">/)?.[1] ?? '';
    const value = r.match(/<td class="rechts">([^<]*)<\/td>/)?.[1] ?? '';
    out.push({
      player: decodeBasic(who[1]!),
      position: pos ? decodeBasic(pos) : null,
      club: decodeBasic(club[1]!),
      injury: decodeBasic(injury),
      until: tmDate(until),
      valueEur: tmValue(value),
      url: `${TRANSFERMARKT}${who[2]}`,
    });
  }
  return out;
}

/** Transfermarktin rivit seuroittain poissaolo-olioiksi (avain = Transfermarktin seuran nimi). */
export function tmAbsences(rows: readonly TmRow[]): Map<string, Absence[]> {
  const out = new Map<string, Absence[]>();
  for (const r of rows) {
    const p = r.position ? POS_TM[r.position.toLowerCase()] : undefined;
    const a: Absence = {
      player: r.player,
      full: r.player,
      position: p?.[0] ?? null,
      pos: p?.[1] ?? null,
      kind: /suspen/i.test(r.injury) ? 'suspension' : 'injury',
      reason: r.injury || 'Injured',
      since: null,
      returns: r.until,
      chance: null,
      importance: null,
      key: [],
      source: 'Transfermarkt',
      sources: [{ name: 'Transfermarkt', url: r.url }],
      injury: r.injury || null,
      ret: r.until ? { Transfermarkt: r.until } : {},
    };
    out.set(r.club, [...(out.get(r.club) ?? []), a]);
  }
  return out;
}

// ---------- Yhdistäminen ----------

const tok = (s: string): string[] => normName(s).split(' ').filter(Boolean);
const tokEq = (a: string, b: string): boolean => a === b || (a.length === 1 && b.startsWith(a)) || (b.length === 1 && a.startsWith(b));
/** Kaikki lyhyemmän nimen sanat löytyvät pidemmästä ("Hickey" ⊂ "Aaron Hickey", "J.Timber" ⊂ "Jurriën Timber"). */
export function sameName(a: string, b: string): boolean {
  if (normName(a) === normName(b)) return normName(a) !== '';
  const ta = tok(a);
  const tb = tok(b);
  if (!ta.length || !tb.length) return false;
  const [s, l] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  if (s.join('').length < 3 && s.length === 1) return false;
  const used = new Set<number>();
  return s.every((x) => {
    const j = l.findIndex((y, i) => !used.has(i) && tokEq(x, y));
    if (j < 0) return false;
    used.add(j);
    return true;
  });
}
const namesOf = (a: Absence): string[] => [a.player, a.full ?? ''].filter(Boolean);
export const sameAbsence = (a: Absence, b: Absence): boolean => namesOf(a).some((x) => namesOf(b).some((y) => sameName(x, y)));
const TIGHT = new Set(['MV', 'OP', 'KP', 'VP', 'OH', 'VH', 'KH', 'K']);

/**
 * Yhdistää saman joukkueen poissaololistat (ensimmäisenä annettu lähde on ensisijainen: sen syy, päivä ja todennäköisyys
 * pysyvät). Lähteet kerätään, tarkin pelipaikka ja pisin nimi valitaan, ja jokaisen lähteen paluuarvio säilytetään.
 */
export function mergeAbsenceLists(lists: ReadonlyArray<readonly Absence[]>): Absence[] {
  const out: Absence[] = [];
  for (const list of lists) {
    for (const a of list) {
      const m = out.find((o) => sameAbsence(o, a));
      if (!m) {
        out.push({ ...a, sources: [...(a.sources ?? [{ name: a.source, url: '' }])], ret: { ...(a.ret ?? {}) }, key: [...a.key] });
        continue;
      }
      for (const s of a.sources ?? []) if (!m.sources!.some((x) => x.name === s.name)) m.sources!.push(s);
      m.ret = { ...(a.ret ?? {}), ...(m.ret ?? {}) };
      if (a.pos && TIGHT.has(a.pos) && !(m.pos && TIGHT.has(m.pos))) {
        m.pos = a.pos;
        m.position = a.position ?? m.position;
      }
      if (tok(a.player).length > tok(m.player).length) {
        m.full = m.full ?? m.player;
        m.player = a.player;
      }
      m.full = m.full ?? a.full ?? null;
      m.injury = m.injury ?? a.injury ?? null;
      m.importance = m.importance ?? a.importance;
      m.since = m.since ?? a.since;
      m.returns = m.returns ?? a.returns;
      m.chance = m.chance ?? a.chance;
      m.key = [...new Set([...m.key, ...a.key])];
      if (a.kind === 'suspension' && m.kind !== 'suspension') m.kind = 'suspension';
    }
  }
  return out;
}

/** Täydentää puuttuvan tärkeyden (1–10) ja pelipaikan FPL:n pelaajalistasta nimellä. */
export function fillFromFpl(list: Absence[], squad: FplAbsences['squads'] extends Map<string, infer V> ? V : never): Absence[] {
  return list.map((a) => {
    if (a.importance != null && a.pos) return a;
    const hit = squad.find((p) => p.names.some((n) => namesOf(a).some((x) => sameName(n, x))));
    if (!hit) return a;
    return { ...a, importance: a.importance ?? hit.importance, ...(a.pos ? {} : { pos: hit.position?.[1] ?? null, position: a.position ?? hit.position?.[0] ?? null }) };
  });
}

/** Tärkein ensin: tärkeys, sitten nimi. */
export const sortAbsences = (list: Absence[]): Absence[] => [...list].sort((a, b) => (b.importance ?? 0) - (a.importance ?? 0) || a.player.localeCompare(b.player));

