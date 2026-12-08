// Ihanus1.0 — yhteiset apurit (pääsivu + analyysisivu): muotoilu, teema, taustatietojen näkymät.
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const nf = (d) => new Intl.NumberFormat('fi-FI', { maximumFractionDigits: d, minimumFractionDigits: d });
const dateFi = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d}.${m}.${y}`; };
const safeUrl = (u) => (/^https?:\/\//.test(u) ? u : '#');
const link = (u, t) => `<a href="${esc(safeUrl(u))}" target="_blank" rel="noopener noreferrer">${esc(t)}</a>`;

/** Silmäys-linkki seuraa valittua kierrosta */
function syncSilmaysLink(roundId) {
  const a = document.querySelector('a[data-silmays]');
  if (a && roundId) a.href = `index.html?round=${encodeURIComponent(roundId)}`;
}

/* ---------- Teema ---------- */
const THEMES = [['winter', 'Talvi'], ['dark', 'Titaani'], ['light', 'Timantti']];
function applyTheme(name) {
  const t = THEMES.find((x) => x[0] === name) || THEMES[0];
  document.documentElement.dataset.theme = t[0];
  $('#theme-name').textContent = t[1];
  try { localStorage.setItem('ihanus-theme', t[0]); } catch (_) { /* ei tallennusta */ }
}
function initTheme() {
  let saved = null;
  try { saved = localStorage.getItem('ihanus-theme'); } catch (_) { /* ohitetaan */ }
  applyTheme(saved || 'winter');
  $('#theme').addEventListener('click', () => {
    const i = THEMES.findIndex((x) => x[0] === document.documentElement.dataset.theme);
    applyTheme(THEMES[(i + 1) % THEMES.length][0]);
  });
}


/* ---------- Taustatiedot: poissaolot, viimeiset ottelut, ennustettavuus ---------- */
const fdate = (iso) => { const [, m, d] = iso.split('-').map(Number); return `${d}.${m}.`; };
const KIND_FI = { injury: 'loukkaantunut', doubtful: 'epävarma', suspension: 'pelikielto', unavailable: 'poissa' };
const CLS_FI = { expected_win: ['Odotettu voitto', 'good'], expected_loss: ['Odotettu tappio', ''], upset_win: ['Yllätysvoitto', 'good'], upset_loss: ['Yllätystappio', 'warn'], draw_weaker: ['Tasapeli heikomman kanssa', 'warn'], draw_stronger: ['Tasapeli vahvemman kanssa', ''], unrated: ['Alkukausi, ei luokiteltu', ''] };
const RES_FI = { V: 'V', T: 'T', H: 'H' };
const insOf = (r, m) => (r.insights && r.insights.matches.find((x) => x.n === m.n)) || null;
const num1 = (x) => nf(x % 1 ? 1 : 0).format(x);
const sgn = (x) => (x > 0 ? '+' : x < 0 ? '−' : '') + num1(Math.abs(x));
const ord = (x) => (x ? `${x}.` : '–');

function formDots(t) {
  return t.last10.slice(0, 5).reverse().map((l) => `<i class="fd ${l.res}" title="${esc(fdate(l.date))} ${esc(l.opp)} ${l.gf}–${l.ga}">${l.res}</i>`).join('');
}

function statBox(name, t, abs, href) {
  if (!t) return `<div class="sb"><div class="sb-n">${esc(name)}</div><div class="sb-x">Taulukkotietoa ei saatu</div></div>`;
  const v = t.venue ? `${t.venue.kind === 'home' ? 'koti' : 'vieras'} ${t.venue.pos}.` : '';
  return `<div class="sb"><div class="sb-n">${href ? `<a href="${esc(href)}">${esc(name)}</a>` : esc(name)}</div>
    <div class="sb-r"><span class="sb-big">${t.pos}.</span><span class="sb-s">${esc(v)}</span></div>
    <div class="sb-f"><span class="fds">${formDots(t)}</span> <b>${t.formPts}/${t.formMax}</b> p</div>
    <div class="sb-x">ailahtelevuus <b>${num1(t.volatility)}</b> · ennustettavuus <b>${sgn(t.predictability)}</b></div>
    <div class="sb-x">poissa: <b>${abs == null ? '?' : abs.length}</b></div></div>`;
}

function absList(list, cap = 99) {
  if (list == null) return '<p class="ins-none">Poissaolotietoa ei saatu tästä lähteestä.</p>';
  if (!list.length) return '<p class="ins-none">Ei ilmoitettuja poissaoloja.</p>';
  const items = list.slice(0, cap).map((a) => {
    const bits = [];
    if (a.importance != null) bits.push(`tärkeys ${a.importance}/10`);
    else if (a.key && a.key.length) bits.push(a.key.join(', '));
    if (a.chance != null && a.kind === 'doubtful') bits.push(`pelaa ${a.chance} %`);
    const det = [a.reason, a.since ? `tieto lisätty ${dateFi(a.since)}` : '', a.returns && !a.reason.includes(a.returns) ? a.returns : ''].filter(Boolean).join(' · ');
    return `<li><div class="ab-h"><b>${esc(a.player)}</b>${a.position ? ` <span class="pos">${esc(a.position)}</span>` : ''} <span class="q-tag ${a.kind === 'suspension' ? 'warn' : a.kind === 'doubtful' ? '' : 'warn'}">${esc(KIND_FI[a.kind] || a.kind)}</span>${bits.length ? ` <span class="imp">${esc(bits.join(' · '))}</span>` : ''}</div><small>${esc(det)}</small></li>`;
  }).join('');
  const more = list.length > cap ? `<li class="ab-more">+ ${list.length - cap} muuta</li>` : '';
  return `<ul class="abs">${items}${more}</ul>`;
}

function last5Table(t, title) {
  if (!t) return '';
  const rows = t.last10.slice(0, 5).map((l) => {
    const ven = l.oppVenue === 'K' ? 'koti' : 'vieras';
    return `<tr><td class="dt">${esc(fdate(l.date))} <b>${l.venue}</b></td><td class="opp">${l.url ? link(l.url, l.opp) : esc(l.opp)}</td><td class="sc"><span class="res ${l.res}">${l.res}</span> ${l.gf}–${l.ga}${l.ot ? ' <small title="Ratkesi jatkoajalla tai rangaistuslaukauksilla">JA</small>' : ''}</td><td class="num">${ord(l.oppPos)}</td><td class="num" title="Vastustajan ${ven}taulukon sija ja sen ${ven}maalit">${ord(l.oppVenuePos)} <small>${l.oppVenueGf}–${l.oppVenueGa}</small></td></tr>`;
  }).join('');
  return `<div class="ins-team"><h5>${esc(title)} <span class="muted">· ${t.pos}. sija${t.venue ? `, ${t.venue.kind === 'home' ? 'kotona' : 'vieraissa'} ${t.venue.pos}.` : ''} · kunto <b>${t.formPts}/${t.formMax}</b> p</span></h5>
    <div class="tbl-wrap"><table class="l5"><thead><tr><th>Pvm · K/V</th><th>Vastustaja</th><th>Tulos</th><th title="Vastustajan sija sarjassa">Sija</th><th title="Vastustajan sija ja maalit omassa kenttäpaikassaan (kotipeli: vierastaulukko, vieraspeli: kotitaulukko)">Paikan sija · maalit</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

function predBlock(t, title) {
  if (!t) return '';
  const rows = t.last10.map((l) => {
    const [txt, tone] = CLS_FI[l.cls];
    return `<tr><td class="dt">${esc(fdate(l.date))} <b>${l.venue}</b></td><td class="opp">${esc(l.opp)} <small>${ord(l.oppPos)}</small></td><td class="sc"><span class="res ${l.res}">${l.res}</span> ${l.gf}–${l.ga}${l.ot ? ' <small title="Ratkesi jatkoajalla tai rangaistuslaukauksilla">JA</small>' : ''}</td><td><span class="q-tag ${tone}">${esc(txt)}</span></td></tr>`;
  }).join('');
  return `<div class="ins-team"><h5>${esc(title)} <span class="muted">· ${t.last10.length} viimeistä sarjaottelua</span></h5>
    <p class="pred-sum">Odotettuja tuloksia <b>${t.expected}/10</b>, yllätyksiä <b>${t.surprises}</b>, tasapelejä heikomman kanssa <b>${t.drawsWeaker}</b>. Ennustettavuus <b>${sgn(t.predictability)}</b>, ailahtelevuus <b>${num1(t.volatility)}</b>.</p>
    <div class="tbl-wrap"><table class="l5"><thead><tr><th>Pvm · K/V</th><th>Vastustaja (sija)</th><th>Tulos</th><th>Luokka</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}


function rankTable(rows, kind, hrefFn) {
  const head = kind === 'pred'
    ? '<th>Joukkue</th><th title="Sarjasija">Sija</th><th title="Odotetut voitot ja tappiot 10 ottelusta">Odot.</th><th title="Yllätysvoitot ja -tappiot">Yll.</th><th title="Tasapelit heikomman kanssa">Tas.&nbsp;heik.</th><th title="Odotetut − yllätykset − tasapelit heikomman kanssa">Pist.</th>'
    : '<th>Joukkue</th><th title="Sarjasija">Sija</th><th title="Yllätysvoitot ja -tappiot">Yll.</th><th title="Odotetut voitot ja tappiot">Odot.</th><th title="Tasapelit heikomman kanssa">Tas.&nbsp;heik.</th><th title="Yllätykset + lisä suurista sijaeroista + molemmat yllätystyypit">Pist.</th>';
  const body = rows.map((t, i) => kind === 'pred'
    ? `<tr><td class="opp"><b>${i + 1}.</b> ${hrefFn ? `<a href="${esc(hrefFn(t.name))}">${esc(t.name)}</a>` : esc(t.name)}</td><td class="num">${t.pos}.</td><td class="num">${t.expected}</td><td class="num">${t.surprises}</td><td class="num">${t.drawsWeaker}</td><td class="num"><b>${sgn(t.predictability)}</b></td></tr>`
    : `<tr><td class="opp"><b>${i + 1}.</b> ${hrefFn ? `<a href="${esc(hrefFn(t.name))}">${esc(t.name)}</a>` : esc(t.name)}</td><td class="num">${t.pos}.</td><td class="num">${t.surprises}</td><td class="num">${t.expected}</td><td class="num">${t.drawsWeaker}</td><td class="num"><b>${num1(t.volatility)}</b></td></tr>`).join('');
  return `<div class="tbl-wrap"><table class="l5 rank"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}


/* ---------- Linkit joukkueisiin ja otteluihin (analyysisivu) ---------- */
const slug = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const teamAnchor = (name) => 'joukkue-' + slug(name);
const matchAnchor = (n) => 'ottelu-' + n;
const analysisUrl = (roundId, anchor) => `analyysi.html?round=${encodeURIComponent(roundId)}${anchor ? '#' + anchor : ''}`;
const teamIndex = (ins) => {
  const m = new Map();
  ins.matches.forEach((x) => { if (x.home) m.set(x.home.name, x.home); if (x.away) m.set(x.away.name, x.away); });
  return m;
};

/** Yllätysottelut (kuluva kausi): joukkue, koti/vieras, vastustaja, tulos, päivämäärä. */
function upsetRows(t) {
  return t.upsets.map((l) => {
    const [txt, tone] = CLS_FI[l.cls];
    return `<tr><td class="dt">${esc(fdate(l.date))} <b>${l.venue}</b></td><td class="opp">${esc(l.opp)} <small>${ord(l.oppPos)}</small></td><td class="sc"><span class="res ${l.res}">${l.res}</span> ${l.gf}–${l.ga}${l.ot ? ' <small title="Ratkesi jatkoajalla tai rangaistuslaukauksilla">JA</small>' : ''}</td><td><span class="q-tag ${tone}">${esc(txt)}</span></td></tr>`;
  }).join('');
}
function upsetTable(t) {
  if (!t.upsets.length) return '<p class="ins-none">Ei yllätysotteluita tällä kaudella.</p>';
  return `<div class="tbl-wrap"><table class="l5"><thead><tr><th>Pvm · K/V</th><th>Vastustaja (sija)</th><th>Tulos</th><th>Luokka</th></tr></thead><tbody>${upsetRows(t)}</tbody></table></div>`;
}
/** Ailahtelevimmat-näkymä: sarjan joukkueet ailahtelevuusjärjestyksessä, kunkin kauden yllätysottelut. */
function upsetGroups(lg, idx, open) {
  return lg.volatile.map((rt) => {
    const t = idx.get(rt.name);
    if (!t) return '';
    const w = t.upsets.filter((l) => l.cls === 'upset_win').length;
    const lo = t.upsets.length - w;
    return `<details class="ins ups"${open ? ' open' : ''}><summary><span class="why-h">${esc(t.name)}</span><span class="why-more">${t.upsets.length} yllätysottelua kaudella (${w} voittoa, ${lo} tappiota)</span></summary><div class="ins-body">${upsetTable(t)}</div></details>`;
  }).join('');
}

/** Voitot/tasapelit/tappiot/maalit/pisteet otteluriveistä (kuntotaulukko) */
const recFromLines = (lines) => lines.reduce((a, l) => ({ played: a.played + 1, w: a.w + (l.res === 'V'), d: a.d + (l.res === 'T'), l: a.l + (l.res === 'H'), gf: a.gf + l.gf, ga: a.ga + l.ga, pts: a.pts + FORM_PTS[l.res] }), { played: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 });
const FORM_PTS = { V: 3, T: 1, H: 0 };

/** Taulukko "Kaikki / Kotona / Vieraissa" (ottelut, voitot, tasapelit, tappiot, maalit, pisteet) */
function splitTable(all, home, away) {
  const cell = (r, k) => (r ? r[k] : '–');
  const rows = [['Ottelut', 'played'], ['Voitot', 'w'], ['Tasapelit', 'd'], ['Tappiot', 'l'], ['Tehdyt maalit', 'gf'], ['Päästetyt maalit', 'ga'], ['Pisteet', 'pts']];
  return `<div class="tbl-wrap"><table class="l5 sum"><thead><tr><th>Tilasto</th><th>Kaikki</th><th>Kotona</th><th>Vieraissa</th></tr></thead><tbody>${rows.map(([lab, k]) => `<tr><td>${lab}</td><td class="num">${cell(all, k)}</td><td class="num">${cell(home, k)}</td><td class="num">${cell(away, k)}</td></tr>`).join('')}</tbody></table></div>`;
}
const venueLines = (lines, v) => { const l = lines.filter((x) => x.venue === v); return l.length ? recFromLines(l) : { played: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 }; };

/** Joukkueen koko osio analyysisivulle */
function teamSection(t, display, abs, round) {
  if (!t) return `<section class="team"><h3>${esc(display)}</h3><p class="ins-none">Taulukkotietoa ei saatu.</p></section>`;
  const l5 = t.last10.slice(0, 5);
  const f = recFromLines(l5);
  const s = t.season;
  return `<section class="team" id="${teamAnchor(t.name)}">
    <h3>${esc(display)} <span class="muted">· ${t.pos}. sija${t.venue ? `, ${t.venue.kind === 'home' ? 'kotona' : 'vieraissa'} ${t.venue.pos}.` : ''}</span></h3>
    <p class="form-line"><span class="fds">${formDots(t)}</span> <b>${t.formPts}/${t.formMax}</b> kuntopistettä · viimeiset ${l5.length}: ${f.w} voittoa, ${f.d} tasapeliä, ${f.l} tappiota, maalit ${f.gf}–${f.ga}</p>
    <h4>Kausi 2026/27 sarjataulukossa</h4>${splitTable(s.all, s.home, s.away)}
    <h4>Viimeiset ${l5.length} ottelua</h4>${last5Table(t, display)}
    <h4>Viimeisten ${l5.length} yhteenveto</h4>${splitTable(f, venueLines(l5, 'K'), venueLines(l5, 'V'))}
    <h4>Ennustettavuus ja ailahtelevuus (10 ottelua)</h4>${predBlock(t, display)}
    <h4>Ailahtelevat ottelut kaudella</h4>${upsetTable(t)}
    <h4>Poissaolot</h4>${absList(abs)}
  </section>`;
}

/** Kierrokset näyttöjärjestyksessä: avoimet sulkeutumisjärjestyksessä ensin, suljetut ja pelatut perässä (uusin ensin). */
function orderedRounds(rs) {
  const now = Date.now();
  const live = (r) => r.status === 'open' && (!r.closesAt || Date.parse(r.closesAt) > now);
  const key = (r) => (r.closesAt ? Date.parse(r.closesAt) : Infinity);
  return [...rs.filter(live).sort((a, b) => key(a) - key(b)), ...rs.filter((r) => !live(r))];
}

/** Oletuskierros: seuraavaksi sulkeutuva avoin kierros, jolle on täysi analyysi (rivipolku); muuten jolle on taustatiedot; muuten seuraava. */
function defaultRound(rs) {
  const live = orderedRounds(rs).filter((r) => r.status === 'open' && (!r.closesAt || Date.parse(r.closesAt) > Date.now()));
  return live.find((r) => r.path && r.path.length) || live.find((r) => r.insights) || live[0] || null;
}
