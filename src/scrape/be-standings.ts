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

/** Liigan avain: jalkapallossa "england/premier-league" (oletus), muissa lajeissa lajin etuliite ("hockey/finland/liiga"). */
export const SPORT_PREFIXES = ['hockey/'];
const bePath = (league: string): string => (SPORT_PREFIXES.some((p) => league.startsWith(p)) ? league : `football/${league}`);
export const leagueUrl = (league: string): string => `https://www.betexplorer.com/${bePath(league)}/`;
export const resultsUrl = (league: string): string => `https://www.betexplorer.com/${bePath(league)}/results/`;
export const standingsPageUrl = (league: string): string => `https://www.betexplorer.com/${bePath(league)}/standings/`;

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
      // jääkiekossa ei ole tasapelisaraketta: jatkoaikavoitot + jatkoaikatappiot = tasapelit varsinaisella peliajalla
      d: Number.isFinite(num('draws')) ? num('draws') : num('wins_ot') + num('losses_ot'),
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
  /** ratkesi jatkoajalla tai rangaistuslaukauksilla (AET/PEN) → varsinaisella peliajalla tasan */
  ot: boolean;
  url: string;
}

/** Kauden alkuvuosi: heinäkuusta alkaen kuluva vuosi, muuten edellinen. */
export const seasonStartYear = (now: Date): number => (now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1);

/** Liigan tulossivu: koko kauden ottelut kierroksittain. Päivämäärä on muodossa dd.mm. → vuosi päätellään kaudesta. */
export function parseResults(html: string, startYear: number, now: Date = new Date()): ResultRow[] {
  const out: ResultRow[] = [];
  let round: number | null = null;
  for (const m of html.matchAll(/<tr>(.*?)<\/tr>/gs)) {
    const tr = m[1]!;
    const head = tr.match(/<th class="h-text-left"[^>]*>(\d+)\. Round<\/th>/);
    if (head) {
      round = Number(head[1]);
      continue;
    }
    const a = tr.match(/<a [^>]*href="(\/(?:football|hockey)\/[^"]+)"[^>]*class="in-match">(.*?)<\/a>/s);
    const score = tr.match(/<td class="h-text-center"[^>]*><a [^>]*>(\d+):(\d+)(?:\s*<span[^>]*>([^<]*)<\/span>)?<\/a>/);
    const dt = tr.match(/<td class="h-text-right[^"]*">\s*(?:(\d{2})\.(\d{2})\.|(Today|Yesterday))\s*<\/td>/);
    if (!a || !score || score[1] == null || !dt) continue;
    let date: string;
    if (dt[3]) {
      // "Today"/"Yesterday" — suhteessa hakuhetkeen
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (dt[3] === 'Yesterday' ? 1 : 0)));
      date = d.toISOString().slice(0, 10);
    } else {
      date = `${Number(dt[2]) >= 7 ? startYear : startYear + 1}-${dt[2]}-${dt[1]}`;
    }
    const names = [...a[2]!.matchAll(/<span>(.*?)<\/span>/gs)].map((x) => text(x[1]!));
    if (names.length < 2) continue;
    out.push({
      round,
      date,
      home: names[0]!,
      away: names[1]!,
      hg: Number(score[1]),
      ag: Number(score[2]),
      ot: /^(AET|AfP|PEN|OT|SO)/i.test(score[3] ?? ''),
      url: `https://www.betexplorer.com${a[1]}`,
    });
  }
  return out;
}
