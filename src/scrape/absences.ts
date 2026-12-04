// Poissaolot (loukkaantumiset, pelikiellot) julkisista lähteistä ilman API-avainta:
//  - Valioliiga: Fantasy Premier Leaguen julkinen JSON (pelipaikka, syy, tieto lisätty, todennäköisyys pelata, pelatut minuutit)
//  - Muut sarjat: FotMobin joukkuesivu (pelipaikka, odotettu paluu; ei peliaikaa → "avainpelaaja"-merkintä joukkueen top-3-listoista)
// Tärkeys 1–10 lasketaan vain FPL-datasta: pelatut minuutit ÷ joukkueen pelaamat minuutit tällä kaudella (ei ole kenenkään arvio).

export type AbsenceKind = 'injury' | 'doubtful' | 'suspension' | 'unavailable';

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
  source: 'FPL' | 'FotMob';
  /** milloin oma seurantamme huomasi poissaolon ensimmäisen kerran (ISO); null = ei tiedossa (ensimmäinen haku) */
  firstSeen?: string | null;
}

const POS_FPL: Record<number, string> = { 1: 'maalivahti', 2: 'puolustaja', 3: 'keskikenttäpelaaja', 4: 'hyökkääjä' };
const POS_CODE: Record<string, string> = {
  GK: 'maalivahti',
  CB: 'keskipuolustaja',
  LB: 'vasen puolustaja',
  RB: 'oikea puolustaja',
  LWB: 'vasen laitapuolustaja',
  RWB: 'oikea laitapuolustaja',
  SW: 'puolustaja',
  CDM: 'puolustava keskikenttä',
  CM: 'keskikenttäpelaaja',
  CAM: 'hyökkäävä keskikenttä',
  LM: 'vasen laitakeskikenttä',
  RM: 'oikea laitakeskikenttä',
  LW: 'vasen laitahyökkääjä',
  RW: 'oikea laitahyökkääjä',
  ST: 'hyökkääjä',
  CF: 'hyökkääjä',
};
/** FotMobin "CM,CDM" → ensisijainen paikka suomeksi */
export const positionFromCodes = (codes: string | null | undefined): string | null => {
  const first = (codes ?? '').split(',')[0]?.trim();
  return first ? (POS_CODE[first] ?? first) : null;
};

export const FPL_BOOTSTRAP = 'https://fantasy.premierleague.com/api/bootstrap-static/';
export const FPL_FIXTURES = 'https://fantasy.premierleague.com/api/fixtures/';

interface FplElement {
  web_name: string;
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
}

const KIND: Record<string, AbsenceKind> = { i: 'injury', d: 'doubtful', s: 'suspension', u: 'unavailable', n: 'unavailable' };

export function parseFplAbsences(boot: FplBootstrap, fixtures: readonly FplFixture[]): FplAbsences {
  const games = new Map<number, number>();
  for (const f of fixtures) {
    if (!f.finished) continue;
    games.set(f.team_h, (games.get(f.team_h) ?? 0) + 1);
    games.set(f.team_a, (games.get(f.team_a) ?? 0) + 1);
  }
  const byTeam = new Map<string, Absence[]>();
  for (const t of boot.teams) byTeam.set(t.name, []);
  const name = new Map(boot.teams.map((t) => [t.id, t.name]));
  for (const e of boot.elements) {
    if (e.status === 'a' || !KIND[e.status]) continue;
    const kind = KIND[e.status]!;
    if (kind === 'unavailable') continue; // lainalla/lähtenyt: ei ole kokoonpanokysymys
    const g = games.get(e.team) ?? 0;
    const share = g > 0 ? e.minutes / (g * 90) : null;
    const importance = share == null ? null : Math.max(1, Math.min(10, Math.round(share * 10)));
    const ret = e.news.match(/(Expected back [^-]*|Suspended until [^-]*|Unknown return date)/i)?.[1]?.trim() ?? null;
    byTeam.get(name.get(e.team)!)?.push({
      player: e.web_name,
      position: POS_FPL[e.element_type] ?? null,
      kind,
      reason: e.news || (kind === 'suspension' ? 'Suspended' : 'Injured'),
      since: e.news_added ? e.news_added.slice(0, 10) : null,
      returns: ret,
      chance: e.chance_of_playing_next_round,
      importance,
      key: [],
      source: 'FPL',
    });
  }
  for (const list of byTeam.values()) list.sort((a, b) => (b.importance ?? 0) - (a.importance ?? 0) || a.player.localeCompare(b.player));
  return { byTeam, teamNames: boot.teams.map((t) => t.name) };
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

export function parseFotmobTeam(html: string, teamId: number): Absence[] {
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
      position: positionFromCodes(m.positionIdsDesc),
      kind: ret && /doubt/i.test(ret) ? 'doubtful' : /susp/i.test(ret ?? '') ? 'suspension' : 'injury',
      reason: ret ? `Unavailable – expected return: ${ret}` : 'Unavailable',
      since: null,
      returns: ret ? dateFi(ret) : null,
      chance: null,
      importance: null,
      key: [...new Set(keyBy.get(String(m.name)) ?? [])],
      source: 'FotMob',
    });
  }
  return out;
}
