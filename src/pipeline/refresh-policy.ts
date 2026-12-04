// Päivityspolitiikka: mitä dataa haetaan uudelleen ja kuinka usein, riippuen siitä kuinka lähellä kierroksen
// sulkeutuminen on. Puhdas funktio (ei verkkoa, ei levyä) → testattavissa. Ajastus (cron) vain kutsuu runneria
// riittävän tiheästi; tämä päättää mitä ajolla oikeasti tehdään, joten myöhästynyt tai pois jäänyt ajo ei
// sotke rytmiä: seuraava ajo huomaa että tieto on liian vanhaa ja hakee sen.

export type Job = 'crowd' | 'odds' | 'tables' | 'absences' | 'sheet';

export const JOBS: readonly Job[] = ['crowd', 'odds', 'tables', 'absences', 'sheet'];

export const JOB_FI: Record<Job, string> = {
  crowd: 'Peliprosentit (pelaajien rivit)',
  odds: 'Kertoimet',
  tables: 'Sarjataulukot ja tulokset',
  absences: 'Loukkaantumiset ja poissaolot',
  sheet: 'Tilastomallin taulukko',
};

/** Rajat tunteina sulkeutumiseen: [yli h, enintään ikä h]; ensimmäinen osuva rivi voittaa. */
type Tier = readonly [overHours: number, maxAgeHours: number];

const TIERS: Record<Job, readonly Tier[]> = {
  // Peliprosentit liikkuvat eniten viimeisinä tunteina → tihein rytmi lopussa
  crowd: [[72, 12], [24, 6], [6, 2], [1, 1], [-Infinity, 0.5]],
  // Kertoimet: päiväsivu, kevyt haku
  odds: [[72, 24], [24, 12], [6, 4], [1, 1.5], [-Infinity, 0.5]],
  // Taulukot muuttuvat vain kun ottelu päättyy → harvemmin
  tables: [[72, 24], [24, 12], [6, 6], [-Infinity, 3]],
  // Loukkaantumiset: tärkein tuoreus juuri ennen sulkeutumista (kokoonpanouutiset ~1–3 h ennen)
  absences: [[72, 24], [24, 8], [6, 3], [1, 1], [-Infinity, 0.5]],
  sheet: [[72, 24], [-Infinity, 12]],
};

/** Selaimelle: sama taulukko JSON-muodossa ([yli h, enimmäisikä h]; -Infinity → -1e9), jotta käyttöliittymä arvioi tuoreuden samoilla rajoilla. */
export function tiersForWeb(): Record<Job, Array<[number, number]>> {
  const out = {} as Record<Job, Array<[number, number]>>;
  for (const j of JOBS) out[j] = TIERS[j].map(([o, a]) => [Number.isFinite(o) ? o : -1e9, a]);
  return out;
}

/** Hae sallittu enimmäisikä (h) kun sulkeutumiseen on `hoursToClose` tuntia. */
export function maxAgeHours(job: Job, hoursToClose: number): number {
  for (const [over, age] of TIERS[job]) if (hoursToClose > over) return age;
  return TIERS[job][TIERS[job].length - 1]![1];
}

/** Kuinka suuri osa enimmäisiästä riittää laukaisemaan haun (ajastuksen jitterin varalta). */
export const DUE_FRACTION = 0.85;

export interface RoundState {
  id: string;
  /** Tunteja sulkeutumiseen; null jos tuntematon; ≤ 0 = suljettu */
  hoursToClose: number | null;
  /** Onko kierroksella vielä ottelu ilman lopputulosta */
  open: boolean;
  /** Tuntia viimeisestä onnistuneesta haustasta; null = ei koskaan */
  ages: Record<Job, number | null>;
  /** Mitä työtä tälle kierrokselle ylipäätään voidaan tehdä (lähde tunnetaan) */
  can: Record<Job, boolean>;
}

export interface Plan {
  id: string;
  job: Job;
  /** Miksi: "ikä 5.2 h > 3 h" tai "ei koskaan haettu" */
  why: string;
}

/** Suljetun kierroksen tulokset: peliprosentti-haku poimii tulokset Teksti-TV:stä, joten jatketaan harvakseltaan. */
const CLOSED_RESULTS_AGE_H = 3;
/** Kuinka kauan sulkeutumisen jälkeen tuloksia vielä haetaan */
const CLOSED_RESULTS_WINDOW_H = 72;

export function planRefresh(rounds: readonly RoundState[], opts: { force?: boolean; only?: readonly Job[] } = {}): Plan[] {
  const out: Plan[] = [];
  for (const r of rounds) {
    if (!r.open) continue;
    const h = r.hoursToClose ?? 24;
    for (const job of JOBS) {
      if (opts.only && !opts.only.includes(job)) continue;
      if (!r.can[job]) continue;
      if (h <= 0) {
        // suljettu: vain tulosten poiminta (crowd-haku) rajoitetun ajan
        if (job !== 'crowd' || h < -CLOSED_RESULTS_WINDOW_H) continue;
        const age = r.ages.crowd;
        if (opts.force || age === null || age >= CLOSED_RESULTS_AGE_H * DUE_FRACTION) out.push({ id: r.id, job, why: age === null ? 'tuloksia ei haettu' : `tulosten haku, ikä ${age.toFixed(1)} h` });
        continue;
      }
      const age = r.ages[job];
      const max = maxAgeHours(job, h);
      if (opts.force) out.push({ id: r.id, job, why: 'pakotettu' });
      else if (age === null) out.push({ id: r.id, job, why: 'ei koskaan haettu' });
      else if (age >= max * DUE_FRACTION) out.push({ id: r.id, job, why: `ikä ${age.toFixed(1)} h ≥ ${max} h (sulkeutumiseen ${h.toFixed(1)} h)` });
    }
  }
  return out;
}

/** Tuntia `from`-ajasta `now`-ajankohtaan; null jos aikaa ei ole. */
export function ageHours(from: string | null | undefined, now: number): number | null {
  if (!from) return null;
  const t = Date.parse(from);
  return Number.isFinite(t) ? Math.max(0, (now - t) / 3_600_000) : null;
}

/** "5 h sitten" / "12 min sitten" / "3 vrk sitten" */
export function agoFi(hours: number | null): string {
  if (hours === null) return 'ei koskaan';
  if (hours < 1 / 60) return 'juuri nyt';
  if (hours < 1) return `${Math.round(hours * 60)} min sitten`;
  if (hours < 48) return `${Math.round(hours)} h sitten`;
  return `${Math.round(hours / 24)} vrk sitten`;
}
