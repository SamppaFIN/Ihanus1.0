import { describe, expect, it } from 'vitest';
import { ageHours, agoFi, maxAgeHours, planRefresh, type Job, type RoundState } from '../pipeline/refresh-policy.js';
import { mergeFirstSeen } from '../tools/scrape-insights.js';
import type { Absence } from '../scrape/absences.js';

const round = (over: Partial<RoundState> = {}): RoundState => ({
  id: 'r1',
  hoursToClose: 30,
  open: true,
  ages: { crowd: 0, odds: 0, tables: 0, absences: 0, sheet: 0 },
  can: { crowd: true, odds: true, tables: true, absences: true, sheet: true },
  ...over,
});
const jobs = (r: RoundState, opts = {}) => planRefresh([r], opts).map((p) => p.job);

describe('päivityspolitiikka: enimmäisikä lyhenee sulkeutumista kohti', () => {
  it('poissaolot: 24 → 8 → 3 → 1 → 0,5 h', () => {
    expect([100, 48, 12, 3, 0.5].map((h) => maxAgeHours('absences', h))).toEqual([24, 8, 3, 1, 0.5]);
  });
  it('jokaisen työn enimmäisikä on aina pienenevä (tai sama) kun sulkeutuminen lähestyy', () => {
    for (const job of ['crowd', 'odds', 'tables', 'absences', 'sheet'] as Job[]) {
      let prev = Infinity;
      for (const h of [200, 80, 30, 10, 3, 0.5]) {
        const a = maxAgeHours(job, h);
        expect(a).toBeLessThanOrEqual(prev);
        prev = a;
      }
    }
  });
});

describe('planRefresh', () => {
  it('tuore data → ei mitään', () => {
    expect(jobs(round())).toEqual([]);
  });
  it('vain vanhentunut osa haetaan', () => {
    // 3 h sulkeutumiseen: poissaolojen raja 1 h, taulukoiden 6 h, kerroin 1,5 h
    const r = round({ hoursToClose: 3, ages: { crowd: 0.2, odds: 0.5, tables: 2, absences: 1.2, sheet: 1 } });
    expect(jobs(r)).toEqual(['absences']);
  });
  it('ajastuksen jitteri: 85 % rajasta riittää (myöhästynyt/etuajassa oleva ajo ei hukkaa vuoroa)', () => {
    const r = round({ hoursToClose: 3, ages: { crowd: 0, odds: 0, tables: 0, absences: 0.9, sheet: 0 } });
    expect(jobs(r)).toEqual(['absences']);
    expect(jobs(round({ hoursToClose: 3, ages: { crowd: 0, odds: 0, tables: 0, absences: 0.8, sheet: 0 } }))).toEqual([]);
  });
  it('ei koskaan haettu → heti', () => {
    const r = round({ ages: { crowd: 0, odds: 0, tables: null, absences: null, sheet: 0 } });
    expect(jobs(r)).toEqual(['tables', 'absences']);
  });
  it('työ jota ei voi tehdä (ei lähdettä) jätetään väliin', () => {
    const r = round({ ages: { crowd: 100, odds: 100, tables: 100, absences: 100, sheet: 100 }, can: { crowd: true, odds: false, tables: true, absences: false, sheet: false } });
    expect(jobs(r)).toEqual(['crowd', 'tables']);
  });
  it('suljettu kierros: vain tulosten poiminta ja vain 72 h ajan', () => {
    const old = { crowd: 5, odds: 99, tables: 99, absences: 99, sheet: 99 };
    expect(jobs(round({ hoursToClose: -2, ages: old }))).toEqual(['crowd']);
    expect(jobs(round({ hoursToClose: -2, ages: { ...old, crowd: 1 } }))).toEqual([]);
    expect(jobs(round({ hoursToClose: -100, ages: old }))).toEqual([]);
  });
  it('--force hakee kaiken, --only rajaa', () => {
    expect(jobs(round(), { force: true })).toHaveLength(5);
    expect(jobs(round(), { force: true, only: ['absences'] })).toEqual(['absences']);
  });
  it('tuntematon sulkeutumisaika käsitellään kuin 24 h', () => {
    const r = round({ hoursToClose: null, ages: { crowd: 0, odds: 0, tables: 0, absences: 7, sheet: 0 } });
    expect(jobs(r)).toEqual(['absences']); // 24 h → raja 8 h, 7 ≥ 6,8
  });
  it('kierros jolla ei ole avoimia otteluita ohitetaan', () => {
    expect(jobs(round({ open: false, ages: { crowd: null, odds: null, tables: null, absences: null, sheet: null } }))).toEqual([]);
  });
});

describe('ajan muotoilu', () => {
  it('ageHours / agoFi', () => {
    const now = Date.parse('2026-12-04T12:00:00Z');
    expect(ageHours('2026-12-04T09:30:00Z', now)).toBeCloseTo(2.5);
    expect(ageHours(null, now)).toBeNull();
    expect(agoFi(0.2)).toBe('12 min sitten');
    expect(agoFi(5.4)).toBe('5 h sitten');
    expect(agoFi(72)).toBe('3 vrk sitten');
    expect(agoFi(null)).toBe('ei koskaan');
  });
});

describe('mergeFirstSeen: uusien poissaolojen tunnistus', () => {
  const a = (player: string, firstSeen?: string | null): Absence => ({ player, position: 'Puolustaja', kind: 'injury', reason: 'Polvi', since: null, returns: null, chance: null, importance: 5, key: [], source: 'FotMob', ...(firstSeen !== undefined ? { firstSeen } : {}) }) as Absence;
  const now = '2026-12-04T10:00:00.000Z';
  it('ensimmäinen haku: ei tiedetä milloin ilmestyi → null (ei "uusi")', () => {
    expect(mergeFirstSeen([a('X')], undefined, now)![0]!.firstSeen).toBeNull();
  });
  it('myöhempi haku: uusi pelaaja saa aikaleiman, vanha säilyttää omansa', () => {
    const prev = [a('X', '2026-12-01T08:00:00.000Z'), a('Y', null)];
    const r = mergeFirstSeen([a('X'), a('Y'), a('Z')], prev, now)!;
    expect(r.map((x) => x.firstSeen)).toEqual(['2026-12-01T08:00:00.000Z', null, now]);
  });
  it('haku epäonnistui (null) → null', () => {
    expect(mergeFirstSeen(null, [a('X')], now)).toBeNull();
  });
});
