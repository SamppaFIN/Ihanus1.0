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

/* Pelipaikat: lyhenteet (kuten käsin tehdyssä lomakkeessa) */
const POS_LEGEND = [['MV', 'maalivahti'], ['OP', 'oikea puolustaja'], ['KP', 'keskipuolustaja (toppari)'], ['VP', 'vasen puolustaja'], ['KK', 'keskikenttä'], ['OH', 'oikea laitahyökkääjä'], ['VH', 'vasen laitahyökkääjä'], ['KH', 'keskushyökkääjä'], ['K', 'kärki'], ['P', 'puolustaja (tarkempaa paikkaa ei tiedossa)'], ['H', 'hyökkääjä (tarkempaa paikkaa ei tiedossa)']];
const POS_FROM_FI = { maalivahti: 'MV', puolustaja: 'P', keskipuolustaja: 'KP', 'vasen puolustaja': 'VP', 'oikea puolustaja': 'OP', 'vasen laitapuolustaja': 'VP', 'oikea laitapuolustaja': 'OP', keskikenttäpelaaja: 'KK', 'puolustava keskikenttä': 'KK', 'hyökkäävä keskikenttä': 'KK', 'vasen laitahyökkääjä': 'VH', 'oikea laitahyökkääjä': 'OH', 'vasen laitakeskikenttä': 'VH', 'oikea laitakeskikenttä': 'OH', keskushyökkääjä: 'KH', hyökkääjä: 'H' };
const posAbbr = (a) => a.pos || POS_FROM_FI[String(a.position || '').toLowerCase()] || '–';
const SRC_SHORT = { FPL: 'FPL', FotMob: 'FotMob', Transfermarkt: 'Transfermarkt' };

/** Vamman laatu (Transfermarkt, englanniksi) suomeksi */
const TM_BODY = [[/cruciate/, 'ristisidevamma'], [/achilles/, 'akillesjännevamma'], [/hamstring/, 'takareisivamma'], [/knee/, 'polvivamma'], [/ankle/, 'nilkkavamma'], [/groin|adductor/, 'nivusvamma'], [/hip/, 'lonkkavamma'], [/thigh/, 'reisivamma'], [/calf/, 'pohjevamma'], [/shin/, 'säärivamma'], [/heel/, 'kantapäävamma'], [/foot|toe|metatars/, 'jalkavamma'], [/muscle|muscular/, 'lihasvamma'], [/hernia/, 'nivustyrä'], [/menisc/, 'nivelkierukkavamma'], [/shoulder/, 'olkapäävamma'], [/concuss/, 'aivotärähdys'], [/back/, 'selkävamma'], [/^ill\b|illness|virus|flu\b/, 'sairaus'], [/knock/, 'isku'], [/unknown/, 'vamma (laatu tuntematon)']];
function bodyFi(en) {
  const t = String(en || '').toLowerCase();
  const hit = TM_BODY.find(([re]) => re.test(t));
  if (!hit) return en || '';
  return hit[1] + (/surgery/.test(t) ? ' (leikkaus)' : '');
}
/** Mitä on vialla: ensisijaisen lähteen sanoin, tarkennettuna Transfermarktin vammalla jos lähde ei kerro syytä */
function whatFi(a) {
  if (a.kind === 'suspension') return 'pelikielto';
  if (a.source === 'Transfermarkt') return bodyFi(a.injury || a.reason);
  const w = reasonFi(a)[0];
  if (a.injury && (!w || /syytä ei ilmoitettu|^poissa$|^vamma \(ei tarkennettu\)$/.test(w))) return bodyFi(a.injury);
  return w;
}
/** Lähteen oma paluuarvio suomeksi: [teksti, lähde] */
function retFi(src, raw) {
  if (!raw) return null;
  if (src === 'Transfermarkt') return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? dateFi(raw) : raw;
  const t = /^Suspended/i.test(raw) ? reasonFi({ source: 'FPL', reason: raw })[1] : src === 'FotMob' ? reasonFi({ source: 'FotMob', kind: 'injury', reason: `Unavailable – expected return: ${raw}` })[1] : reasonFi({ source: 'FPL', reason: `Injury - ${raw}` })[1];
  return t.replace(/^palaa (arviolta )?/, '').replace(/^paluupäivä tuntematon$/, 'tuntematon');
}
const SRC_ABBR = { FPL: 'FPL', FotMob: 'FotMob', Transfermarkt: 'TM' };
/** Paluuarvio lähteittäin; samat arviot yhdistetään */
function returnsFi(a) {
  const ret = a.ret && Object.keys(a.ret).length ? a.ret : a.returns ? { [a.source]: a.returns } : {};
  const by = new Map();
  for (const k of ['Transfermarkt', 'FotMob', 'FPL']) {
    const t = ret[k] ? retFi(k, ret[k]) : null;
    if (t) by.set(t, [...(by.get(t) || []), SRC_ABBR[k]]);
  }
  return [...by].map(([t, ks]) => `${esc(t)} <i class="rs">(${ks.join(', ')})</i>`).join(' · ');
}
function srcLinks(a) {
  const list = a.sources && a.sources.length ? a.sources : [{ name: a.source, url: '' }];
  return list.map((x) => (x.url ? `<a class="src" href="${esc(safeUrl(x.url))}" target="_blank" rel="noopener noreferrer">${esc(SRC_SHORT[x.name] || x.name)}</a>` : `<span class="src">${esc(SRC_SHORT[x.name] || x.name)}</span>`)).join(' ');
}
/** Mistä lähteistä tämän sarjan poissaolot on tarkistettu (tyhjä lista ≠ "ei tietoa") */
function absSourceNames(ins, x) {
  if (!ins || !ins.sources || !x) return [];
  const out = [];
  for (const s of ins.sources) {
    if (s.part !== 'absences') continue;
    const l = String(s.label);
    const name = /^Fantasy/.test(l) ? 'FPL' : /^FotMob/.test(l) ? 'FotMob' : /^Transfermarkt/.test(l) ? 'Transfermarkt' : null;
    if (!name) continue;
    if (name === 'FPL' ? x.league === 'england/premier-league' : l.includes(x.leagueLabel)) out.push(name);
  }
  return [...new Set(out)];
}

/** Poissaolotaulukko: pelaaja, pelipaikka (lyhenne), tärkeys 1–10, tila, päivämäärä, paluu ja lähteet linkkeinä. */
function absTable(list, srcNames) {
  if (list == null) return '<p class="none">Poissaolotietoa ei ole saatavilla tästä sarjasta.</p>';
  if (!list.length) return `<p class="none ok">Ei poissaoloja${srcNames && srcNames.length ? ` (tarkistettu: ${esc(srcNames.join(', '))})` : ''}.</p>`;
  const sorted = [...list].sort((a, b) => (b.importance ?? -1) - (a.importance ?? -1));
  const rows = sorted.map((a) => {
    const flags = [isNew(a) ? '<span class="tag new">UUSI</span>' : '', isKey(a) ? '<span class="tag key">AVAIN</span>' : '', a.kind === 'suspension' ? '<span class="tag sus">PELIKIELTO</span>' : '', a.kind === 'doubtful' ? '<span class="tag dbt">EPÄVARMA</span>' : ''].join('');
    const imp = a.importance != null ? `<b>${a.importance}</b><small>/10</small>` : '–';
    const ret = returnsFi(a);
    const what = [esc(whatFi(a)), a.since ? `lisätty ${esc(fdate(a.since))}` : ''].filter(Boolean).join(' · ');
    return `<tr><td class="pl"><b>${esc(a.player)}</b> ${flags}<small>${what}</small>${ret ? `<small>Paluu: ${ret}</small>` : ''}<small class="srcs">Lähde: ${srcLinks(a)}</small></td><td class="po" title="${esc(a.position || '')}">${esc(posAbbr(a))}</td><td class="im" title="${a.importance != null ? esc(impWord(a)) : 'ei peliaikatietoa'}">${imp}</td></tr>`;
  }).join('');
  return `<div class="tw"><table class="at"><thead><tr><th>Pelaaja</th><th title="Pelipaikka">Paikka</th><th title="Tärkeys 1–10, 10 = paras ja tärkein">Tärk.</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

/** Vastustajan sija ottelupäivänä: kokonais / koti- tai vierastaulukko (sen mukaan missä ottelu pelattiin) */
function posPair(l) {
  const tot = l.oppPos ? l.oppPos : '–';
  const ven = l.oppVenuePos ? l.oppVenuePos : '–';
  const where = l.oppVenue === 'K' ? 'koti' : 'vieras';
  return `<span class="pp" title="Vastustaja ottelupäivänä: ${tot}. kokonaistaulukossa, ${ven}. ${where}taulukossa">${tot}/${ven}</span>`;
}
const UPSET_TAG = { upset_win: ['yllätysvoitto', 'good'], upset_loss: ['yllätystappio', 'warn'], draw_weaker: ['yllätystasapeli', 'warn'] };
function matchRows(lines, tags) {
  return lines.map((l) => {
    const w = RES_WORD[l.res];
    const tg = tags && UPSET_TAG[l.cls] ? `<span class="q-tag ${UPSET_TAG[l.cls][1]}">${UPSET_TAG[l.cls][0]}</span>` : '';
    return `<tr><td>${esc(fdate(l.date))}</td><td>${l.venue === 'K' ? 'Koti' : 'Vieras'}</td><td class="opp">${esc(l.opp)} ${posPair(l)}</td><td class="sc"><span class="res ${l.res}">${w}</span> ${l.gf}–${l.ga}${l.ot ? ' <small>(JA)</small>' : ''}${tg ? `<br>${tg}` : ''}</td></tr>`;
  }).join('');
}
const l5Head = '<thead><tr><th>Pvm</th><th>Paikka</th><th>Vastustaja <small>(tot/koti tai vieras)</small></th><th>Tulos</th></tr></thead>';
function last5(t) {
  return `<div class="tw"><table class="l5"><caption class="sr">Viimeiset 5 ottelua</caption>${l5Head}<tbody>${matchRows(t.last10.slice(0, 5), true)}</tbody></table></div><p class="foot-note">Sulkeissa vastustajan sija ottelupäivänä: <b>kokonais/koti- tai vierastaulukko</b> (1/2 = kokonaistaulukossa 1., vierastaulukossa 2.).</p>`;
}
/** Koko kauden yllätykset samalla rivimuodolla */
function upsetsBlock(t) {
  const ups = (t.upsets || []).filter((l) => l.cls === 'upset_win' || l.cls === 'upset_loss');
  if (!ups.length) return '';
  return `<details class="ups-d"><summary>Kauden yllätykset (${ups.length})</summary><div class="tw"><table class="l5"><caption class="sr">Kauden yllätykset</caption>${l5Head}<tbody>${matchRows(ups, true)}</tbody></table></div></details>`;
}
/** Luonteen perustelu: koko kausi (viimeiset 10 painotettu) + viimeiset 10 sellaisenaan */
function charLine(t) {
  const sc = t.seasonChar;
  const l10 = `viim. 10: ${t.expected} odotettua tulosta, ${t.surprises} yllätystä, ${t.drawsWeaker} tasapeliä heikomman kanssa`;
  if (!sc) return l10;
  return `koko kausi (${sc.rated} ottelua, viim. 10 painotettu): ${sc.surprises} yllätystä, ${sc.drawsWeaker} tasapeliä heikomman kanssa, ${sc.expected} odotettua tulosta<br><small>${l10}</small>`;
}

function teamBlock(role, name, t, abs, lg, srcNames) {
  const head = `<h3><span class="role">${role}</span> ${esc(name)}</h3>`;
  if (!t) return `<div class="team"><div class="box bx-stat">${head}<p class="none">Sarjataulukkotietoa ei saatu.</p></div><div class="box bx-abs"><h4>Poissa</h4>${absTable(abs, srcNames)}</div></div>`;
  const ch = characterOf(t, lg);
  const form = t.last10.slice(0, 5).reverse().map((l) => `<i class="fd ${l.res}" title="${esc(RES_WORD[l.res])} ${l.gf}–${l.ga} (${esc(l.opp)})">${l.res}</i>`).join('');
  const hockeyNote = t.last10.some((l) => l.ot) ? '<p class="foot-note">JA = ratkesi jatkoajalla; Vakiossa lasketaan tasapeliksi.</p>' : '';
  return `<div class="team">
    <div class="box bx-stat">${head}
      ${recTable(t, role)}
      <div class="kv"><span>Kunto</span><span class="formline"><span class="fds" aria-label="Viimeiset 5 tulosta, vanhin ensin">${form}</span> <b>${t.formPts}/${t.formMax} p · ${formWord(t)}</b></span></div>
      <div class="kv"><span>Luonne</span><span>${ch ? `<b class="char ${ch[1]}">${ch[0]}</b> · ` : ''}${charLine(t)}</span></div>
      ${upsetsBlock(t)}
    </div>
    <div class="box bx-last"><h4>Viimeiset 5 ottelua</h4>${last5(t)}${hockeyNote}</div>
    <div class="box bx-abs"><h4>Poissa${abs && abs.length ? ` (${abs.length})` : ''}</h4>${absTable(abs, srcNames)}</div>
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
    if (!embedMode()) history.replaceState(null, '', `?round=${encodeURIComponent(S.roundId)}`);
    toParent({ type: 'round', id: S.roundId });
    render();
    window.scrollTo({ top: 0 });
  }));
}

function renderHead(r) {
  const so = $('#standalone');
  if (so) so.href = `index.html?round=${encodeURIComponent(r.id)}`;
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

/* ---------- Upotus pääsivulle (iframe): side = pieni sivupaneeli, peek = pieni alapalkki, full = koko setti ---------- */
const embedMode = () => document.documentElement.getAttribute('data-embed') || '';
const isSmallEmbed = () => embedMode() === 'side' || embedMode() === 'peek';
function toParent(msg) {
  if (window.parent === window) return;
  try { window.parent.postMessage({ ihanus: 1, ...msg }, location.origin); } catch (_) { /* ei vanhempaa */ }
}
function gotoMatch(n) {
  const el = document.getElementById(`ottelu-${n}`);
  if (el) el.scrollIntoView({ block: 'start' });
}
window.addEventListener('message', (e) => {
  if (e.source !== window.parent || e.origin !== location.origin || !e.data || e.data.ihanus !== 1) return;
  const d = e.data;
  if (d.type === 'mode' && ['side', 'peek', 'full'].includes(d.mode)) {
    document.documentElement.setAttribute('data-embed', d.mode);
    if (d.mode === 'full' && d.n) setTimeout(() => gotoMatch(d.n), 60);
    if (d.mode === 'full' && !d.n) window.scrollTo({ top: 0 });
  } else if (d.type === 'round' && S.data && d.id !== S.roundId && S.data.rounds.some((r) => r.id === d.id)) {
    S.roundId = d.id;
    render();
  }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && embedMode() === 'full') toParent({ type: 'close' }); });
/* Pienessä upotuksessa ottelun numero/nimi/ruutu avaa koko setin kyseisestä ottelusta */
document.addEventListener('click', (e) => {
  if (!isSmallEmbed()) return;
  const a = e.target.closest && e.target.closest('a[href^="#ottelu-"]');
  if (!a) return;
  e.preventDefault();
  toParent({ type: 'open', n: a.getAttribute('href').slice(8) });
}, true);

/* ---------- Vetolappu: muokattava rivilappu (tallentuu selaimeen kierroksittain) ---------- */
const slipKey = (id) => `ihanus-slip-v1-${id}`;
const LIB = () => window.IhanusSlip || null;

/* ---------- Valistunut arvaus: lappu täytetään datasta heti, kuten kokenut veikkaaja tekisi ----------
   1) joka ottelussa todennäköisin merkki (oma arvio), lievästi pelaajien aliarvostamiin merkkeihin kallistuen
   2) budjetti käytetään varmistamalla (tuplat/triplat) ne ottelut, joissa suosikki on epävarmin; avainpoissaolot,
      uudet poissaolot, ailahtelevat joukkueet ja mallin ja kertoimien ristiriita tekevät ottelusta "tuplattavamman"
   Valinta maksimoi "kaikki oikein" -todennäköisyyden kasvun per rivimäärän kasvu. */
const BUDGETS = [2, 5, 10, 20, 30, 50, 100];
function getBudget() {
  try { const v = Number(localStorage.getItem('ihanus-budget-v1')); if (BUDGETS.includes(v)) return v; } catch (_) { /* ei tallennusta */ }
  return 10;
}
function storeBudget(v) { try { localStorage.setItem('ihanus-budget-v1', String(v)); } catch (_) { /* ei tallennusta */ } }

function shakiness(r, m) {
  const x = insOf(r, m);
  let k = 1;
  if (x) {
    const key = (l) => (l || []).filter(isKey).length;
    k += 0.2 * Math.min(2, key(x.homeAbsences)) + 0.2 * Math.min(2, key(x.awayAbsences));
    k += Math.min(0.2, 0.1 * [...(x.homeAbsences || []), ...(x.awayAbsences || [])].filter(isNew).length);
    k += Math.min(0.4, 0.03 * (((x.home && x.home.volatility) || 0) + ((x.away && x.away.volatility) || 0)));
  }
  if (m.model && m.market && Math.max(...m.model.map((v, i) => Math.abs(v - m.market[i]))) >= 0.2) k += 0.25;
  return Math.min(k, 1.9);
}

function guessState(r, budget) {
  const ms = r.matches;
  const P = ms.map((m) => m.p || m.crowd || null);
  if (!P.some(Boolean)) return null;
  const price = r.rowPriceEur || 0.25;
  const maxRows = Math.max(1, Math.floor(budget / price + 1e-9));
  const W = ms.map((m) => (m.p && m.crowd ? SG.map((_, s) => Math.min(1.5, Math.max(0.7, Math.pow(m.p[s] / Math.max(m.crowd[s], 0.01), 0.35)))) : [1, 1, 1]));
  const K = ms.map((m) => shakiness(r, m));
  const sets = ms.map((_, i) => {
    if (!P[i]) return [];
    let best = 0;
    P[i].forEach((p, s) => { if (p * W[i][s] > P[i][best] * W[i][best]) best = s; });
    return [best];
  });
  const cov = ms.map((_, i) => (P[i] ? P[i][sets[i][0]] : 1));
  const rowsOf = () => sets.reduce((a, x) => a * Math.max(1, x.length), 1);
  for (;;) {
    const rows = rowsOf();
    let pick = null;
    ms.forEach((_, i) => {
      if (!P[i]) return;
      const k = sets[i].length;
      if (k >= 3 || (rows / k) * (k + 1) > maxRows + 1e-9) return;
      if (k === 2 && cov[i] >= 0.8) return;               // tripla vain aidosti avoimeen otteluun
      const tri = k === 2 ? 0.55 : 1;                     // veikkaaja tuplaa mieluummin kuin triplaa
      P[i].forEach((p, s) => {
        if (sets[i].includes(s) || p < 0.06) return;
        const sc = (Math.log((cov[i] + p) / cov[i]) * W[i][s] * K[i] * tri) / Math.log((k + 1) / k);
        if (!pick || sc > pick.sc) pick = { i, s, p, sc };
      });
    });
    if (!pick) break;
    sets[pick.i].push(pick.s);
    cov[pick.i] += pick.p;
  }
  const state = {};
  const hedged = [];
  ms.forEach((m, i) => { state[m.n] = SG.filter((_, s) => sets[i].includes(s)); if (sets[i].length > 1) hedged.push(m.n); });
  return { state, hedged, rows: rowsOf(), budget };
}

function loadSlip(r) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(slipKey(r.id)) || 'null'); } catch (_) { /* ei tallennusta */ }
  const sug = chosenSigns(r);
  const g = guessState(r, getBudget());
  const state = {};
  r.matches.forEach((m, i) => {
    const s0 = saved && saved.s && saved.s[m.n];
    state[m.n] = Array.isArray(s0) ? SG.filter((x) => s0.includes(x)) : (g ? g.state[m.n] : (sug ? [sug.signs[i]] : []));
  });
  const sugState = sug ? Object.fromEntries(r.matches.map((m, i) => [m.n, [sug.signs[i]]])) : null;
  S.slip = { id: r.id, state, edited: !!saved, guess: g, sug: sug ? Object.fromEntries(r.matches.map((m, i) => [m.n, sug.signs[i]])) : {}, sugKind: sug ? sug.kind : null, sugState };
  // Moottori selaimessa: tarvitsee potti- ja rivimallin sekä jokaisen ottelun oman arvion ja pelijakauman
  const lib = LIB();
  S.env = lib && r.ev && r.matches.every((m) => m.p && m.crowd)
    ? { p: r.matches.map((m) => m.p), q: r.matches.map((m) => m.crowd), pLow: r.matches.every((m) => m.pLow) ? r.matches.map((m) => m.pLow) : null, cfg: r.ev.cfg, lowFactor: r.ev.lowFactor }
    : null;
  S.cache = new Map();
}

function saveSlip() {
  S.slip.edited = true;
  try { localStorage.setItem(slipKey(S.slip.id), JSON.stringify({ s: S.slip.state, t: Date.now() })); } catch (_) { /* ei tallennusta */ }
}

function setSigns(n, signs) {
  S.slip.state[n] = SG.filter((x) => signs.includes(x));
  saveSlip();
  applySlip();
}

function toggleSign(n, sg) {
  const cur = S.slip.state[n] || [];
  setSigns(n, cur.includes(sg) ? cur.filter((x) => x !== sg) : [...cur, sg]);
}

function resetSlip(mode) {
  const r = cur();
  if (mode === 'engine') {
    if (!S.slip.sugState) { flash('Moottorin ehdottamaa riviä ei ole tälle kierrokselle'); return; }
    r.matches.forEach((m) => { S.slip.state[m.n] = [...S.slip.sugState[m.n]]; });
    saveSlip();
    applySlip();
    return;
  }
  if (mode === 'clear') r.matches.forEach((m) => { S.slip.state[m.n] = []; });
  else {
    try { localStorage.removeItem(slipKey(r.id)); } catch (_) { /* ei tallennusta */ }
    loadSlip(r);
    S.slip.edited = false;
  }
  if (mode === 'clear') saveSlip();
  applySlip();
}

/* ---------- Tunnusluvut ---------- */
const eur = (x) => `${nf(Math.abs(x) >= 1000 ? 0 : 2).format(x)}\u00a0€`;
const pctTxt = (x) => `${nf(0).format(Math.round(x * 100))} %`;
const timesTxt = (x) => `×${nf(1).format(x)}`;
const probTxt = (p) => (p >= 0.05 ? `${nf(1).format(p * 100)}\u00a0%` : p > 0 ? `1\u2009/\u2009${nf(0).format(Math.round(1 / p))}` : '0');
const sgnEur = (x) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${eur(Math.abs(x))}`;

/** Perusluvut: puuttuvat valinnat, rivit (tulo), hinta */
function slipBasics(r, state) {
  const missing = r.matches.filter((m) => !(state[m.n] || []).length).map((m) => m.n);
  const rows = missing.length ? 0 : r.matches.reduce((a, m) => a * state[m.n].length, 1);
  return { missing, rows, cost: rows * (r.rowPriceEur || 0), filled: r.matches.length - missing.length };
}

/** Tarkat tunnusluvut moottorilla (muistissa välimuistissa); null jos ei laskettavissa */
function statsFor(r, state) {
  const lib = LIB();
  if (!lib || !S.env) return null;
  const sel = r.matches.map((m) => state[m.n] || []);
  const key = sel.map((a) => a.join('')).join('|');
  if (S.cache.has(key)) return S.cache.get(key);
  let st = null;
  try { st = lib.slipStats(lib.toSelection(sel), S.env); } catch (_) { st = null; }
  S.cache.set(key, st);
  return st;
}

/** P(lapussa vähintään n−k ottelua oikein), k = 0..3: ottelun osumatodennäköisyys on valittujen merkkien oman arvion summa (Poisson-binomijakauma) */
function hitDist(r, state) {
  if (!r.matches.every((m) => m.p)) return null;
  let d = [1];
  r.matches.forEach((m) => {
    const h = (state[m.n] || []).reduce((a, sg) => a + m.p[SG.indexOf(sg)], 0);
    const nx = new Array(d.length + 1).fill(0);
    d.forEach((v, j) => { nx[j] += v * (1 - h); nx[j + 1] += v * h; });
    d = nx;
  });
  const n = r.matches.length;
  return [0, 1, 2, 3].map((k) => d.slice(n - k).reduce((a, v) => a + v, 0));
}

/** Pitkä (sivu) ja lyhyt (kapea paneeli) teksti; CSS valitsee */
const lsx = (long, short) => `<span class="lxl">${long}</span><span class="lxs">${short}</span>`;
const VS = lsx('varovasti', 'varov.');

function tile(label, value, sub, cls) {
  return `<div class="tl${cls ? ' ' + cls : ''}"><span class="tl-k">${label}</span><span class="tl-v">${value}</span>${sub ? `<span class="tl-s">${sub}</span>` : ''}</div>`;
}

function statsHtml(r) {
  const b = slipBasics(r, S.slip.state);
  if (b.missing.length) return `<div class="tiles"><div class="tl wide warnbox">Valinta puuttuu otteluista: <b class="bad">${b.missing.join(', ')}</b> (${b.filled}/${r.matches.length} valittu)</div></div>`;
  const out = [tile('Rivejä', nf(0).format(b.rows), `hinta ${eur(b.cost)}`)];
  const st = statsFor(r, S.slip.state);
  if (!S.env) {
    // Odotettua voittoa lasketaan vain 13 ottelun Vakiolle; osumatodennäköisyydet saa silti kaikille peleille
    const n = r.matches.length;
    const dist = hitDist(r, S.slip.state);
    out.push(tile('Odotettu voitto', '–', n === 13 ? 'ei laskettavissa (pelijakauma puuttuu)' : `lasketaan vain 13 ottelun Vakiolle (tässä ${n})`));
    if (dist) {
      out.push(tile(`${n} oikein`, probTxt(dist[0]), '<span class="x">todennäköisyys</span>'));
      for (let k = 1; k <= 3; k++) out.push(tile(`Vähintään ${n - k}`, probTxt(dist[k]), ''));
    }
  } else if (!st) {
    out.push(tile('Tunnusluvut', '–', `Järjestelmä on liian iso tarkkaan laskentaan (yli ${nf(0).format(LIB().MAX_EVAL_ROWS)} riviä).`, 'wide'));
  } else {
    const lowEv = st.roiLow != null ? st.roiLow * st.costEur : null;
    out.push(tile(lsx('Odotettu voitto', 'Odot. voitto'), eur(st.evEur), lowEv != null ? `${VS} ${eur(lowEv)}` : ''));
    out.push(tile(lsx('Palautus / panos', 'Palautus'), pctTxt(st.roi), st.roiLow != null ? `${VS} ${pctTxt(st.roiLow)}` : ''));
    out.push(tile('Arvokerroin', timesTxt(st.valueMultiple), st.valueMultipleLow != null ? `${VS} ${timesTxt(st.valueMultipleLow)}<span class="x"> · keskirivi ×1,0</span>` : 'keskirivi ×1,0'));
    out.push(tile('13 oikein', probTxt(st.pAtLeast[0]), '<span class="x">todennäköisyys</span>'));
    out.push(tile('Vähintään 12', probTxt(st.pAtLeast[1]), ''));
    out.push(tile('Vähintään 11', probTxt(st.pAtLeast[2]), ''));
    out.push(tile('Vähintään 10', probTxt(st.pAtLeast[3]), ''));
    // vertailu ehdotettuun riviin
    if (S.slip.sugState) {
      const bs = statsFor(r, S.slip.sugState);
      const bb = slipBasics(r, S.slip.sugState);
      if (bs && (bb.rows !== b.rows || Math.abs(bs.evEur - st.evEur) > 1e-9)) {
        const d = st.evEur - bs.evEur;
        out.push(tile('Ehdotettuun riviin verrattuna', `<span class="${d >= 0 ? 'up' : 'down'}">${sgnEur(d)}</span>`, `<span class="x">odotettu voitto · </span>hinta ${sgnEur(b.cost - bb.cost)}`, 'wide'));
      }
    }
  }
  return `<div class="tiles">${out.join('')}</div>`;
}

const signsText = (n) => ((S.slip.state[n] || []).join('') || '–');

function pickBtns(m) {
  return SG.map((sg) => `<button type="button" class="pkb" data-pick="${m.n}:${sg}" aria-pressed="false" aria-label="Ottelu ${m.n}, ${esc(SIGN_WORD[sg])}"><span>${sg}</span></button>`).join('');
}

/** Minimapin pieni nappi: merkki + oma arvio prosentteina; tähti = pelaajat aliarvostavat tätä merkkiä */
function miniBtns(m) {
  return SG.map((sg, i) => {
    const pp = m.p ? pct(m.p[i]) : '';
    const val = m.ratio && m.ratio[i] >= 1.15;
    return `<button type="button" class="mpk${val ? ' val' : ''}" data-pick="${m.n}:${sg}" aria-pressed="false" aria-label="Ottelu ${m.n}, ${esc(SIGN_WORD[sg])}${pp ? `, oma arvio ${pp} prosenttia` : ''}${val ? ', pelaajat aliarvostavat' : ''}"><b>${sg}</b><small>${pp}${val ? '★' : ''}</small></button>`;
  }).join('');
}

const budSelect = (cls) => `<label class="bud ${cls}"><span class="lxl">Budjetti</span><select class="bud-sel" aria-label="Budjetti euroina">${BUDGETS.map((b) => `<option value="${b}">${b} €</option>`).join('')}</select></label>`;

const ACTIONS = `<button type="button" class="btn small" data-act="guess" title="Täytä lappu datasta: todennäköisimmät merkit, budjetti varmistuksiin">Arvaus</button><button type="button" class="btn small pg-only" data-act="engine" title="Moottorin ehdottama yksittäinen arvorivi">Ehdotettu rivi</button><button type="button" class="btn small" data-act="clear">Tyhjennä</button><button type="button" class="btn small" data-act="add" aria-label="Lisää paras merkki" title="Lisää se merkki, joka kasvattaa odotettua voittoa eniten per lisäeuro">${lsx('+ Paras merkki', '+ Paras')}</button><button type="button" class="btn small" data-act="rem" aria-label="Poista heikoin merkki" title="Poista se merkki, joka menettää vähiten odotettua voittoa per säästetty euro">${lsx('− Heikoin merkki', '− Heikoin')}</button><button type="button" class="btn small cp-act" data-act="copy">Kopioi</button>${budSelect('bud-act')}<span class="slip-msg" role="status"></span>`;

function renderSlip(r) {
  const el = $('#slip');
  const rows = r.matches.map((m) => {
    const x = insOf(r, m);
    return `<li class="srow" data-row="${m.n}"><a class="sn" href="#ottelu-${m.n}" aria-label="Siirry otteluun ${m.n}">${m.n}</a><a class="stm" href="#ottelu-${m.n}"><span>${esc(nameOf(m, x, 'home'))} – ${esc(nameOf(m, x, 'away'))}</span><small class="cov" data-cov="${m.n}"></small></a><span class="sbtns" role="group" aria-label="Ottelun ${m.n} merkit">${pickBtns(m)}</span></li>`;
  }).join('');
  const sugNote = S.slip.guess
    ? 'Lähtötilanne on valistunut arvaus datasta; budjetin voi vaihtaa ja arvauksen tehdä uudelleen.'
    : S.slip.sugKind === 'prob' ? 'Lähtötilanne on kunkin ottelun todennäköisin merkki.' : 'Rivisuositusta ei ole: valitse merkit itse.';
  /* Ruudulla lappu on vain oikeassa reunassa / alapaneelissa; tämä osio näkyy vain tulosteessa (sivu 1) */
  el.innerHTML = `<h2 id="h-slip">Vetolappu <span class="state noprint" id="slip-state"></span></h2>
    <div class="stats-slot"></div>
    <p class="gnote"></p>
    <ol class="slip">${rows}</ol>`;
  $('#why').innerHTML = `<details class="why noprint"><summary>Mitä luvut ja arvaus tarkoittavat</summary>
    <p class="gnote"></p>
    <p>Vetolappu on oikealla (puhelimessa alapaneelissa): napauta merkkiä valitaksesi tai poistaaksesi sen. Useampi merkki samassa ottelussa on systeemi: rivien määrä ja hinta kasvavat, luvut päivittyvät heti. Pienet luvut merkkien alla ovat oman arvion prosentit, ★ = pelaajat aliarvostavat merkkiä, piste = moottorin ehdottama (arvokkain) merkki. ${esc(sugNote)} Lappu tallentuu tähän selaimeen.</p>
    <ul>
      <li><b>Odotettu voitto</b>: keskimäärin kuinka paljon tämä lappu voittaa euroina, kun otetaan huomioon sekä osumatodennäköisyys että se, kuinka monen kanssa potti jaetaan. <b>Palautus / panos</b> on sama jaettuna hinnalla (100 % = panos tulee keskimäärin takaisin). <b>Varovasti</b> = luottamus omaan arvioon puolitettu ja muita pelaajia 1,5 kertaa enemmän.</li>
      <li><b>Arvokerroin</b>: lapun rivin odotettu voitto suhteessa keskimääräiseen riviin (×1,0).</li>
      <li><b>13 / 12 / 11 / 10 oikein</b>: todennäköisyys, että jokin lapun rivi osuu vähintään näin monta ottelua oikein. Muodossa 1 / N = keskimäärin kerran N:stä.</li>
      <li>Luvut ovat arvioita eivätkä takaa voittoa. Voittoluokkien jako-osuudet ja potit ovat oletuksia (katso README).</li></ul></details>`;

  // Minimap (alareunassa / reunapalkissa): pienoislappu, tunnusluvut ja pikatyökalut
  $('#dock').innerHTML = `<div class="dock-grip" id="dock-grip" role="separator" aria-orientation="horizontal" aria-label="Säädä paneelin korkeutta (nuolet ylös ja alas)" tabindex="0"></div>
    <div class="dock-head"><button type="button" class="btn small dock-toggle" id="dock-toggle" aria-expanded="false" aria-controls="dock-body">Lappu ▲</button><button type="button" class="btn small cp-head" data-act="copy">Kopioi</button>${budSelect('bud-head')}<span class="dock-title">Vetolappu</span><span id="dock-sum" class="dock-sum"></span><button type="button" class="btn small dock-expand" id="dock-expand" aria-label="Avaa koko Silmäys">Avaa ⤢</button></div>
    <div class="dock-cells" id="dock-cells">${r.matches.map((m) => `<a class="dc" href="#ottelu-${m.n}" data-dc="${m.n}" aria-label="Ottelu ${m.n}"><span class="dn">${m.n}</span><span class="ds" data-mini="${m.n}"></span></a>`).join('')}</div>
    <div class="dock-body" id="dock-body">
      <div class="mm-rows">${r.matches.map((m) => {
        const x = insOf(r, m);
        return `<div class="mr" data-dc="${m.n}"><a class="mn" href="#ottelu-${m.n}" aria-label="Siirry otteluun ${m.n}">${m.n}</a><a class="mt" href="#ottelu-${m.n}">${esc(nameOf(m, x, 'home'))} – ${esc(nameOf(m, x, 'away'))}</a><span class="mb" role="group" aria-label="Ottelun ${m.n} merkit">${miniBtns(m)}</span></div>`;
      }).join('')}<p class="mm-key">Pienet luvut: oma arvio %. ★ = pelaajat aliarvostavat. • = moottorin ehdotus.</p></div>
      <div class="stats-slot compact"></div>
      <div class="slip-actions mm-actions">${ACTIONS}</div>
    </div>`;
  $('#dock-toggle').addEventListener('click', () => setDock(!$('#dock').classList.contains('open')));
  $('#dock-expand').addEventListener('click', () => toParent({ type: 'open' }));
  initGrip();
  const pref = dockPref();
  setDockH(pref.h, false);
  setDock(pref.open, false);
}

/* Paneelin tila: auki/kiinni ja korkeus (% ruudusta) muistetaan; oletuksena auki, jotta lappu ja sivu näkyvät yhtä aikaa */
function dockPref() {
  let v = null;
  try { v = JSON.parse(localStorage.getItem('ihanus-dock-v2') || 'null'); } catch (_) { /* ei tallennusta */ }
  return { open: v && typeof v.open === 'boolean' ? v.open : true, h: v && Number.isFinite(v.h) ? v.h : 56 };
}

function saveDockPref() {
  if (isSmallEmbed()) return;
  try { localStorage.setItem('ihanus-dock-v2', JSON.stringify({ open: $('#dock').classList.contains('open'), h: DOCK.h })); } catch (_) { /* ei tallennusta */ }
}

const DOCK = { h: 56 };

function setDockH(h, save = true) {
  DOCK.h = Math.max(24, Math.min(86, Math.round(h)));
  document.documentElement.style.setProperty('--dock-h', String(DOCK.h));
  if (save) saveDockPref();
}

function setDock(open, save = true) {
  const d = $('#dock');
  d.classList.toggle('open', open);
  const t = $('#dock-toggle');
  if (t) { t.setAttribute('aria-expanded', String(open)); t.textContent = open ? 'Pienennä ▼' : 'Lappu ▲'; }
  document.body.classList.toggle('dock-open', open);
  if (save) saveDockPref();
}

/** Vedettävä kahva: paneelin yläreuna seuraa sormea; nuolinäppäimet säätävät 5 % */
function initGrip() {
  const g = $('#dock-grip');
  let drag = false;
  g.addEventListener('pointerdown', (e) => {
    drag = true;
    g.setPointerCapture(e.pointerId);
    if (!$('#dock').classList.contains('open')) setDock(true, false);
    e.preventDefault();
  });
  g.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    setDockH(((vh - e.clientY) / vh) * 100, false);
  });
  const end = () => { if (drag) { drag = false; saveDockPref(); } };
  g.addEventListener('pointerup', end);
  g.addEventListener('pointercancel', end);
  g.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp') { setDockH(DOCK.h + 5); e.preventDefault(); }
    if (e.key === 'ArrowDown') { setDockH(DOCK.h - 5); e.preventDefault(); }
  });
}

function flash(msg) {
  document.querySelectorAll('.slip-msg').forEach((el) => { el.textContent = msg; });
  clearTimeout(flash.t);
  flash.t = setTimeout(() => document.querySelectorAll('.slip-msg').forEach((el) => { el.textContent = ''; }), 3500);
}

function copySlip() {
  const r = cur();
  const b = slipBasics(r, S.slip.state);
  const st = statsFor(r, S.slip.state);
  const lines = [`${r.label}${r.closesAt ? ` – sulkeutuu ${whenFi(r.closesAt)}` : ''}`];
  r.matches.forEach((m) => { const x = insOf(r, m); lines.push(`${m.n}. ${nameOf(m, x, 'home')} – ${nameOf(m, x, 'away')}: ${signsText(m.n)}`); });
  lines.push(b.rows ? `Rivejä ${b.rows}, hinta ${nf(2).format(b.cost)} €${st ? `, odotettu voitto ${eur(st.evEur)}, palautus ${pctTxt(st.roi)}` : ''}` : `Valinta puuttuu otteluista: ${b.missing.join(', ')}`);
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

function act(name) {
  const r = cur();
  const lib = LIB();
  if (name === 'guess') {
    resetSlip('suggest');
    const g = S.slip.guess;
    flash(g ? `Arvaus ${g.budget} €:lla: ${nf(0).format(g.rows)} ${g.rows === 1 ? 'rivi' : 'riviä'}${g.hedged.length ? `, varmistettu ${g.hedged.join(', ')}` : ''}` : 'Arvausta ei voi tehdä: ei dataa');
    return;
  }
  if (name === 'engine') { resetSlip('engine'); flash('Moottorin ehdottama rivi asetettu'); return; }
  if (name === 'clear') { resetSlip('clear'); flash('Lappu tyhjennetty'); return; }
  if (name === 'copy') { copySlip(); return; }
  if (!S.env || !lib) { flash('Tälle kierrokselle ei voi laskea odotusarvoa, joten pikanappi ei ole käytössä'); return; }
  const b = slipBasics(r, S.slip.state);
  if (b.missing.length) { flash(`Valitse ensin merkki otteluihin: ${b.missing.join(', ')}`); return; }
  const sel = lib.toSelection(r.matches.map((m) => S.slip.state[m.n]));
  const mv = name === 'add' ? lib.bestAdd(sel, S.env) : lib.worstRemove(sel, S.env);
  if (!mv) { flash(name === 'add' ? 'Ei enää lisättävää' : 'Ei poistettavaa: jokaisessa ottelussa on jo vain yksi merkki'); return; }
  const m = r.matches[mv.match];
  const sg = SG[mv.sign];
  const cur0 = S.slip.state[m.n];
  setSigns(m.n, name === 'add' ? [...cur0, sg] : cur0.filter((x) => x !== sg));
  const x = insOf(r, m);
  flash(`${name === 'add' ? 'Lisättiin' : 'Poistettiin'} ${sg} ottelussa ${m.n} (${nameOf(m, x, 'home')} – ${nameOf(m, x, 'away')})`);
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
  const html = statsHtml(r);
  document.querySelectorAll('.stats-slot').forEach((el) => { el.innerHTML = html; });
  const b = slipBasics(r, S.slip.state);
  const st = statsFor(r, S.slip.state);
  const ds = $('#dock-sum');
  if (ds) ds.innerHTML = b.missing.length ? `<b class="bad">${b.filled}/${r.matches.length}</b> valittu` : `<b>${nf(0).format(b.rows)}</b> ${b.rows === 1 ? 'rivi' : 'riviä'} · <b>${eur(b.cost)}</b>${st ? ` · odotus <b>${eur(st.evEur)}</b>` : ''}`;
  r.matches.forEach((m) => {
    const el = document.querySelector(`[data-cov="${m.n}"]`);
    if (!el) return;
    const sel = S.slip.state[m.n] || [];
    if (!m.p || !sel.length) { el.textContent = ''; el.classList.remove('low'); return; }
    const c = sel.reduce((a, sg) => a + m.p[SG.indexOf(sg)], 0);
    el.textContent = `kattaa ${pctTxt(c)}`;
    el.classList.toggle('low', c < 0.5);
  });
  document.querySelectorAll('.bud-sel').forEach((e) => { e.value = String(getBudget()); });
  const g = S.slip.guess;
  const noteText = !g ? ''
    : S.slip.edited ? `Muokattu arvauksesta. Paina Arvaus palauttaaksesi arvauksen (budjetti ${g.budget} €).`
      : `Arvaus ${g.budget} €:lla (${nf(0).format(g.rows)} ${g.rows === 1 ? 'rivi' : 'riviä'}): joka ottelussa todennäköisin merkki, pelaajien aliarvostamiin kallistuen.${g.hedged.length ? ` Varmistettu ottelut ${g.hedged.join(', ')}: niissä suosikki on epävarmin, tai mukana on avainpoissaolo, ailahteleva joukkue tai mallin ja kertoimien ristiriita.` : ' Budjetti riittää vain yhteen riviin.'}`;
  document.querySelectorAll('.gnote').forEach((e) => { e.textContent = noteText; });
  const state = $('#slip-state');
  if (state) state.textContent = S.slip.edited ? 'Muokattu' : g ? `Arvaus ${g.budget} €` : 'Ehdotettu rivi';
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
      document.querySelectorAll('.dc.here, .mr.here').forEach((x) => x.classList.remove('here'));
      const row = document.querySelector(`.mr[data-dc="${n}"]`);
      if (row) {
        row.classList.add('here');
        const rb = row.parentElement;
        if (rb && rb.scrollHeight > rb.clientHeight + 2) rb.scrollTop = Math.max(0, row.getBoundingClientRect().top - rb.getBoundingClientRect().top + rb.scrollTop - rb.clientHeight / 2 + row.offsetHeight / 2);
      }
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

/** Sarjatilanne yhdessä solussa: sija, voitot-tasapelit-tappiot, maalit (tehdyt–päästetyt) */
function recCell(rec, hi) {
  if (!rec || !rec.played) return '<span class="sx">–</span>';
  return `<span class="sx${hi ? ' hi' : ''}"><b>${rec.pos ? rec.pos + '.' : '–'}</b> <span class="vth">${rec.w}-${rec.d}-${rec.l}</span> <span class="gl">${rec.gf}–${rec.ga}</span></span>`;
}
function statCells(x) {
  if (!x || !x.home || !x.away) return '<td class="st o">–</td><td class="st a">–</td><td class="st b">–</td><td class="st c">–</td>';
  const one = (t, side) => ({ p: t.season && t.season.all ? t.season.all.played : t.played, all: t.season && t.season.all, home: t.season && t.season.home, away: t.season && t.season.away, side });
  const H = one(x.home, 'home');
  const A = one(x.away, 'away');
  const stack = (f) => `${f(H, 'home')}${f(A, 'away')}`;
  return `<td class="st o" data-l="Ott.">${stack((v) => `<span class="sx"><b>${v.p}</b></span>`)}</td>
    <td class="st a" data-l="TOT">${stack((v) => recCell(v.all))}</td>
    <td class="st b" data-l="KOTI">${stack((v) => recCell(v.home, v.side === 'home'))}</td>
    <td class="st c" data-l="VIERAS">${stack((v) => recCell(v.away, v.side === 'away'))}</td>`;
}

function renderOverview(r) {
  const rows = r.matches.map((m, i) => {
    const x = insOf(r, m);
    const best = m.p ? argmax(m.p) : -1;
    const probs = [0, 1, 2].map((k) => `<td class="p" data-l="${SG[k]}">${m.p ? (k === best ? `<b>${pct(m.p[k])}</b>` : pct(m.p[k])) : '–'}</td>`).join('');
    const result = m.result ? `<br><small>Tulos ${esc(m.result)}</small>` : '';
    return `<tr><td class="n"><a href="#ottelu-${m.n}">${m.n}</a></td><td class="t"><a href="#ottelu-${m.n}"><span class="tn">${esc(nameOf(m, x, 'home'))}</span><span class="tn">${esc(nameOf(m, x, 'away'))}</span></a>${x ? `<small>${esc(x.leagueLabel)}</small>` : ''}</td>${statCells(x)}${probs}<td class="sg"><span class="mini" data-mini="${m.n}"></span>${result}</td></tr>`;
  }).join('');
  const sub = '<small>sija · V-T-H · maalit</small>';
  $('#overview').innerHTML = `<h2 id="h-ov">Kaikki ottelut</h2><table class="ov"><caption>Sarjatilanne joukkueittain (ylempi rivi koti, alempi vieras): <b>Ott.</b> = pelatut ottelut, <b>TOT</b> = koko kausi, <b>KOTI</b> / <b>VIERAS</b> = koti- ja vierastaulukko (lihavoitu = ottelun paikka). Oma arvio prosentteina: 1 = kotivoitto, X = tasapeli, 2 = vierasvoitto, lihavoitu = todennäköisin.</caption><thead><tr><th>#</th><th>Ottelu</th><th class="stc" title="Pelatut ottelut">Ott.</th><th class="stc">TOT${sub}</th><th class="stc">KOTI${sub}</th><th class="stc">VIERAS${sub}</th><th class="p">1</th><th class="p">X</th><th class="p">2</th><th>Lappu</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/** Poissaolot omana taulukkonaan: kierroksen jokainen ottelu, kummankin joukkueen loukkaantuneet ja sairaat */
function renderAbs(r) {
  // Välimuistissa oleva vanha index.html ei välttämättä sisällä #abs-osiota → luodaan se tarvittaessa
  if (!$('#abs')) {
    const sec = document.createElement('section');
    sec.id = 'abs';
    sec.setAttribute('aria-labelledby', 'h-abs');
    const ov = $('#overview');
    if (ov) ov.after(sec);
    else return;
  }
  const ins = r.insights;
  const blocks = r.matches.map((m) => {
    const x = insOf(r, m);
    if (!x) return '';
    const sn = absSourceNames(ins, x);
    const col = (role, name, list) => `<div class="am-col"><h4><span class="role">${role}</span> ${esc(name)}${list && list.length ? ` <span class="cnt">(${list.length})</span>` : ''}</h4>${absTable(list, sn)}</div>`;
    return `<article class="am"><h3><a href="#ottelu-${m.n}"><span class="nr">${m.n}</span> ${esc(nameOf(m, x, 'home'))} – ${esc(nameOf(m, x, 'away'))}</a></h3><div class="am-cols">${col('KOTI', nameOf(m, x, 'home'), x.homeAbsences)}${col('VIERAS', nameOf(m, x, 'away'), x.awayAbsences)}</div></article>`;
  }).join('');
  if (!blocks) { $('#abs').innerHTML = ''; return; }
  const legend = POS_LEGEND.map(([k, v]) => `<li><b>${k}</b> ${esc(v)}</li>`).join('');
  $('#abs').innerHTML = `<h2 id="h-abs">Poissaolot</h2><p class="legend">Loukkaantuneet, sairaat ja pelikieltoon joutuneet kierroksen jokaisesta ottelusta: pelipaikka ja <b>tärkeys 1–10</b> (10 = paras ja tärkein; laskettu pelatuista minuuteista, vain Valioliiga). Tiedot haetaan useasta lähteestä (FPL, FotMob, Transfermarkt), ja jokaisen pelaajan lähteet ovat linkkeinä (<a href="#lahteet">lähdelista</a>).</p>${blocks}<div class="pos-legend"><h4>Pelipaikkojen lyhenteet</h4><ul>${legend}</ul></div>`;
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
    const probs = `<div class="probs">${probRow('Oma arvio', m.p, m.basis === 'crowd' ? 'ei omaa arviota' : '', m.n)}${probRow('Kertoimet', m.market, '', m.n)}${probRow('Tilastomalli', m.model, '', m.n)}${probRow('Pelaajat', m.crowd, m.crowdEstimated ? 'arvio' : '', m.n)}</div>`;
    const flags = flagsFor(r, m, x).map(([k, t]) => `<li class="fl ${k}">${esc(t)}</li>`).join('');
    const teams = x
      ? `<div class="teams">${teamBlock('KOTI', nameOf(m, x, 'home'), x.home, x.homeAbsences, lg, absSourceNames(ins, x))}${teamBlock('VIERAS', nameOf(m, x, 'away'), x.away, x.awayAbsences, lg, absSourceNames(ins, x))}</div>`
      : '<p class="none">Tälle ottelulle ei ole sarjataulukko- eikä poissaolotietoja (esim. cup-ottelu tai sarja jota lähteet eivät kata).</p>';
    return `<article class="card" id="ottelu-${m.n}">${head}${lead}${probs}${flags ? `<ul class="flags">${flags}</ul>` : ''}${teams}</article>`;
  }).join('');
}

function renderNotes(r) {
  const ins = r.insights;
  const how = `<div class="how"><h2>Näin luet tämän</h2><ul>
    <li><b>Oma arvio</b>: kertoimista ja tilastomallista yhdistetty todennäköisyys. <b>Pelaajat</b>: muiden pelaajien rivit prosentteina. Jos oma arvio on selvästi suurempi kuin pelaajien, merkki on edullinen, koska sen osuessa voitto jaetaan harvempien kesken.</li>
    <li><b>Rivissä</b> on ehdotettu rivi, <b>todennäköisin</b> on pelkästään todennäköisin merkki. Ne voivat olla eri merkkejä.</li>
    <li><b>Kunto</b>: 5 viimeisestä ottelusta saadut pisteet (voitto 3, tasapeli 1), enintään 15.</li>
    <li><b>Ennustettava</b>: ei häviä huonommalle ja suoritukset ovat tasaisia. <b>Ailahteleva</b>: häviää huonommalle tai voittaa paremman, myös yllätystasapelit (tasapeli heikomman kanssa) huomioiden. Luonne lasketaan koko kauden otteluista niin, että 10 viimeistä painaa eniten; vastustajan sija on ottelupäivän sija (kokonais- ja koti- tai vierastaulukko), ei nykyinen. Alkukauden ottelut, joissa jommallakummalla on alle 4 ottelua pelattuna, jätetään pois.</li>
    <li><b>UUSI</b>: poissaolo ilmestyi listalle viimeisen ${NEW_ABSENCE_HOURS} tunnin aikana. <b>AVAIN</b>: pelaaja on pelannut suuren osan joukkueen minuuteista (Valioliiga).</li></ul></div>`;
  const src = ins && ins.sources && ins.sources.length ? `<p class="links noprint" id="lahteet">Lähteet: ${ins.sources.map((s) => link(s.url, s.label)).join(' · ')}</p>` : '';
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
  renderAbs(r);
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
  document.documentElement.style.setProperty('--base', SIZES[k] + 'px');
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

document.addEventListener('change', (e) => {
  const t = e.target;
  if (!t.classList || !t.classList.contains('bud-sel')) return;
  const v = Number(t.value);
  if (!BUDGETS.includes(v)) return;
  storeBudget(v);
  if (!S.slip.edited) { resetSlip('suggest'); flash(`Budjetti ${v} €: arvaus päivitetty`); } else { document.querySelectorAll('.bud-sel').forEach((e2) => { e2.value = String(v); }); flash(`Budjetti ${v} € tallennettu. Paina Arvaus käyttääksesi sitä`); }
});

document.addEventListener('click', (e) => {
  const t = e.target.closest && e.target.closest('[data-pick],[data-act]');
  if (!t) return;
  if (t.dataset.act) { act(t.dataset.act); return; }
  const [n, sg] = t.dataset.pick.split(':');
  toggleSign(n, sg);
});

function initEmbed() {
  const c = $('#embed-close');
  if (c) c.addEventListener('click', () => toParent({ type: 'close' }));
}

function jump() {
  const h = decodeURIComponent(location.hash.slice(1));
  const el = h && document.getElementById(h);
  if (el) el.scrollIntoView({ block: 'start' });
}

async function main() {
  initSize();
  initEmbed();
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
