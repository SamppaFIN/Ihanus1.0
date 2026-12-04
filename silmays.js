// Ihanus1.0 — "Silmäys": kaikki kierroksen data yhdellä sivulla, isolla tekstillä ja tulostettavana.
// Käyttää common.js:n apureita ($, esc, insOf, fdate, orderedRounds, defaultRound …).
'use strict';

const S = { data: null, roundId: null };
const SG = ['1', 'X', '2'];
const SIGN_WORD = { 1: 'kotivoitto', X: 'tasapeli', 2: 'vierasvoitto' };
const RES_WORD = { V: 'Voitto', T: 'Tasapeli', H: 'Tappio' };
const pct = (x) => Math.round(x * 100);
const argmax = (t) => t.indexOf(Math.max(...t));
const nameOf = (m, x, side) => (x && x[side] && x[side].name) || (side === 'home' ? m.home : m.away);
const cur = () => S.data.rounds.find((r) => r.id === S.roundId);
const NEW_ABSENCE_HOURS = 36;

/* ---------- Aika ---------- */
const ageH = (iso) => (iso ? Math.max(0, (Date.now() - Date.parse(iso)) / 36e5) : null);
function agoFi(h) {
  if (h === null) return 'ei haettu';
  if (h < 1 / 60) return 'juuri nyt';
  if (h < 1) return `${Math.round(h * 60)} min sitten`;
  if (h < 48) return `${Math.round(h)} h sitten`;
  return `${Math.round(h / 24)} vrk sitten`;
}
const whenFi = (iso) => new Date(iso).toLocaleString('fi-FI', { weekday: 'long', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Helsinki' }).replace(',', '');
const stampFi = (iso) => new Date(iso).toLocaleString('fi-FI', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Helsinki' });
const hoursToClose = (r) => (r.closesAt ? (Date.parse(r.closesAt) - Date.now()) / 36e5 : null);

/** Sama enimmäisikä kuin palvelimen ajastus (src/pipeline/refresh-policy.ts, tiers tulevat rounds.json:sta). */
function maxAge(job, h) {
  const tiers = S.data.assumptions && S.data.assumptions.refresh && S.data.assumptions.refresh.tiers;
  if (!tiers || !tiers[job]) return null;
  const hh = h === null ? 24 : h;
  for (const [over, age] of tiers[job]) if (hh > over) return age;
  return tiers[job][tiers[job].length - 1][1];
}

/* ---------- Poissaolojen suomennos (lähteet ovat englanniksi) ---------- */
const BODY = { knee: 'polvivamma', ankle: 'nilkkavamma', hamstring: 'takareisivamma', hip: 'lonkkavamma', muscular: 'lihasvamma', shin: 'säärivamma', calf: 'pohjevamma', thigh: 'reisivamma', groin: 'nivusvamma', back: 'selkävamma', foot: 'jalkavamma', shoulder: 'olkapäävamma', illness: 'sairaus', concussion: 'aivotärähdys', unspecified: 'vamma (ei tarkennettu)', 'lack of match fitness': 'pelikunto puutteellinen', knock: 'isku' };
const MONTH = { jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12 };
const MONTH_GEN = ['', 'tammikuun', 'helmikuun', 'maaliskuun', 'huhtikuun', 'toukokuun', 'kesäkuun', 'heinäkuun', 'elokuun', 'syyskuun', 'lokakuun', 'marraskuun', 'joulukuun'];
const PART = { early: 'alussa', mid: 'puolivälissä', late: 'lopussa' };

function reasonFi(a) {
  const raw = String(a.reason || '');
  let what = '';
  let when = '';
  let m;
  if (a.source === 'FotMob' || /^Unavailable/i.test(raw)) {
    what = a.kind === 'suspension' ? 'pelikielto' : 'poissa (syytä ei ilmoitettu)';
    const tail = raw.replace(/^Unavailable\s*[–-]\s*expected return:\s*/i, '').trim();
    if (/^doubtful$/i.test(tail)) when = 'epävarma pelaako';
    else if (/out for (the )?season/i.test(tail)) when = 'poissa loppukauden';
    else if (/back in training/i.test(tail)) when = 'harjoittelee jo';
    else if (/^unknown$/i.test(tail)) when = 'paluupäivä tuntematon';
    else if ((m = tail.match(/^(early|mid|late)\s+([A-Za-z]+)\s+(\d{4})$/i))) when = `palaa ${MONTH_GEN[MONTH[m[2].toLowerCase()] || 0] || m[2]} ${PART[m[1].toLowerCase()]} ${m[3]}`;
    else if ((m = tail.match(/^([A-Za-z]+)\s+(\d{4})$/))) when = `palaa ${MONTH_GEN[MONTH[m[1].toLowerCase()] || 0] || m[1]} aikana ${m[2]}`;
    else when = tail;
    return [what, when];
  }
  const parts = raw.split(/\s+-\s+/);
  const head = (parts[0] || '').replace(/\s+injury$/i, '').trim().toLowerCase();
  const tail = parts.slice(1).join(' - ');
  if (/^suspended/i.test(raw)) {
    m = raw.match(/until (\d+) ([A-Za-z]+)/i);
    return ['pelikielto', m ? `${m[1]}.${MONTH[m[2].toLowerCase()] || ''}. asti` : ''];
  }
  what = BODY[head] || BODY[(parts[0] || '').toLowerCase()] || parts[0] || 'poissa';
  if ((m = tail.match(/(\d+)% chance of playing/i))) when = `pelaa ${m[1]} % todennäköisyydellä`;
  else if ((m = tail.match(/Expected back (\d+) ([A-Za-z]+)/i))) when = `palaa arviolta ${m[1]}.${MONTH[m[2].toLowerCase()] || ''}.`;
  else if (/unknown return/i.test(tail)) when = 'paluupäivä tuntematon';
  else when = tail;
  return [what, when];
}

const isNew = (a) => !!a.firstSeen && (Date.now() - Date.parse(a.firstSeen)) / 36e5 <= NEW_ABSENCE_HOURS;
const isKey = (a) => a.importance != null && a.importance >= 7;
const impWord = (a) => (a.importance == null ? '' : a.importance >= 8 ? 'avainpelaaja' : a.importance >= 5 ? 'tärkeä pelaaja' : a.importance >= 3 ? 'vaihtopelaaja' : 'harvoin pelannut');

/* ---------- Palaset ---------- */
const sgBox = (s, cls) => `<span class="sgn ${cls || ''}" aria-label="${esc(SIGN_WORD[s] || s)}">${esc(s)}</span>`;

function probRow(label, tri, note, n) {
  if (!tri) return `<div class="pr"><div class="pr-l">${esc(label)}</div><div class="pr-none">ei tietoa</div></div>`;
  const best = argmax(tri);
  const segs = tri.map((v, i) => `<span class="seg s${i}${i === best ? ' best' : ''}" data-pk="${n}:${SG[i]}" style="flex:${Math.max(v, 0.06).toFixed(3)} 1 0"><b>${SG[i]}</b> ${pct(v)}</span>`).join('');
  return `<div class="pr"><div class="pr-l">${esc(label)}${note ? ` <small>${esc(note)}</small>` : ''}</div><div class="pr-bar" role="img" aria-label="${esc(label)}: ${SG.map((s, i) => `${s} ${pct(tri[i])} prosenttia`).join(', ')}">${segs}</div></div>`;
}

function formWord(t) {
  const q = t.formPts / (t.formMax || 15);
  return q >= 0.67 ? 'hyvä' : q >= 0.4 ? 'keskitasoa' : 'heikko';
}

function characterOf(t, lg) {
  if (!lg || !t) return null;
  const third = Math.max(1, Math.ceil(lg.predictable.length / 3));
  const pi = lg.predictable.findIndex((x) => x.name === t.name);
  const vi = lg.volatile.findIndex((x) => x.name === t.name);
  const pred = pi >= 0 && pi < third;
  const vol = vi >= 0 && vi < third;
  if (vol) return ['Ailahteleva', 'vol'];
  if (pred) return ['Ennustettava', 'pred'];
  return ['Tavallinen', ''];
}

/** Taulukko: sija, voitot, tasapelit, tappiot, maalit, pisteet — koko kausi, kotona, vieraissa (kuten käsin kerätty lomake) */
function recTable(t, role) {
  const row = (label, r, hi) => (r && r.played
    ? `<tr class="${hi ? 'hi' : ''}"><th scope="row">${label}</th><td class="pos">${r.pos ? r.pos + '.' : '–'}</td><td>${r.w}</td><td>${r.d}</td><td>${r.l}</td><td class="gl">${r.gf}–${r.ga}</td><td>${r.pts}</td></tr>`
    : '');
  return `<div class="tw"><table class="rec"><thead><tr><th></th><th>Sija</th><th title="Voitot">V</th><th title="Tasapelit">T</th><th title="Häviöt">H</th><th>Maalit</th><th>Pist.</th></tr></thead><tbody>${row('Kausi', t.season.all, true)}${row('Kotona', t.season.home, role === 'KOTI')}${row('Vieraissa', t.season.away, role === 'VIERAS')}</tbody></table></div>`;
}

function absBlock(list) {
  if (list == null) return '<p class="none">Poissaolotietoa ei ole saatavilla tästä sarjasta.</p>';
  if (!list.length) return '<p class="none ok">Ei ilmoitettuja poissaoloja.</p>';
  const sorted = [...list].sort((a, b) => (b.importance ?? -1) - (a.importance ?? -1));
  const cap = 8;
  const items = sorted.slice(0, cap).map((a) => {
    const [what, when] = reasonFi(a);
    const flags = [isNew(a) ? '<span class="tag new">UUSI</span>' : '', isKey(a) ? '<span class="tag key">AVAIN</span>' : '', a.kind === 'suspension' ? '<span class="tag sus">PELIKIELTO</span>' : '', a.kind === 'doubtful' ? '<span class="tag dbt">EPÄVARMA</span>' : ''].join('');
    const meta = [a.position, what, when, a.importance != null ? `tärkeys ${a.importance}/10 (${impWord(a)})` : '', a.since ? `tieto lisätty ${dateFi(a.since)}` : ''].filter(Boolean).join(' · ');
    return `<li><b>${esc(a.player)}</b> ${flags}<small>${esc(meta)}</small></li>`;
  }).join('');
  return `<ul class="abs">${items}${list.length > cap ? `<li class="more">+ ${list.length - cap} muuta</li>` : ''}</ul>`;
}

function last5(t) {
  const rows = t.last10.slice(0, 5).map((l) => {
    const w = RES_WORD[l.res];
    return `<tr><td>${esc(fdate(l.date))}</td><td>${l.venue === 'K' ? 'Koti' : 'Vieras'}</td><td class="opp">${esc(l.opp)} <small>(${l.oppPos ? l.oppPos + '. sija' : '–'})</small></td><td class="sc"><span class="res ${l.res}">${w}</span> ${l.gf}–${l.ga}${l.ot ? ' <small>(JA)</small>' : ''}</td></tr>`;
  }).join('');
  return `<div class="tw"><table class="l5"><caption class="sr">Viimeiset 5 ottelua</caption><thead><tr><th>Pvm</th><th>Paikka</th><th>Vastustaja</th><th>Tulos</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function teamBlock(role, name, t, abs, lg) {
  const head = `<h3><span class="role">${role}</span> ${esc(name)}</h3>`;
  if (!t) return `<div class="team">${head}<p class="none">Sarjataulukkotietoa ei saatu.</p>${absBlock(abs)}</div>`;
  const ch = characterOf(t, lg);
  const form = t.last10.slice(0, 5).reverse().map((l) => `<i class="fd ${l.res}" title="${esc(RES_WORD[l.res])} ${l.gf}–${l.ga} (${esc(l.opp)})">${l.res}</i>`).join('');
  const hockeyNote = t.last10.some((l) => l.ot) ? '<p class="foot-note">JA = ratkesi jatkoajalla; Vakiossa lasketaan tasapeliksi.</p>' : '';
  return `<div class="team">${head}
    ${recTable(t, role)}
    <div class="kv"><span>Kunto</span><span class="formline"><span class="fds" aria-label="Viimeiset 5 tulosta, vanhin ensin">${form}</span> <b>${t.formPts}/${t.formMax} p · ${formWord(t)}</b></span></div>
    <div class="kv"><span>Luonne</span><span>${ch ? `<b class="char ${ch[1]}">${ch[0]}</b> · ` : ''}viim. 10: ${t.expected} odotettua tulosta, ${t.surprises} yllätystä, ${t.drawsWeaker} tasapeliä heikomman kanssa</span></div>
    <h4>Viimeiset 5 ottelua</h4>${last5(t)}${hockeyNote}
    <h4>Poissa${abs && abs.length ? ` (${abs.length})` : ''}</h4>${absBlock(abs)}
  </div>`;
}

function flagsFor(r, m, x) {
  const f = [];
  if (x) {
    const key = (l) => (l || []).filter(isKey);
    if (key(x.homeAbsences).length) f.push(['warn', `Kotijoukkueelta poissa avainpelaaja: ${key(x.homeAbsences).map((a) => a.player).join(', ')}`]);
    if (key(x.awayAbsences).length) f.push(['warn', `Vierasjoukkueelta poissa avainpelaaja: ${key(x.awayAbsences).map((a) => a.player).join(', ')}`]);
    const nw = [...(x.homeAbsences || []), ...(x.awayAbsences || [])].filter(isNew);
    if (nw.length) f.push(['new', `Uusia poissaoloja viime ${NEW_ABSENCE_HOURS} tunnin ajalta: ${nw.map((a) => a.player).join(', ')}`]);
  }
  if (m.model && m.market) {
    const d = Math.max(...m.model.map((v, i) => Math.abs(v - m.market[i])));
    if (d >= 0.2) f.push(['warn', 'Tilastomalli ja kertoimet ovat kaukana toisistaan: arvio on epävarma.']);
  }
  return f;
}

/* ---------- Osat ---------- */
function renderRounds() {
  const pickable = orderedRounds(S.data.rounds.filter((r) => r.insights || r.status === 'open')).filter((r) => r.status === 'open' || r.insights);
  $('#rounds').innerHTML = pickable.slice(0, 8).map((r) => `<button type="button" class="chip" data-id="${esc(r.id)}" aria-pressed="${r.id === S.roundId}">${esc(r.label)}<small>${esc(dateFi(r.date))}${r.insights ? '' : ' · ei taustatietoja'}</small></button>`).join('');
  document.querySelectorAll('#rounds .chip').forEach((b) => b.addEventListener('click', () => {
    S.roundId = b.dataset.id;
    history.replaceState(null, '', `?round=${encodeURIComponent(S.roundId)}`);
    render();
    window.scrollTo({ top: 0 });
  }));
}

function renderHead(r) {
  $('#title').textContent = r.label;
  const when = r.closesAt ? `Pelaaminen päättyy <b>${esc(whenFi(r.closesAt))}</b>` : `Pelipäivä ${esc(dateFi(r.date))}`;
  const left = hoursToClose(r);
  const rest = left === null ? '' : left <= 0 ? ' · <b class="bad">kierros on suljettu</b>' : ` · jäljellä ${left < 1 ? Math.round(left * 60) + ' min' : left < 48 ? Math.round(left) + ' h' : Math.round(left / 24) + ' vrk'}`;
  $('#sub').innerHTML = `${when}${rest} · ${r.matches.length} kohdetta${r.turnoverEur ? ` · panokset ${nf(0).format(r.turnoverEur)} €` : ''}`;
}

function chosenSigns(r) {
  if (r.path && r.path.length && r.path[0].selection && r.path[0].selection.length === r.matches.length) return { signs: r.path[0].selection, kind: 'row', step: r.path[0] };
  if (r.matches.every((m) => m.p)) return { signs: r.matches.map((m) => SG[argmax(m.p)]), kind: 'prob', step: null };
  return null;
}

/* ---------- Vetolappu: muokattava rivilappu (tallentuu selaimeen kierroksittain) ---------- */
const slipKey = (id) => `ihanus-slip-v1-${id}`;

function loadSlip(r) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(slipKey(r.id)) || 'null'); } catch (_) { /* ei tallennusta */ }
  const sug = chosenSigns(r);
  const state = {};
  r.matches.forEach((m, i) => {
    const s0 = saved && saved.s && saved.s[m.n];
    state[m.n] = Array.isArray(s0) ? SG.filter((x) => s0.includes(x)) : (sug ? [sug.signs[i]] : []);
  });
  S.slip = { id: r.id, state, edited: !!saved, sug: sug ? Object.fromEntries(r.matches.map((m, i) => [m.n, sug.signs[i]])) : {}, sugKind: sug ? sug.kind : null };
}

function saveSlip() {
  S.slip.edited = true;
  try { localStorage.setItem(slipKey(S.slip.id), JSON.stringify({ s: S.slip.state, t: Date.now() })); } catch (_) { /* ei tallennusta */ }
}

function toggleSign(n, sg) {
  const cur = S.slip.state[n] || [];
  S.slip.state[n] = cur.includes(sg) ? cur.filter((x) => x !== sg) : SG.filter((x) => cur.includes(x) || x === sg);
  saveSlip();
  applySlip();
}

function resetSlip(mode) {
  const r = cur();
  if (mode === 'clear') r.matches.forEach((m) => { S.slip.state[m.n] = []; });
  else {
    try { localStorage.removeItem(slipKey(r.id)); } catch (_) { /* ei tallennusta */ }
    loadSlip(r);
    S.slip.edited = false;
  }
  if (mode === 'clear') saveSlip();
  applySlip();
}

/** Rivien määrä (systeemi = tulo), hinta ja kaikki-oikein-todennäköisyys oman arvion mukaan */
function slipStats(r) {
  const missing = r.matches.filter((m) => !(S.slip.state[m.n] || []).length).map((m) => m.n);
  const rows = missing.length ? 0 : r.matches.reduce((a, m) => a * S.slip.state[m.n].length, 1);
  const price = r.rowPriceEur || 0;
  let prob = null;
  if (!missing.length && r.matches.every((m) => m.p)) prob = r.matches.reduce((a, m) => a * S.slip.state[m.n].reduce((t, sg) => t + m.p[SG.indexOf(sg)], 0), 1);
  return { missing, rows, cost: rows * price, price, prob, filled: r.matches.length - missing.length };
}

const signsText = (n) => ((S.slip.state[n] || []).join('') || '–');

function pickBtns(m) {
  return SG.map((sg) => `<button type="button" class="pkb" data-pick="${m.n}:${sg}" aria-pressed="false" aria-label="Ottelu ${m.n}, ${esc(SIGN_WORD[sg])}"><span>${sg}</span></button>`).join('');
}

function renderSlip(r) {
  const el = $('#slip');
  const rows = r.matches.map((m) => {
    const x = insOf(r, m);
    return `<li class="srow" data-row="${m.n}"><a class="sn" href="#ottelu-${m.n}" aria-label="Siirry otteluun ${m.n}">${m.n}</a><a class="stm" href="#ottelu-${m.n}">${esc(nameOf(m, x, 'home'))} – ${esc(nameOf(m, x, 'away'))}</a><span class="sbtns" role="group" aria-label="Ottelun ${m.n} merkit">${pickBtns(m)}</span></li>`;
  }).join('');
  const sugNote = S.slip.sugKind === 'row'
    ? 'Lähtötilanne on ehdotettu rivi: se on valittu niin, että jos se osuu, voitto jaetaan mahdollisimman harvan kanssa.'
    : S.slip.sugKind === 'prob' ? 'Lähtötilanne on kunkin ottelun todennäköisin merkki (rivisuositusta ei ole laskettu).' : 'Rivisuositusta ei ole: valitse merkit itse.';
  el.innerHTML = `<h2 id="h-slip">Vetolappu</h2>
    <p class="slip-sum" id="slip-sum" role="status"></p>
    <div class="slip-actions noprint"><button type="button" class="btn small" id="slip-reset">Palauta ehdotus</button><button type="button" class="btn small" id="slip-clear">Tyhjennä</button><button type="button" class="btn small" id="slip-copy">Kopioi lappu</button><span id="slip-msg" class="slip-msg" role="status"></span></div>
    <ol class="slip">${rows}</ol>
    <p class="legend noprint">Napauta merkkiä valitaksesi tai poistaaksesi sen. Useampi merkki samassa ottelussa on systeemi: rivien määrä ja hinta kasvavat. Piste <span class="dotkey">•</span> on ehdotettu merkki. ${esc(sugNote)} Lappu tallentuu tähän selaimeen.</p>`;
  $('#slip-reset').addEventListener('click', () => { resetSlip('suggest'); flash('Ehdotus palautettu'); });
  $('#slip-clear').addEventListener('click', () => { resetSlip('clear'); flash('Lappu tyhjennetty'); });
  $('#slip-copy').addEventListener('click', copySlip);

  // alareunan pikalappu
  $('#dock').innerHTML = `<div class="dock-top"><span id="dock-sum"></span><a class="btn small" href="#slip" aria-label="Muokkaa vetolappua">Muokkaa ↑</a></div>
    <div class="dock-cells" id="dock-cells">${r.matches.map((m) => `<a class="dc" href="#ottelu-${m.n}" data-dc="${m.n}" aria-label="Ottelu ${m.n}"><span class="dn">${m.n}</span><span class="ds" data-mini="${m.n}"></span></a>`).join('')}</div>`;
}

function flash(msg) {
  const el = $('#slip-msg');
  if (!el) return;
  el.textContent = msg;
  clearTimeout(flash.t);
  flash.t = setTimeout(() => { el.textContent = ''; }, 2500);
}

function copySlip() {
  const r = cur();
  const st = slipStats(r);
  const lines = [`${r.label}${r.closesAt ? ` – sulkeutuu ${whenFi(r.closesAt)}` : ''}`];
  r.matches.forEach((m) => { const x = insOf(r, m); lines.push(`${m.n}. ${nameOf(m, x, 'home')} – ${nameOf(m, x, 'away')}: ${signsText(m.n)}`); });
  lines.push(st.rows ? `Rivejä ${st.rows}, hinta ${nf(2).format(st.cost)} €` : `Valinta puuttuu otteluista: ${st.missing.join(', ')}`);
  const text = lines.join('\n');
  const done = () => flash('Lappu kopioitu leikepöydälle');
  const fallback = () => {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch (_) { flash('Kopiointi ei onnistunut'); }
    ta.remove();
  };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
}

/** Päivitä kaikki lappuun liittyvä näkymä paikallaan (ei uudelleenpiirtoa → vierityskohta ja kohdistus säilyvät) */
function applySlip() {
  const r = cur();
  document.querySelectorAll('[data-pick]').forEach((b) => {
    const [n, sg] = b.dataset.pick.split(':');
    b.setAttribute('aria-pressed', String((S.slip.state[n] || []).includes(sg)));
    b.classList.toggle('sug', S.slip.sug[n] === sg);
  });
  document.querySelectorAll('.seg[data-pk]').forEach((e) => {
    const [n, sg] = e.dataset.pk.split(':');
    e.classList.toggle('picked', (S.slip.state[n] || []).includes(sg));
  });
  document.querySelectorAll('[data-mini]').forEach((e) => { e.textContent = signsText(e.dataset.mini); e.classList.toggle('none', !(S.slip.state[e.dataset.mini] || []).length); });
  const st = slipStats(r);
  const money = st.rows ? `${nf(2).format(st.cost)} €` : '–';
  const odds = st.prob ? ` · kaikki oikein oman arvion mukaan noin 1 / ${nf(0).format(Math.round(1 / st.prob))}` : '';
  const warn = st.missing.length ? `Valinta puuttuu otteluista: <b class="bad">${st.missing.join(', ')}</b>` : `<b>${nf(0).format(st.rows)}</b> ${st.rows === 1 ? 'rivi' : 'riviä'} · hinta <b>${money}</b>${r.rowPriceEstimated ? ' (rivihinta arvio)' : ''}${odds}`;
  const ss = $('#slip-sum');
  if (ss) ss.innerHTML = `${warn}<span class="state-wrap noprint"> · <span class="state">${S.slip.edited ? 'Muokattu' : 'Ehdotettu rivi'}</span></span>`;
  const ds = $('#dock-sum');
  if (ds) ds.innerHTML = st.missing.length ? `Lappu: <b class="bad">${st.filled}/${r.matches.length}</b> valittu` : `Lappu: <b>${nf(0).format(st.rows)}</b> ${st.rows === 1 ? 'rivi' : 'riviä'} · <b>${money}</b>`;
}

/** Pikalapussa korostetaan ottelu joka on parhaillaan ruudulla */
let hereObs = null;
function watchHere() {
  if (hereObs) hereObs.disconnect();
  if (!('IntersectionObserver' in window)) return;
  hereObs = new IntersectionObserver((es) => {
    es.forEach((e) => {
      if (!e.isIntersecting) return;
      const n = e.target.id.replace('ottelu-', '');
      document.querySelectorAll('.dc.here').forEach((x) => x.classList.remove('here'));
      const c = document.querySelector(`.dc[data-dc="${n}"]`);
      if (c) {
        c.classList.add('here');
        const box = $('#dock-cells');
        if (box) box.scrollLeft = Math.max(0, c.offsetLeft - box.clientWidth / 2 + c.offsetWidth / 2);
      }
    });
  }, { rootMargin: '-35% 0px -55% 0px' });
  document.querySelectorAll('.card').forEach((c) => hereObs.observe(c));
}

function renderFresh(r) {
  const f = r.freshness || { crowd: null, odds: r.oddsFetchedAt, tables: null, absences: null, sheet: null };
  const left = hoursToClose(r);
  const hockey = r.insights && r.insights.matches.every((m) => /^hockey\//.test(m.league));
  const closed = left !== null && left <= 0;
  const rows = [
    ['crowd', 'Peliprosentit (muiden pelaajien rivit)', f.crowd],
    ['odds', 'Kertoimet', f.odds, hockey ? 'ei käytössä lätkälle' : null],
    ['tables', 'Sarjataulukot ja viimeiset ottelut', f.tables],
    ['absences', 'Loukkaantumiset ja pelikiellot', f.absences, hockey ? 'ei lähdettä lätkälle' : null],
  ];
  const body = rows.map(([job, label, iso, na]) => {
    if (!iso && na) return `<tr><th scope="row">${esc(label)}</th><td colspan="2" class="na">${esc(na)}</td></tr>`;
    const age = ageH(iso);
    const max = maxAge(job, left === null ? null : Math.max(left, 0.1));
    let state = ['ok', '✓', 'Tuore'];
    if (age === null) state = ['bad', '✗', 'Ei haettu'];
    else if (!closed && max !== null && age > max * 2.5) state = ['bad', '✗', 'Vanha'];
    else if (!closed && max !== null && age > max * 1.25) state = ['mid', '!', 'Vanhenee'];
    else if (closed) state = ['ok', '✓', 'Kierros suljettu'];
    const every = !closed && max !== null ? `<small>päivittyy nyt ~${max < 1 ? Math.round(max * 60) + ' min' : max + ' h'} välein</small>` : '';
    return `<tr><th scope="row">${esc(label)}</th><td>${esc(agoFi(age))}${iso ? `<small>${esc(stampFi(iso))}</small>` : ''}</td><td class="st ${state[0]}"><span aria-hidden="true">${state[1]}</span> ${state[2]}${every}</td></tr>`;
  }).join('');
  $('#fresh').innerHTML = `<h2 id="h-fresh">Tiedot päivitetty</h2><table class="fresh"><thead><tr><th>Tieto</th><th>Haettu</th><th>Tila</th></tr></thead><tbody>${body}</tbody></table><p class="legend">Päivitykset tihenevät sulkeutumista kohti: loukkaantumiset ja peliprosentit viimeisenä tuntina puolen tunnin välein. Sivu päivittyy automaattisesti, kun uusi data on julkaistu; avaa sivu uudelleen nähdäksesi tuoreimman.</p>`;
}

function renderOverview(r) {
  const ch = chosenSigns(r);
  const rows = r.matches.map((m, i) => {
    const x = insOf(r, m);
    const best = m.p ? argmax(m.p) : -1;
    const probs = [0, 1, 2].map((k) => `<td class="p" data-l="${SG[k]}">${m.p ? (k === best ? `<b>${pct(m.p[k])}</b>` : pct(m.p[k])) : '–'}</td>`).join('');
    const pos = x && x.home && x.away ? `${x.home.pos}. – ${x.away.pos}.` : '–';
    const ab = x ? `${x.homeAbsences ? x.homeAbsences.length : '?'} / ${x.awayAbsences ? x.awayAbsences.length : '?'}` : '–';
    const result = m.result ? `<br><small>Tulos ${esc(m.result)}</small>` : '';
    return `<tr><td class="n"><a href="#ottelu-${m.n}">${m.n}</a></td><td class="t"><a href="#ottelu-${m.n}">${esc(nameOf(m, x, 'home'))} – ${esc(nameOf(m, x, 'away'))}</a>${x ? `<small>${esc(x.leagueLabel)}</small>` : ''}</td>${probs}<td class="sg"><span class="mini" data-mini="${m.n}"></span>${result}</td><td class="hs">${esc(pos)}</td><td class="hs">${esc(ab)}</td></tr>`;
  }).join('');
  $('#overview').innerHTML = `<h2 id="h-ov">Kaikki ottelut</h2><table class="ov"><caption>Oma arvio prosentteina: 1 = kotivoitto, X = tasapeli, 2 = vierasvoitto. Lihavoitu = todennäköisin.</caption><thead><tr><th>#</th><th>Ottelu</th><th class="p">1</th><th class="p">X</th><th class="p">2</th><th>Lappu</th><th class="hs">Sijat<small>koti – vieras</small></th><th class="hs">Poissa<small>koti / vieras</small></th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderCards(r) {
  const ch = chosenSigns(r);
  const ins = r.insights;
  $('#cards').innerHTML = r.matches.map((m, i) => {
    const x = insOf(r, m);
    const lg = x && ins ? ins.rankings.find((k) => k.league === x.league) : null;
    const best = m.p ? argmax(m.p) : -1;
    const head = `<div class="card-h"><span class="nr">${m.n}</span><div class="who"><h2>${esc(nameOf(m, x, 'home'))} – ${esc(nameOf(m, x, 'away'))}</h2><span class="lg">${x ? esc(x.leagueLabel) : ''}</span></div>
      <div class="picks"><div class="pk"><small>Lappu</small><span class="mini big" data-mini="${m.n}"></span></div>${ch && ch.kind === 'row' ? `<div class="pk"><small>Ehdotus</small>${sgBox(ch.signs[i], 'dark')}</div>` : ''}${best >= 0 ? `<div class="pk"><small>Todennäköisin</small>${sgBox(SG[best], '')}</div>` : ''}${m.result ? `<div class="pk"><small>Tulos</small>${sgBox(m.result, 'res')}</div>` : ''}</div></div>`;
    const lead = m.explain && m.explain.headline ? `<p class="lead tone-${esc(m.explain.tone || '')}">${esc(m.explain.headline)}</p>` : '';
    const cslip = `<div class="cslip noprint"><span class="cs-l">Lappuun:</span><span class="sbtns" role="group" aria-label="Ottelun ${m.n} merkit">${pickBtns(m)}</span></div>`;
    const probs = `${cslip}<div class="probs">${probRow('Oma arvio', m.p, m.basis === 'crowd' ? 'ei omaa arviota' : '', m.n)}${probRow('Kertoimet', m.market, '', m.n)}${probRow('Tilastomalli', m.model, '', m.n)}${probRow('Pelaajat', m.crowd, m.crowdEstimated ? 'arvio' : '', m.n)}</div>`;
    const flags = flagsFor(r, m, x).map(([k, t]) => `<li class="fl ${k}">${esc(t)}</li>`).join('');
    const teams = x
      ? `<div class="teams">${teamBlock('KOTI', nameOf(m, x, 'home'), x.home, x.homeAbsences, lg)}${teamBlock('VIERAS', nameOf(m, x, 'away'), x.away, x.awayAbsences, lg)}</div>`
      : '<p class="none">Tälle ottelulle ei ole sarjataulukko- eikä poissaolotietoja (esim. cup-ottelu tai sarja jota lähteet eivät kata).</p>';
    return `<article class="card" id="ottelu-${m.n}">${head}${lead}${probs}${flags ? `<ul class="flags">${flags}</ul>` : ''}${teams}</article>`;
  }).join('');
}

function renderNotes(r) {
  const ins = r.insights;
  const how = `<div class="how"><h2>Näin luet tämän</h2><ul>
    <li><b>Oma arvio</b>: kertoimista ja tilastomallista yhdistetty todennäköisyys. <b>Pelaajat</b>: muiden pelaajien rivit prosentteina. Jos oma arvio on selvästi suurempi kuin pelaajien, merkki on edullinen, koska sen osuessa voitto jaetaan harvempien kesken.</li>
    <li><b>Rivissä</b> on ehdotettu rivi, <b>todennäköisin</b> on pelkästään todennäköisin merkki. Ne voivat olla eri merkkejä.</li>
    <li><b>Kunto</b>: 5 viimeisestä ottelusta saadut pisteet (voitto 3, tasapeli 1), enintään 15. <b>Ennustettava / ailahteleva</b>: miten usein joukkue on tehnyt odotetun tuloksen sarjasijojen perusteella.</li>
    <li><b>UUSI</b>: poissaolo ilmestyi listalle viimeisen ${NEW_ABSENCE_HOURS} tunnin aikana. <b>AVAIN</b>: pelaaja on pelannut suuren osan joukkueen minuuteista (Valioliiga).</li></ul></div>`;
  const src = ins && ins.sources && ins.sources.length ? `<p class="links noprint">Lähteet: ${ins.sources.map((s) => link(s.url, s.label)).join(' · ')}</p>` : '';
  const notes = ins && ins.notes && ins.notes.length ? `<ul class="ins-notes">${ins.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : '';
  $('#notes').innerHTML = how + src + notes;
  $('#printed').textContent = `Tulostettu ${new Date().toLocaleString('fi-FI', { dateStyle: 'short', timeStyle: 'short' })}. Ihanus1.0 – ei takuuta voitosta, pelaa harkiten.`;
}

function render() {
  const r = cur();
  renderRounds();
  renderHead(r);
  loadSlip(r);
  renderSlip(r);
  renderFresh(r);
  renderOverview(r);
  renderCards(r);
  renderNotes(r);
  applySlip();
  watchHere();
  document.title = `Silmäys · ${r.label} · Ihanus1.0`;
}

/* ---------- Tekstikoko ---------- */
const SIZES = [16, 18, 20, 23, 26, 30];
function setSize(i) {
  const k = Math.max(0, Math.min(SIZES.length - 1, i));
  document.documentElement.style.fontSize = SIZES[k] + 'px';
  try { localStorage.setItem('ihanus-silmays-size', String(k)); } catch (_) { /* ei tallennusta */ }
  return k;
}
function initSize() {
  let k = 2;
  try { const s = localStorage.getItem('ihanus-silmays-size'); if (s !== null) k = Number(s); } catch (_) { /* ohitetaan */ }
  let cursor = setSize(Number.isFinite(k) ? k : 2);
  $('#fs-plus').addEventListener('click', () => { cursor = setSize(cursor + 1); });
  $('#fs-minus').addEventListener('click', () => { cursor = setSize(cursor - 1); });
  $('#print').addEventListener('click', () => window.print());
}

document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-pick]');
  if (!b) return;
  const [n, sg] = b.dataset.pick.split(':');
  toggleSign(n, sg);
});

function jump() {
  const h = decodeURIComponent(location.hash.slice(1));
  const el = h && document.getElementById(h);
  if (el) el.scrollIntoView({ block: 'start' });
}

async function main() {
  initSize();
  try {
    const res = await fetch('data/rounds.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    S.data = await res.json();
    const want = new URLSearchParams(location.search).get('round');
    S.roundId = (S.data.rounds.find((r) => r.id === want) || defaultRound(S.data.rounds) || S.data.rounds[0]).id;
    render();
    jump();
  } catch (e) {
    $('#sub').innerHTML = `<b class="bad">Tietoja ei saatu ladattua.</b> Päivitä sivu. (${esc(e.message)})`;
  }
}
main();
