import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { bundleEngine } from '../tools/build-web.js';
import { evaluate } from '../engine/ev.js';
import { toSelection, type SlipEnv } from '../web/slip-entry.js';
import type { Triple } from '../engine/types.js';

const bundlePath = new URL('../../web/engine.js', import.meta.url);

const p: Triple[] = [[0.5, 0.3, 0.2], [0.2, 0.3, 0.5], [0.4, 0.3, 0.3], [0.6, 0.25, 0.15], [0.3, 0.3, 0.4], [0.45, 0.3, 0.25], [0.33, 0.33, 0.34], [0.55, 0.25, 0.2], [0.25, 0.3, 0.45], [0.5, 0.3, 0.2], [0.4, 0.3, 0.3], [0.3, 0.3, 0.4], [0.7, 0.2, 0.1]];
const q: Triple[] = p.map(([a, b, c]) => [Math.min(0.9, a + 0.05), b, Math.max(0.02, c - 0.05)] as Triple).map(([a, b, c]) => { const s = a + b + c; return [a / s, b / s, c / s] as Triple; });
const cfg = { rowPriceEur: 0.25, otherRows: 400_000, pools: [60_000, 17_000, 12_000, 18_000] as [number, number, number, number], guaranteeEur: 0, avgRowEv: 0.16 };
const env: SlipEnv = { p, q, pLow: p, cfg, lowFactor: 1.5 };

describe('selainmoottori (web/engine.js)', () => {
  it('committattu paketti on ajan tasalla (aja npm run build:web jos tämä kaatuu)', async () => {
    expect(readFileSync(bundlePath, 'utf8')).toBe(await bundleEngine());
  });

  it('antaa samat tunnusluvut kuin palvelimen evaluate()', () => {
    // iife asettaa globalThis.IhanusSlip; ajetaan tyhjässä vm-kontekstissa kuten selain
    const lib = runInNewContext(`${readFileSync(bundlePath, 'utf8')}; globalThis.IhanusSlip`, {}) as { slipStats: (s: number[], e: SlipEnv) => { evEur: number; rows: number; roi: number; pAtLeast: number[]; roiLow: number | null } | null };
    const sel = toSelection([['1'], ['2'], ['1', 'X'], ['1'], ['2'], ['1'], ['X'], ['1'], ['2'], ['1'], ['1', '2'], ['2'], ['1']]);
    const want = evaluate(sel, p, q, cfg);
    const got = lib.slipStats(sel, env)!;
    expect(got.rows).toBe(want.rows);
    expect(got.evEur).toBeCloseTo(want.evEur, 9);
    expect(got.roi).toBeCloseTo(want.roi, 9);
    expect(got.pAtLeast[0]).toBeCloseTo(want.pAtLeast[0], 12);
    expect(got.roiLow).not.toBeNull();
  });

  it('tyhjä valinta ja liian iso järjestelmä → ei lukuja (ei kaadu)', async () => {
    const { slipStats, MAX_EVAL_ROWS } = await import('../web/slip-entry.js');
    expect(slipStats(toSelection([[], ...Array(12).fill(['1'])]), env)).toBeNull();
    expect(slipStats(toSelection(Array(13).fill(['1', 'X', '2'])), env)).toBeNull();
    expect(MAX_EVAL_ROWS).toBeGreaterThan(1000);
  });

  it('bestAdd lisää merkin ja worstRemove poistaa yhden; yksimerkkiset ottelut säilyvät', async () => {
    const { bestAdd, worstRemove } = await import('../web/slip-entry.js');
    const one = toSelection(Array(13).fill(['1']));
    const add = bestAdd(one, env)!;
    expect(add.sign).not.toBe(0);
    expect(worstRemove(one, env)).toBeNull();
    const two = one.slice();
    two[add.match] = 1 | (1 << add.sign);
    const rem = worstRemove(two, env)!;
    expect(rem.match).toBe(add.match);
  });
});
