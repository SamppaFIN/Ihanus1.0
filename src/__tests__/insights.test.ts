import { describe, expect, it } from 'vitest';
import { parseResults, parseStandings, standingsTs } from '../scrape/be-standings.js';
import { buildTeamInsight, classify, rankTeams, teamLines, type LeagueTables } from '../pipeline/insights.js';
import { parseFplAbsences, positionFromCodes } from '../scrape/absences.js';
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
