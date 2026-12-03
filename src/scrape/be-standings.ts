// BetExplorerin sarjataulukko (kokonais/koti/vieras) ja kauden tulokset — staattista HTML:ää, ei API-avainta.
// Taulukko haetaan liigasivun "standings"-ajax-osoitteesta: liigasivulta luetaan ts-tunniste (kauden vaihe).

export interface StandingRow {
  name: string;
  rank: number;
  played: number;
  w: number;
  d: number;
  l: number;
  gf: number;
  ga: number;
  pts: number;
}

export type TableKind = 'overall' | 'home' | 'away';

const ENT: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&nbsp;': ' ' };
export const decodeBasic = (s: string): string => s.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/g, (m) => ENT[m] ?? m).replace(/\s+/g, ' ').trim();
const text = (s: string): string => decodeBasic(s.replace(/<[^>]+>/g, ''));

export const leagueUrl = (league: string): string => `https://www.betexplorer.com/football/${league}/`;
export const resultsUrl = (league: string): string => `https://www.betexplorer.com/football/${league}/results/`;
export const standingsPageUrl = (league: string): string => `https://www.betexplorer.com/football/${league}/standings/`;

/** Liigasivulta: kauden vaiheen ts-tunniste taulukon ajax-hakua varten. */
export function standingsTs(leagueHtml: string): string | null {
  return leagueHtml.match(/standings\/\?table=table&(?:amp;)?table_sub=\w+&(?:amp;)?ts=([A-Za-z0-9]+)/)?.[1] ?? null;
}

export function standingsAjaxUrl(league: string, kind: TableKind, ts: string): string {
  return `${leagueUrl(league)}standings/?table=table&table_sub=${kind}&ts=${ts}&dcheck=0&as-ajax=1&l=en`;
}

export function parseStandings(html: string): StandingRow[] {
  const out: StandingRow[] = [];
  const re = /<tr class="[^"]*glib-participant[^"]*"[^>]*>(.*?)<\/tr>/gs;
  for (const m of html.matchAll(re)) {
    const tr = m[1]!;
    const name = tr.match(/team_name_span">(.*?)<\/span>/s)?.[1];
    const num = (c: string) => Number(tr.match(new RegExp(`col_${c}[^>]*>(?:<a[^>]*>)?(\\d+)\\.?<`))?.[1]);
    const goals = tr.match(/col_goals">(\d+):(\d+)</);
    const row: StandingRow = {
      name: name ? text(name) : '',
      rank: num('rank'),
      played: num('matches_played'),
      w: num('wins_regular'),
      d: num('draws'),
      l: num('losses_regular'),
      gf: Number(goals?.[1]),
      ga: Number(goals?.[2]),
      pts: num('points'),
    };
    if (row.name && Object.values(row).every((v) => typeof v === 'string' || Number.isFinite(v))) out.push(row);
  }
  return out;
}

export interface ResultRow {
  round: number | null;
  /** yyyy-mm-dd */
  date: string;
  home: string;
  away: string;
  hg: number;
  ag: number;
  url: string;
}

/** Kauden alkuvuosi: heinäkuusta alkaen kuluva vuosi, muuten edellinen. */
export const seasonStartYear = (now: Date): number => (now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1);

/** Liigan tulossivu: koko kauden ottelut kierroksittain. Päivämäärä on muodossa dd.mm. → vuosi päätellään kaudesta. */
export function parseResults(html: string, startYear: number): ResultRow[] {
  const out: ResultRow[] = [];
  let round: number | null = null;
  for (const m of html.matchAll(/<tr>(.*?)<\/tr>/gs)) {
    const tr = m[1]!;
    const head = tr.match(/<th class="h-text-left"[^>]*>(\d+)\. Round<\/th>/);
    if (head) {
      round = Number(head[1]);
      continue;
    }
    const a = tr.match(/<a [^>]*href="(\/football\/[^"]+)"[^>]*class="in-match">(.*?)<\/a>/s);
    const score = tr.match(/<td class="h-text-center"[^>]*><a [^>]*>(\d+):(\d+)<\/a>/);
    const dt = tr.match(/<td class="h-text-right[^"]*">(\d{2})\.(\d{2})\.<\/td>/);
    if (!a || !score || score[1] == null || !dt) continue;
    const names = [...a[2]!.matchAll(/<span>(.*?)<\/span>/gs)].map((x) => text(x[1]!));
    if (names.length < 2) continue;
    const month = Number(dt[2]);
    const year = month >= 7 ? startYear : startYear + 1;
    out.push({
      round,
      date: `${year}-${dt[2]}-${dt[1]}`,
      home: names[0]!,
      away: names[1]!,
      hg: Number(score[1]),
      ag: Number(score[2]),
      url: `https://www.betexplorer.com${a[1]}`,
    });
  }
  return out;
}
