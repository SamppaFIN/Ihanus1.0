// Ajastettu päivitys: katsoo jokaisen avoimen kierroksen tietojen iän, päättää politiikan (src/pipeline/refresh-policy.ts)
// mukaan mitä haetaan ja ajaa vain ne haut. Ajetaan tiheästi (30 min); useimmat ajot eivät tee mitään.
//
// Käyttö: npm run refresh [-- --dry] [-- --force] [-- --only absences,odds] [-- --now 2026-12-05T10:00:00Z]

import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import type { Coupon } from '../engine/types.js';
import { JOBS, JOB_FI, ageHours, agoFi, planRefresh, type Job, type Plan, type RoundState } from '../pipeline/refresh-policy.js';

const root = new URL('../../', import.meta.url).pathname;
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const flag = (name: string) => process.argv.includes(`--${name}`);

const readJson = <T>(p: string): T | null => {
  try {
    return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as T) : null;
  } catch {
    return null;
  }
};

/** Kierrokset joiden ei pidä enää päivittyä (ei tuloksetonta ottelua) tai jotka ovat liian vanhoja. */
function loadRounds(nowMs: number): RoundState[] {
  const dir = join(root, 'data/coupons');
  const today = new Date(nowMs).toISOString().slice(0, 10);
  const out: RoundState[] = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const id = f.replace(/\.json$/, '');
    const c = readJson<Coupon>(join(dir, f))!;
    const open = c.matches.some((m) => !m.result);
    if (!open) continue;
    // Sulkeutumisaika: kuponki tietää sen; muuten arvio päivän iltapäivästä (Suomen aika ≈ UTC+2)
    const closes = c.closesAt ? Date.parse(c.closesAt) : Date.parse(`${c.date}T13:00:00Z`);
    const hoursToClose = (closes - nowMs) / 3_600_000;
    // ei kierroksia joiden päivästä on yli viikko ja joilla ei ole tulosta (rikkinäinen vanha kuponki)
    if (c.date < new Date(nowMs - 7 * 86_400_000).toISOString().slice(0, 10) && c.date < today) continue;

    const crowdLines = existsSync(join(root, 'data/crowd-history', `${id}.jsonl`)) ? readFileSync(join(root, 'data/crowd-history', `${id}.jsonl`), 'utf8').split('\n').filter(Boolean) : [];
    let crowdT: string | null = null;
    try {
      crowdT = crowdLines.length ? ((JSON.parse(crowdLines[crowdLines.length - 1]!) as { t?: string }).t ?? null) : null;
    } catch {
      /* ignore */
    }
    const odds = readJson<{ fetchedAt?: string }>(join(root, 'data/odds', f));
    const ins = readJson<{ fetchedAt?: string; updated?: { tables?: string; absences?: string | null } }>(join(root, 'data/insights', f));
    const sheet = readJson<{ generated?: boolean; generatedAt?: string }>(join(root, 'data/sheets', f));
    const hockey = /(?<!\p{L})liiga-vakio/iu.test(c.label);
    const hasOdds = !!odds || hockey; // sarja tunnetaan kerroinaineistosta (tai lätkäsäännöstä)
    out.push({
      id,
      hoursToClose,
      open,
      ages: {
        crowd: ageHours(crowdT, nowMs),
        odds: ageHours(odds?.fetchedAt, nowMs),
        // vanhassa muodossa ei ollut osakohtaisia aikoja: fetchedAt koski molempia
        tables: ageHours(ins?.updated?.tables ?? (ins && !ins.updated ? ins.fetchedAt : undefined), nowMs),
        absences: ageHours(ins?.updated ? ins.updated.absences : ins?.fetchedAt, nowMs),
        sheet: ageHours(sheet?.generatedAt, nowMs),
      },
      can: {
        crowd: true,
        // kertoimia ei haeta lätkälle (BetExplorer-päiväsivu on jalkapalloa) eikä suljetulle kierrokselle
        odds: !hockey,
        tables: hasOdds,
        // poissaololähde on vain jalkapallolle: kun poissaoloja ei ole koskaan saatu, ikä on null → ei jahdata turhaan
        absences: hasOdds && !hockey && !!ins,
        // vain automaattisesti generoitua taulukkoa päivitetään; käsin tehtyä ei kosketa
        sheet: hasOdds && !hockey && (!sheet || sheet.generated === true) && !!ins,
      },
    });
  }
  return out;
}

function run(cmd: string, args: string[]): boolean {
  console.log(`\n$ ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', env: process.env });
  const ok = r.status === 0 || (r.status === 3 && args.includes('scrape:percent'));
  if (!ok) console.log(`::warning::${args.join(' ')} päättyi koodiin ${r.status}`);
  return ok;
}

function main() {
  const nowMs = arg('now') ? Date.parse(arg('now')!) : Date.now();
  const only = arg('only')?.split(',').map((x) => x.trim()).filter((x): x is Job => (JOBS as readonly string[]).includes(x));
  const rounds = loadRounds(nowMs);
  const plan = planRefresh(rounds, { force: flag('force'), only });

  const lines: string[] = [];
  lines.push(`Päivityssuunnitelma ${new Date(nowMs).toISOString()}`);
  for (const r of rounds) {
    const mine = plan.filter((p) => p.id === r.id);
    lines.push(`- ${r.id} (sulkeutumiseen ${r.hoursToClose === null ? '?' : r.hoursToClose.toFixed(1)} h): ` + JOBS.map((j) => `${j} ${agoFi(r.ages[j])}`).join(', '));
    for (const p of mine) lines.push(`    → ${JOB_FI[p.job]}: ${p.why}`);
  }
  if (!rounds.length) lines.push('Ei avoimia kierroksia.');
  if (!plan.length) lines.push('Ei haettavaa tällä ajolla.');
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, '```\n' + lines.join('\n') + '\n```\n');
  if (flag('dry') || !plan.length) return;

  const has = (j: Job) => plan.some((p) => p.job === j);
  const ids = (j: Job) => [...new Set(plan.filter((p: Plan) => p.job === j).map((p) => p.id))];
  let failed = 0;
  const step = (ok: boolean) => {
    if (!ok) failed++;
  };

  // Järjestys: kuponki (peliprosentit) → kertoimet (sarja ja joukkueet) → taulukot → poissaolot → mallitaulukko
  if (has('crowd')) step(run('npm', ['run', '--silent', 'scrape:percent']));
  if (has('odds')) step(run('npm', ['run', '--silent', 'scrape:odds']));
  for (const id of ids('tables')) step(run('npm', ['run', '--silent', 'scrape:insights', '--', '--id', id, '--only', 'tables']));
  for (const id of ids('absences').filter((i) => !ids('tables').includes(i))) step(run('npm', ['run', '--silent', 'scrape:insights', '--', '--id', id, '--only', 'absences']));
  for (const id of ids('sheet')) step(run('npm', ['run', '--silent', 'make:sheet', '--', '--id', id, '--force']));
  console.log(`\nValmis: ${plan.length} hakua, ${failed} epäonnistui.`);
}

main();
