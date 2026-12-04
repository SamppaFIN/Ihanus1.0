// Selainpaketin sisääntulo: vie moottorin (ev.ts) selaimeen, jotta Silmäys-sivun vetolapun tunnusluvut
// (odotettu voitto, palautus, arvokerroin, osumatodennäköisyydet) lasketaan samalla tarkalla laskennalla
// kuin rivipolku palvelimella. Paketoidaan: npm run build:web → web/engine.js (testi varmistaa että se on ajan tasalla).

import { evaluate, popcount, rowsOf, type Selection } from '../engine/ev.js';
import type { EvConfig } from '../engine/prize.js';
import type { Triple } from '../engine/types.js';

export interface SlipEnv {
  p: Triple[];
  q: Triple[];
  /** Varovainen arvio (luottamus omaan arvioon puolitettu); null = ei saatavilla */
  pLow: Triple[] | null;
  cfg: EvConfig;
  /** Muiden rivien määrän kerroin varovaisessa arviossa */
  lowFactor: number;
}

export interface SlipStats {
  rows: number;
  costEur: number;
  evEur: number;
  roi: number;
  valueMultiple: number;
  pAtLeast: [number, number, number, number];
  roiLow: number | null;
  valueMultipleLow: number | null;
}

/** Suurin järjestelmä jonka tunnusluvut lasketaan selaimessa (tarkka haku kasvaa rivimäärän mukana) */
export const MAX_EVAL_ROWS = 50_000;

/** Merkkitaulukko ['1','X'] → bittimaski (bit0 = '1', bit1 = 'X', bit2 = '2') */
const SIGNS = ['1', 'X', '2'];
export const toMask = (signs: readonly string[]): number => signs.reduce((m, s) => m | (1 << SIGNS.indexOf(s)), 0);
export const toSelection = (state: ReadonlyArray<readonly string[]>): Selection => state.map(toMask);

export function slipStats(sel: Selection, env: SlipEnv): SlipStats | null {
  if (sel.some((m) => m === 0)) return null;
  if (rowsOf(sel) > MAX_EVAL_ROWS) return null;
  const s = evaluate(sel, env.p, env.q, env.cfg);
  let roiLow: number | null = null;
  let valueMultipleLow: number | null = null;
  if (env.pLow) {
    const low = evaluate(sel, env.pLow, env.q, { ...env.cfg, otherRows: env.cfg.otherRows * env.lowFactor });
    roiLow = low.roi;
    valueMultipleLow = low.valueMultiple;
  }
  return { rows: s.rows, costEur: s.costEur, evEur: s.evEur, roi: s.roi, valueMultiple: s.valueMultiple, pAtLeast: s.pAtLeast, roiLow, valueMultipleLow };
}

export interface Move {
  match: number;
  sign: number;
  /** Odotetun voiton muutos euroina per muutettu euro panosta */
  gain: number;
}

/** Paras lisättävä merkki: suurin odotetun voiton kasvu per lisäeuro (kuten rivipolun kasvatus). */
export function bestAdd(sel: Selection, env: SlipEnv, maxRows = MAX_EVAL_ROWS): Move | null {
  const curEv = evaluate(sel, env.p, env.q, env.cfg).evEur;
  const curRows = rowsOf(sel);
  let best: Move | null = null;
  for (let i = 0; i < sel.length; i++) {
    for (let s = 0; s < 3; s++) {
      if ((sel[i]! >> s) & 1) continue;
      const cand = sel.slice();
      cand[i] = sel[i]! | (1 << s);
      const rows = rowsOf(cand);
      if (rows > maxRows) continue;
      const gain = (evaluate(cand, env.p, env.q, env.cfg).evEur - curEv) / ((rows - curRows) * env.cfg.rowPriceEur);
      if (!best || gain > best.gain) best = { match: i, sign: s, gain };
    }
  }
  return best;
}

/** Heikoin merkki: poisto joka menettää vähiten odotettua voittoa per säästetty euro. */
export function worstRemove(sel: Selection, env: SlipEnv): Move | null {
  if (rowsOf(sel) > MAX_EVAL_ROWS) return null;
  const curEv = evaluate(sel, env.p, env.q, env.cfg).evEur;
  const curRows = rowsOf(sel);
  let best: Move | null = null;
  for (let i = 0; i < sel.length; i++) {
    if (popcount(sel[i]!) < 2) continue;
    for (let s = 0; s < 3; s++) {
      if (!((sel[i]! >> s) & 1)) continue;
      const cand = sel.slice();
      cand[i] = sel[i]! & ~(1 << s);
      const rows = rowsOf(cand);
      const loss = (curEv - evaluate(cand, env.p, env.q, env.cfg).evEur) / ((curRows - rows) * env.cfg.rowPriceEur);
      if (!best || loss < best.gain) best = { match: i, sign: s, gain: loss };
    }
  }
  return best;
}

(globalThis as unknown as { IhanusSlip: unknown }).IhanusSlip = { slipStats, bestAdd, worstRemove, toSelection, MAX_EVAL_ROWS };
