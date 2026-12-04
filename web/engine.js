/* Generoitu: npm run build:web (src/web/slip-entry.ts + src/engine). Älä muokkaa käsin. */
"use strict";
(() => {
  // src/engine/ev.ts
  var POP = [0, 1, 1, 2, 1, 2, 2, 3];
  var popcount = (m) => POP[m & 7];
  var rowsOf = (s) => s.reduce((a, m) => a * popcount(m), 1);
  function payoutPerWinningRow(pool, ours, lambda, guarantee = 0) {
    if (ours <= 0) return 0;
    if (ours === 1) {
      const base = lambda < 1e-9 ? pool : pool * (1 - Math.exp(-lambda)) / lambda;
      return base + Math.exp(-lambda) * (Math.max(pool, guarantee) - pool);
    }
    if (lambda > 60) {
      const m = ours + lambda;
      return pool / m + pool * lambda / (m * m * m);
    }
    const kmax = Math.ceil(lambda + 12 * Math.sqrt(lambda) + 30);
    let pk = Math.exp(-lambda);
    let sum = 0;
    for (let k = 0; k <= kmax; k++) {
      const w = ours + k;
      const pay = w === 1 ? Math.max(pool, guarantee) : pool / w;
      sum += pk * pay;
      pk *= lambda / (k + 1);
    }
    return sum;
  }
  function evaluate(sel, p, q, cfg) {
    const n = sel.length;
    const rows = rowsOf(sel);
    const cnt = new Float64Array(n);
    for (let i = 0; i < n; i++) cnt[i] = popcount(sel[i]);
    const O = new Float64Array((n + 1) * 4);
    const C = new Float64Array((n + 1) * 4);
    O[0] = 1;
    C[0] = 1;
    let ev = 0;
    const at = [0, 0, 0, 0];
    const rec = (i, prob, forced) => {
      const o = i * 4;
      if (i === n) {
        let cum = 0;
        for (let j = 0; j < 4; j++) {
          const ours = O[o + j];
          cum += ours;
          if (cum > 0) at[j] += prob;
          if (ours > 0) ev += prob * ours * payoutPerWinningRow(cfg.pools[j], ours, cfg.otherRows * C[o + j], j === 0 ? cfg.guaranteeEur : 0);
        }
        return;
      }
      const si = sel[i];
      const pi = p[i];
      const qi = q[i];
      const n4 = o + 4;
      for (let out = 0; out < 3; out++) {
        const pr = pi[out];
        if (pr <= 0) continue;
        const hit = si >> out & 1;
        const nf = forced + (hit ? 0 : 1);
        if (nf > 3) continue;
        const a = hit;
        const b = cnt[i] - hit;
        const qa = qi[out];
        const qb = 1 - qa;
        for (let j = 0; j < 4; j++) {
          O[n4 + j] = O[o + j] * a + (j > 0 ? O[o + j - 1] * b : 0);
          C[n4 + j] = C[o + j] * qa + (j > 0 ? C[o + j - 1] * qb : 0);
        }
        rec(i + 1, prob * pr, nf);
      }
    };
    rec(0, 1, 0);
    const costEur = rows * cfg.rowPriceEur;
    return {
      rows,
      costEur,
      evEur: ev,
      roi: costEur > 0 ? ev / costEur : 0,
      valueMultiple: rows > 0 ? ev / rows / cfg.avgRowEv : 0,
      pAtLeast: at
    };
  }

  // src/web/slip-entry.ts
  var MAX_EVAL_ROWS = 5e4;
  var SIGNS = ["1", "X", "2"];
  var toMask = (signs) => signs.reduce((m, s) => m | 1 << SIGNS.indexOf(s), 0);
  var toSelection = (state) => state.map(toMask);
  function slipStats(sel, env) {
    if (sel.some((m) => m === 0)) return null;
    if (rowsOf(sel) > MAX_EVAL_ROWS) return null;
    const s = evaluate(sel, env.p, env.q, env.cfg);
    let roiLow = null;
    let valueMultipleLow = null;
    if (env.pLow) {
      const low = evaluate(sel, env.pLow, env.q, { ...env.cfg, otherRows: env.cfg.otherRows * env.lowFactor });
      roiLow = low.roi;
      valueMultipleLow = low.valueMultiple;
    }
    return { rows: s.rows, costEur: s.costEur, evEur: s.evEur, roi: s.roi, valueMultiple: s.valueMultiple, pAtLeast: s.pAtLeast, roiLow, valueMultipleLow };
  }
  function bestAdd(sel, env, maxRows = MAX_EVAL_ROWS) {
    const curEv = evaluate(sel, env.p, env.q, env.cfg).evEur;
    const curRows = rowsOf(sel);
    let best = null;
    for (let i = 0; i < sel.length; i++) {
      for (let s = 0; s < 3; s++) {
        if (sel[i] >> s & 1) continue;
        const cand = sel.slice();
        cand[i] = sel[i] | 1 << s;
        const rows = rowsOf(cand);
        if (rows > maxRows) continue;
        const gain = (evaluate(cand, env.p, env.q, env.cfg).evEur - curEv) / ((rows - curRows) * env.cfg.rowPriceEur);
        if (!best || gain > best.gain) best = { match: i, sign: s, gain };
      }
    }
    return best;
  }
  function worstRemove(sel, env) {
    if (rowsOf(sel) > MAX_EVAL_ROWS) return null;
    const curEv = evaluate(sel, env.p, env.q, env.cfg).evEur;
    const curRows = rowsOf(sel);
    let best = null;
    for (let i = 0; i < sel.length; i++) {
      if (popcount(sel[i]) < 2) continue;
      for (let s = 0; s < 3; s++) {
        if (!(sel[i] >> s & 1)) continue;
        const cand = sel.slice();
        cand[i] = sel[i] & ~(1 << s);
        const rows = rowsOf(cand);
        const loss = (curEv - evaluate(cand, env.p, env.q, env.cfg).evEur) / ((curRows - rows) * env.cfg.rowPriceEur);
        if (!best || loss < best.gain) best = { match: i, sign: s, gain: loss };
      }
    }
    return best;
  }
  globalThis.IhanusSlip = { slipStats, bestAdd, worstRemove, toSelection, MAX_EVAL_ROWS };
})();
