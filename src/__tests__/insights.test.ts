import { describe, expect, it } from 'vitest';
import { parseResults, parseStandings, standingsTs } from '../scrape/be-standings.js';
import { buildHistory, buildTeamInsight, classify, rankTeams, teamLines, type LeagueTables } from '../pipeline/insights.js';
import { mergeAbsenceLists, parseFplAbsences, parseTransfermarkt, positionFromCodes, sameName, tmAbsences, type Absence } from '../scrape/absences.js';
import type { ResultRow, StandingRow } from '../scrape/be-standings.js';

const resultsHtml = `<table class="table-main"><tr><th class="h-text-left" colspan="2">18. Round</th><th>1</th></tr>
<tr><td class="h-text-left"><a data-test="1" href="/football/england/championship/swansea-cardiff/2XHTc4Oq/" class="in-match"><span><strong>Swansea</strong></span> - <span>Cardiff</span></a></td><td class="h-text-center"><a href="/football/england/championship/swansea-cardiff/2XHTc4Oq/">3:0</a></td><td class="table-main__odds" data-odd="2.18"></td><td class="h-text-right h-text-no-wrap">29.11.</td></tr>
<tr><td class="h-text-left"><a data-test="2" href="/football/england/championship/birmingham-bolton/QiOzs4iS/" class="in-match"><span>Birmingham</span> - <span><strong>Bolton</strong></span></a></td><td class="h-text-center"><a href="/football/england/championship/birmingham-bolton/QiOzs4iS/">2:4</a></td><td class="h-text-right h-text-no-wrap">28.11.</td></tr>
<tr><td class="h-text-left"><a data-test="3" href="/football/england/championship/a-b/xx/" class="in-match"><span>A</span> - <span>B</span></a></td><td class="h-text-center">postponed</td><td class="h-text-right h-text-no-wrap">27.11.</td></tr>
<tr><th class="h-text-left" colspan="2">1. Round</th></tr>
<tr><td class="h-text-left"><a data-test="4" href="/football/england/championship/wolves-blackburn/dQVxcCm3/" class="in-match"><span>Wolves</span> - <span>Blackburn</span></a></td><td class="h-text-center"><a href="/football/england/championship/wolves-blackburn/dQVxcCm3/">2:2</a></td><td class="h-text-right h-text-no-wrap">14.08.</td></tr></table>`;

const standingsHtml = `<table><tr class="table-main__tr glib-participant-x">
<td class="rank col_rank no q4" title="Promotion">6.</td><td class="participant_name col_participant_name col_name"><span class="team_name_span"><a onclick="x">Southampton</a></span></td>
<td class="matches_played col_matches_played">18</td><td class="wins_regular col_wins_regular">10</td><td class="draws col_draws">5</td><td class="losses_regular col_losses_regular">3</td>
<td class="goals col_goals">34:16</td><td class="points col_points"><a class="link-inactive" title="-4 points (Federation decision)">31</a></td><td class="form col_form"></td></tr></table>`;

describe('BetExplorer-parserit', () => {
  it('tulokset: kierros, päivä, vuosi kaudesta, pelaamattomat ohitetaan', () => {
    const r = parseResults(resultsHtml, 2026);
    expect(r).toHaveLength(3);
    expect(r[0]).toMatchObject({ round: 18, date: '2026-11-29', home: 'Swansea', away: 'Cardiff', hg: 3, ag: 0 });
    expect(r[1]).toMatchObject({ home: 'Birmingham', away: 'Bolton', hg: 2, ag: 4 });
    expect(r[2]).toMatchObject({ round: 1, date: '2026-08-14' });
  });
  it('kausi jatkuu tammikuuhun: kuukaudet 1–6 kuuluvat seuraavaan vuoteen', () => {
    expect(parseResults(resultsHtml.replace('29.11.', '05.02.'), 2026)[0]!.date).toBe('2027-02-05');
  });
  it('tulokset: "Yesterday"/"Today" ja jatkoaikamerkintä (AET) luetaan', () => {
    const html = `<table><tr><td class="h-text-left"><a href="/hockey/finland/liiga/a-b/x1/" class="in-match"><span>Assat</span> - <span>JYP</span></a></td><td class="h-text-center"><a href="/hockey/finland/liiga/a-b/x1/">2:3 <span title="After Extra Time">AET</span></a></td><td class="h-text-right h-text-no-wrap">Yesterday</td></tr>
<tr><td class="h-text-left"><a href="/hockey/finland/liiga/c-d/x2/" class="in-match"><span>Lukko</span> - <span>Ilves</span></a></td><td class="h-text-center"><a href="/hockey/finland/liiga/c-d/x2/">4:1</a></td><td class="h-text-right h-text-no-wrap">Today</td></tr></table>`;
    const r = parseResults(html, 2026, new Date('2026-12-03T09:00:00Z'));
    expect(r[0]).toMatchObject({ date: '2026-12-02', hg: 2, ag: 3, ot: true });
    expect(r[1]).toMatchObject({ date: '2026-12-03', hg: 4, ag: 1, ot: false });
  });
  it('jääkiekon taulukko: ei tasapelisaraketta → jatkoaikavoitot + -tappiot', () => {
    const html = `<table><tr class="x glib-participant-y"><td class="rank col_rank">1.</td><td class="col_name"><span class="team_name_span"><a>Lukko</a></span></td><td class="matches_played col_matches_played">27</td><td class="wins_regular col_wins_regular">18</td><td class="wins_ot col_wins_ot">3</td><td class="losses_ot col_losses_ot">1</td><td class="losses_regular col_losses_regular">5</td><td class="goals col_goals">86:55</td><td class="points col_points">61</td></tr></table>`;
    expect(parseStandings(html)[0]).toMatchObject({ name: 'Lukko', w: 18, d: 4, l: 5, gf: 86, ga: 55, pts: 61 });
  });
  it('sarjataulukko: pistevähennyslinkki ei estä rivin lukua', () => {
    const [row] = parseStandings(standingsHtml);
    expect(row).toEqual({ name: 'Southampton', rank: 6, played: 18, w: 10, d: 5, l: 3, gf: 34, ga: 16, pts: 31 });
  });
  it('ts-tunniste luetaan liigasivulta', () => {
    expect(standingsTs('<a href="/x/standings/?table=table&table_sub=overall&ts=AbC123&dcheck=0">')).toBe('AbC123');
    expect(standingsTs('ei mitään')).toBeNull();
  });
});

describe('luokitus ja ennustettavuus', () => {
  it('odotettu / yllätys vastustajan sijan mukaan', () => {
    expect(classify('V', 5, 10)).toBe('expected_win');
    expect(classify('V', 10, 5)).toBe('upset_win');
    expect(classify('H', 10, 5)).toBe('expected_loss');
    expect(classify('H', 5, 10)).toBe('upset_loss');
    expect(classify('T', 5, 10)).toBe('draw_weaker');
    expect(classify('T', 10, 5)).toBe('draw_stronger');
  });

  const tb = (names: string[]): StandingRow[] => names.map((name, i) => ({ name, rank: i + 1, played: 10, w: 5, d: 3, l: 2, gf: 15 - i, ga: 8 + i, pts: 18 - i }));
  const t: LeagueTables = { overall: tb(['A', 'B', 'C', 'D']), home: tb(['B', 'A', 'C', 'D']), away: tb(['A', 'C', 'B', 'D']) };
  const g = (date: string, home: string, away: string, hg: number, ag: number, ot = false): ResultRow => ({ round: null, date, home, away, hg, ag, ot, url: '' });
  // C (3. sija): voittaa D:n (odotettu), häviää A:lle (odotettu), voittaa B:n (yllätys), häviää D:lle (yllätys), tasapeli D:n kanssa
  const results = [g('2026-11-05', 'C', 'D', 1, 1), g('2026-11-04', 'D', 'C', 2, 1), g('2026-11-03', 'C', 'B', 2, 0), g('2026-11-02', 'A', 'C', 3, 0), g('2026-11-01', 'C', 'D', 2, 0)];

  it('joukkueen rivit uusin ensin, oikea K/V ja vastustajan paikkasija', () => {
    const lines = teamLines('C', results, t);
    expect(lines.map((l) => l.date)).toEqual(['2026-11-05', '2026-11-04', '2026-11-03', '2026-11-02', '2026-11-01']);
    expect(lines[0]).toMatchObject({ venue: 'K', opp: 'D', res: 'T', cls: 'draw_weaker', oppPos: 4, oppVenue: 'V' });
    expect(lines[1]).toMatchObject({ venue: 'V', gf: 1, ga: 2, res: 'H', cls: 'upset_loss', oppVenue: 'K' });
    // C kotona B:tä vastaan → verrataan B:n vierastaulukon sijaan (2.) ja sen maaleihin
    expect(lines[2]).toMatchObject({ opp: 'B', oppVenue: 'V', oppVenuePos: 3, cls: 'upset_win' });
  });

  it('jatkoaikaottelu on tasapeli varsinaisella peliajalla (lätkä)', () => {
    const r = [g('2026-11-05', 'C', 'D', 3, 2, true), g('2026-11-04', 'A', 'C', 3, 2, true)];
    const lines = teamLines('C', r, t);
    expect(lines[0]).toMatchObject({ res: 'T', ot: true, gf: 3, ga: 2, cls: 'draw_weaker' });
    expect(lines[1]).toMatchObject({ res: 'T', ot: true, cls: 'draw_stronger' });
  });

  it('kuntopisteet, odotetut, yllätykset ja pisteet', () => {
    const ti = buildTeamInsight('C', 'home', results, t)!;
    expect(ti.pos).toBe(3);
    expect(ti.formPts).toBe(1 + 0 + 3 + 0 + 3);
    expect(ti.formMax).toBe(15);
    expect(ti.expected).toBe(2);
    expect(ti.surprises).toBe(2);
    expect(ti.drawsWeaker).toBe(1);
    expect(ti.predictability).toBe(2 - 2 - 1);
    // yllätykset 2 + molemmat yllätystyypit 1; sijaero B/D on alle 5
    expect(ti.volatility).toBe(3);
    expect(ti.venue).toMatchObject({ kind: 'home', pos: 3 });
    expect(ti.season.all).toMatchObject({ pos: 3, played: 10, pts: 16 });
    expect(ti.season.home).toMatchObject({ pos: 3 });
    // kauden yllätysottelut: B-voitto (kotona) ja D-tappio (vieraissa), uusin ensin
    expect(ti.upsets.map((l) => [l.date, l.opp, l.cls])).toEqual([['2026-11-04', 'D', 'upset_loss'], ['2026-11-03', 'B', 'upset_win']]);
  });

  it('järjestys: ennustettavin ensin, ailahtelevin ensin', () => {
    const rk = rankTeams('x', 'X', ['A', 'B', 'C', 'D'].map((n) => buildTeamInsight(n, 'home', results, t)!));
    expect(rk.predictable[0]!.name).not.toBe('C');
    expect(rk.volatile[0]!.name).toBe('C');
  });
});

describe('poissaolot', () => {
  it('FPL: pelipaikka, tärkeys pelatuista minuuteista, päivä, vain poissaolijat', () => {
    const boot = {
      teams: [{ id: 1, name: 'Arsenal', short_name: 'ARS' }],
      elements: [
        { web_name: 'Saka', team: 1, element_type: 3, status: 'i', news: 'Thigh injury - Expected back 20 Dec', news_added: '2026-10-21T10:00:00Z', chance_of_playing_next_round: 0, minutes: 900 },
        { web_name: 'Raya', team: 1, element_type: 1, status: 'a', news: '', news_added: null, chance_of_playing_next_round: null, minutes: 1800 },
        { web_name: 'Gabriel', team: 1, element_type: 2, status: 's', news: 'Suspended until 9 Dec', news_added: '2026-12-01T10:00:00Z', chance_of_playing_next_round: 0, minutes: 1800 },
      ],
    };
    const fx = Array.from({ length: 20 }, () => ({ finished: true, team_h: 1, team_a: 2 }));
    const a = parseFplAbsences(boot, fx).byTeam.get('Arsenal')!;
    expect(a.map((x) => x.player)).toEqual(['Gabriel', 'Saka']); // tärkein ensin
    expect(a[0]).toMatchObject({ position: 'puolustaja', kind: 'suspension', importance: 10, since: '2026-12-01' });
    expect(a[1]).toMatchObject({ position: 'keskikenttäpelaaja', kind: 'injury', importance: 5, returns: 'Expected back 20 Dec', chance: 0 });
  });
  it('FotMobin pelipaikkakoodit', () => {
    expect(positionFromCodes('CDM,CM')).toBe('puolustava keskikenttä');
    expect(positionFromCodes('GK')).toBe('maalivahti');
    expect(positionFromCodes(null)).toBeNull();
  });
});

const rr = (date: string, home: string, away: string, hg: number, ag: number, ot = false): ResultRow => ({ round: null, date, home, away, hg, ag, ot, url: '' });

describe('ottelupäivän sarjataulukko (buildHistory)', () => {
  // 1.8.: A 2–0 B, C 1–1 D;  8.8.: A 0–1 C, B 3–0 D
  const res = [rr('2026-08-08', 'B', 'D', 3, 0), rr('2026-08-08', 'A', 'C', 0, 1), rr('2026-08-01', 'C', 'D', 1, 1), rr('2026-08-01', 'A', 'B', 2, 0)];
  const h = buildHistory(res);

  it('päivän taulukko lasketaan ennen sen päivän otteluita', () => {
    const first = h('2026-08-01')!;
    expect([...first.overall.values()].every((r) => r.played === 0)).toBe(true);
    const second = h('2026-08-08')!;
    expect(second.overall.get('A')).toMatchObject({ rank: 1, played: 1, gf: 2, ga: 0 });
    // C ja D 1 p, maaliero 0, tehdyt 1 → nimi ratkaisee; B (−2) viimeinen
    expect(['C', 'D', 'B'].map((n) => second.overall.get(n)!.rank)).toEqual([2, 3, 4]);
  });
  it('koti- ja vierastaulukko erikseen', () => {
    const second = h('2026-08-08')!;
    expect(second.home.get('A')).toMatchObject({ rank: 1, played: 1 });
    expect(second.home.get('B')).toMatchObject({ played: 0 });
    expect(second.away.get('D')).toMatchObject({ rank: 1, played: 1 });
    expect(second.away.get('B')).toMatchObject({ rank: 4, played: 1, ga: 2 });
  });
  it('tuntematon päivä → null', () => {
    expect(h('2026-09-09')).toBeNull();
  });
  it('jääkiekko: jatkoaikavoitto 2 p, jatkoaikatappio 1 p', () => {
    const hk = buildHistory([rr('2026-10-02', 'C', 'D', 1, 0), rr('2026-10-01', 'A', 'B', 3, 2, true)], true);
    const s = hk('2026-10-02')!;
    expect(s.overall.get('A')!.rank).toBe(1);
    expect(s.overall.get('B')!.rank).toBe(2); // 1 p > 0 p
    expect(s.overall.get('C')!.rank).toBe(3);
  });
  it('viralliset pistevähennykset otetaan huomioon', () => {
    // A voitti B:n (3 p) mutta virallisessa taulukossa on −1 p (4 p vähennys) → A putoaa ilman pisteitä olevien C:n ja D:n taakse
    const official: StandingRow[] = [
      { name: 'A', rank: 4, played: 1, w: 1, d: 0, l: 0, gf: 1, ga: 0, pts: -1 },
      { name: 'B', rank: 3, played: 1, w: 0, d: 0, l: 1, gf: 0, ga: 1, pts: 0 },
    ];
    const res = [rr('2026-08-02', 'C', 'D', 0, 0), rr('2026-08-01', 'A', 'B', 1, 0)];
    expect(buildHistory(res)('2026-08-02')!.overall.get('A')!.rank).toBe(1);
    expect(buildHistory(res, false, official)('2026-08-02')!.overall.get('A')!.rank).toBe(4);
  });
});

describe('luonne ottelupäivän sijoilla', () => {
  const tbl = (names: string[]): StandingRow[] => names.map((name, i) => ({ name, rank: i + 1, played: 10, w: 5, d: 3, l: 2, gf: 15 - i, ga: 8 + i, pts: 18 - i }));
  const now: LeagueTables = { overall: tbl(['A', 'B', 'C', 'D']), home: tbl(['A', 'B', 'C', 'D']), away: tbl(['A', 'B', 'C', 'D']) };

  it('alkukauden ottelu (alle 4 pelattua) jää luokittelematta, myöhempi luokitellaan ottelupäivän sijalla', () => {
    // 5 kierrosta A–D vastaan eri pareilla, jotta kaikilla on ≥4 ottelua ennen viimeistä päivää
    const res: ResultRow[] = [];
    const teams = ['A', 'B', 'C', 'D'];
    let day = 1;
    for (let round = 0; round < 5; round++) {
      for (const [i, j] of [[0, 1], [2, 3]] as const) res.push(rr(`2026-09-${String(day).padStart(2, '0')}`, teams[(i + round) % 4]!, teams[(j + round) % 4]!, 1, 0));
      day++;
    }
    const lines = teamLines('A', res, now, buildHistory(res));
    expect(lines).toHaveLength(5);
    const oldest = lines[lines.length - 1]!;
    expect(oldest.cls).toBe('unrated');
    expect(lines[0]!.cls).not.toBe('unrated');
    expect(lines[0]!.ownPos).toBeGreaterThan(0);
    expect(lines[0]!.oppPos).toBeGreaterThan(0);
  });
  it('ilman historiaa vanha käytös säilyy (nykyiset sijat, ei unrated)', () => {
    const res = [rr('2026-11-01', 'C', 'D', 2, 0)];
    expect(teamLines('C', res, now)[0]!.cls).toBe('expected_win');
  });
  it('kauden luonne: ottelupäivän sijat tallentuvat, alkukauden ottelut eivät laske luokiteltuihin', () => {
    const res = [rr('2026-11-01', 'A', 'B', 1, 0)];
    const t = buildTeamInsight('A', 'home', res, now, { history: true });
    expect(t).not.toBeNull();
    expect(t!.seasonChar).toBeDefined();
    expect(t!.seasonChar!.rated).toBe(0); // 0 ottelua pelattu ennen ottelua → unrated
  });
});

describe('Transfermarkt ja usean lähteen poissaolot', () => {
  const tmHtml = `<table class="items"><tbody>
<tr class="odd"><td><table class="inline-table"><tr><td rowspan="2"><img></td><td class="hauptlink"><a title="Matheus Nunes" href="/matheus-nunes/profil/spieler/1">Matheus Nunes</a></td></tr><tr><td>Right-Back</td></tr></table></td><td class="zentriert"><a title="Manchester City" href="/manchester-city/startseite/verein/281"><img></a></td><td class="links">Hamstring injury</td><td class="zentriert">28/12/2026</td><td class="rechts">€45.00m</td></tr>
<tr class="even"><td><table class="inline-table"><tr><td rowspan="2"><img></td><td class="hauptlink"><a title="Rayan Cherki" href="/rayan-cherki/profil/spieler/2">Rayan Cherki</a></td></tr><tr><td>Attacking Midfield</td></tr></table></td><td class="zentriert"><a title="Manchester City" href="/manchester-city/startseite/verein/281"><img></a></td><td class="links">unknown injury</td><td class="zentriert"></td><td class="rechts">€50.00m</td></tr>
</tbody></table>`;

  it('Transfermarkt: pelaaja, paikka, vamma, paluupäivä ja linkki luetaan', () => {
    const rows = parseTransfermarkt(tmHtml);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ player: 'Matheus Nunes', position: 'Right-Back', club: 'Manchester City', injury: 'Hamstring injury', until: '2026-12-28', valueEur: 45_000_000 });
    expect(rows[0]!.url).toBe('https://www.transfermarkt.com/matheus-nunes/profil/spieler/1');
    expect(rows[1]!.until).toBeNull();
  });
  it('Transfermarkt: selaimen DOM (sisäkkäisessä taulukossa <tbody>) jäsentyy samoin', () => {
    const dom = tmHtml.replaceAll('<table class="inline-table">', '<table class="inline-table"><tbody>').replaceAll('</tr></table>', '</tr></tbody></table>');
    expect(dom).toContain('</tbody></table>');
    expect(parseTransfermarkt(dom)).toEqual(parseTransfermarkt(tmHtml));
  });
  it('Transfermarkt → poissaolo: pelipaikan lyhenne, lähde linkkeineen ja oma paluuarvio', () => {
    const m = tmAbsences(parseTransfermarkt(tmHtml)).get('Manchester City')!;
    expect(m[0]).toMatchObject({ player: 'Matheus Nunes', pos: 'OP', position: 'oikea puolustaja', source: 'Transfermarkt', ret: { Transfermarkt: '2026-12-28' } });
    expect(m[0]!.sources![0]!.url).toContain('transfermarkt.com');
    expect(m[1]!.pos).toBe('KK');
  });
  it('nimien täsmäytys: sukunimi ⊂ koko nimi, lyhenne ja aksentit; eri pelaajat eivät yhdisty', () => {
    expect(sameName('Hickey', 'Aaron Hickey')).toBe(true);
    expect(sameName('J.Timber', 'Jurriën Timber')).toBe(true);
    expect(sameName('Matheus Nunes', 'Nunes')).toBe(true);
    expect(sameName('Cherki', 'Rayan Cherki')).toBe(true);
    expect(sameName('Nunes', 'Gabriel Martinelli')).toBe(false);
    expect(sameName('X', 'Y')).toBe(false);
    expect(sameName('X', 'X')).toBe(true);
  });
  it('yhdistäminen: ensisijaisen lähteen tiedot pysyvät, lähteet ja paluuarviot kerätään, tarkin paikka voittaa', () => {
    const base = { kind: 'injury' as const, since: null, chance: null, importance: null, key: [], full: null, injury: null };
    const fpl: Absence = { ...base, player: 'Nunes', position: 'keskikenttäpelaaja', pos: 'KK', reason: 'Knee injury - Expected back 20 Dec', returns: 'Expected back 20 Dec', source: 'FPL', sources: [{ name: 'FPL', url: 'https://fantasy.premierleague.com/statistics' }], importance: 6, ret: { FPL: 'Expected back 20 Dec' } };
    const tm = tmAbsences(parseTransfermarkt(tmHtml)).get('Manchester City')![0]!;
    const out = mergeAbsenceLists([[fpl], [tm]]);
    expect(out).toHaveLength(1);
    const a = out[0]!;
    expect(a.source).toBe('FPL');
    expect(a.player).toBe('Matheus Nunes'); // pisin nimi
    expect(a.importance).toBe(6);
    expect(a.pos).toBe('OP'); // tarkka paikka (OP) voittaa epätarkan (KK ei ole "tiukka" mutta OP on)
    expect(a.sources!.map((x) => x.name)).toEqual(['FPL', 'Transfermarkt']);
    expect(a.ret).toEqual({ Transfermarkt: '2026-12-28', FPL: 'Expected back 20 Dec' });
    expect(a.injury).toBe('Hamstring injury');
  });
  it('yhdistäminen: eri pelaajat pysyvät erillään eikä syötettä muuteta', () => {
    const tm = tmAbsences(parseTransfermarkt(tmHtml)).get('Manchester City')!;
    const before = JSON.stringify(tm);
    expect(mergeAbsenceLists([tm, []])).toHaveLength(2);
    expect(JSON.stringify(tm)).toBe(before);
  });
});
