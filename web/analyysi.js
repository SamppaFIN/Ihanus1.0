// Ihanus1.0 — erillinen analyysisivu: kierroksen kaikki kohteet ja joukkueet linkkeineen.
'use strict';

const A = { data: null, roundId: null };
const statusName = { open: 'Avoin', closed: 'Suljettu', played: 'Pelattu' };
const cur = () => A.data.rounds.find((r) => r.id === A.roundId);

function renderChips(rs) {
  syncSilmaysLink(A.roundId);
  const el = $('#rounds');
  el.innerHTML = rs.map((r) => `<button class="chip" role="tab" aria-selected="${r.id === A.roundId}" data-id="${esc(r.id)}">${esc(r.label)}<span class="badge ${r.status}">${statusName[r.status]}</span><small>${dateFi(r.date)}</small></button>`).join('');
  el.querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => { A.roundId = b.dataset.id; history.replaceState(null, '', `?round=${encodeURIComponent(A.roundId)}`); render(); }));
  const sel = el.querySelector('.chip[aria-selected="true"]');
  if (sel) el.scrollLeft = Math.max(0, sel.offsetLeft - el.clientWidth / 2 + sel.offsetWidth / 2);
}

function fmtTime(iso) {
  return new Date(iso).toLocaleString('fi-FI', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Helsinki' });
}

function render() {
  const r = cur();
  const ins = r.insights;
  renderChips(orderedRounds(A.data.rounds.filter((x) => x.insights)));
  $('#a-title').textContent = `Vakioveikkausanalyysi: ${r.label}`;
  $('#a-intro').innerHTML = `<p class="legend">${dateFi(r.date)}${r.closesAt ? ` · sulkeutuu ${esc(fmtTime(r.closesAt))}` : ''} · ${r.matches.length} kohdetta · tiedot haettu ${new Date(ins.fetchedAt).toLocaleString('fi-FI', { dateStyle: 'short', timeStyle: 'short' })}. <a href="index.html?round=${encodeURIComponent(r.id)}">← Kierroksen pääsivu</a></p>`;

  // Kohteet: linkit otteluihin ja kumpaankin joukkueeseen
  $('#a-jump').innerHTML = `<ol class="jump">${r.matches.map((m) => {
    const x = insOf(r, m);
    const t = (side, name) => (x && x[side] ? `<a href="#${teamAnchor(x[side].name)}">${esc(x[side].name)}</a>` : esc(name));
    return `<li><a class="jn" href="#${matchAnchor(m.n)}">${m.n}.</a> ${t('home', m.home)} – ${t('away', m.away)}${x ? ` <span class="muted">${esc(x.leagueLabel)}</span>` : ''}</li>`;
  }).join('')}</ol>`;

  const idx = teamIndex(ins);
  const href = (n) => '#' + teamAnchor(n);
  $('#a-pred').innerHTML = `<p class="legend">Paljon odotettuja tuloksia (voitto heikommasta, tappio vahvemmalle), vähän yllätyksiä. Vain tämän kierroksen joukkueet, sarjoittain.</p>`
    + ins.rankings.map((lg) => `<article class="match"><div class="m-head"><span class="m-teams">${esc(lg.label)}</span><span class="m-basis">${lg.predictable.length} joukkuetta</span></div>${rankTable(lg.predictable, 'pred', href)}</article>`).join('');
  $('#a-vol').innerHTML = `<p class="legend">Paljon yllätyksiä (voitto vahvemmasta, tappio heikommalle). Joukkueen alta aukeavat kauden yllätysottelut: koti/vieras, vastustaja, tulos ja päivämäärä.</p><p class="more"><button class="tab" type="button" id="ups-toggle">Avaa kaikki yllätysottelut</button></p>`
    + ins.rankings.map((lg) => `<article class="match"><div class="m-head"><span class="m-teams">${esc(lg.label)}</span><span class="m-basis">${lg.volatile.length} joukkuetta</span></div>${rankTable(lg.volatile, 'vol', href)}<h4 class="grp-h">Ailahtelevat ottelut kaudella</h4>${upsetGroups(lg, idx, false)}</article>`).join('');
  const tg = $('#ups-toggle');
  tg.addEventListener('click', () => {
    const ds = [...document.querySelectorAll('#a-vol details.ups')];
    const open = ds.some((d) => !d.open);
    ds.forEach((d) => { d.open = open; });
    tg.textContent = open ? 'Sulje kaikki yllätysottelut' : 'Avaa kaikki yllätysottelut';
  });

  $('#a-matches').innerHTML = r.matches.map((m) => {
    const x = insOf(r, m);
    if (!x) return '';
    return `<article class="match" id="${matchAnchor(m.n)}"><div class="m-head"><span class="m-n">${m.n}.</span><span class="m-teams">${esc(m.home)} – ${esc(m.away)}</span><span class="m-basis">${esc(x.leagueLabel)}</span></div>
      <p class="more"><a class="more-link" href="moottori.html?round=${encodeURIComponent(r.id)}#${matchAnchor(m.n)}">← Ottelun kortti moottorissa</a> · <a href="index.html?round=${encodeURIComponent(r.id)}#${matchAnchor(m.n)}">Silmäys</a> · <a href="#top">↑ Ylös</a></p>
      ${teamSection(x.home, m.home, x.homeAbsences, r)}${teamSection(x.away, m.away, x.awayAbsences, r)}</article>`;
  }).join('');

  $('#a-how').innerHTML = `<details class="why"><summary><span class="why-h">Miten luokitus lasketaan</span><span class="why-more">Selitys</span></summary><div class="why-body">
      <p>Jokainen joukkueen 10 viimeisestä sarjaottelusta luokitellaan vastustajan <strong>nykyisen sarjasijan</strong> mukaan (pienempi numero = parempi).</p>
      <ul><li><strong>Odotettu voitto</strong>: voitto alempana olevasta. <strong>Odotettu tappio</strong>: tappio ylempänä olevalle.</li>
      <li><strong>Yllätysvoitto</strong>: voitto ylempänä olevasta. <strong>Yllätystappio</strong>: tappio alempana olevalle.</li>
      <li><strong>Tasapeli heikomman kanssa</strong>: tasapeli alempana olevan kanssa.</li></ul>
      <p>Ennustettavuus = odotetut − yllätykset − tasapelit heikomman kanssa. Ailahtelevuus = yllätykset + 0,5 × yllätykset joissa sijaero on vähintään 5 + 1 jos joukkue on yllättänyt sekä voitolla että tappiolla. Ailahtelevien otteluiden lista käsittää koko kuluvan kauden yllätysottelut samalla säännöllä.</p>
      ${ins.matches.some((y) => y.home && y.home.last10.some((l) => l.ot)) ? '<p>Jääkiekossa jatkoaikaan tai rangaistuslaukauksiin menneet ottelut lasketaan tasapeleiksi, koska Vakio pelataan varsinaisella peliajalla (60 min). Tulos näytetään lopputuloksena, JA = ratkesi jatkoajalla.</p>' : ''}
      <p>Tämä on laskentasääntö, ei ennuste: pienikin otos heiluu paljon.</p></div></details>`;
  $('#a-src').innerHTML = (ins.sources && ins.sources.length ? `<p class="links">Lähteet: ${ins.sources.map((s) => link(s.url, s.label)).join(' · ')}</p>` : '')
    + (ins.notes && ins.notes.length ? `<ul class="ins-notes">${ins.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : '');
}

function jump() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (!h) return;
  const el = document.getElementById(h);
  if (el) el.scrollIntoView({ block: 'start' });
}

async function main() {
  initTheme();
  try {
    const res = await fetch('data/rounds.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    A.data = await res.json();
  } catch (e) {
    $('#a-intro').innerHTML = `<div class="glass"><p><strong>Dataa ei voitu ladata.</strong> ${esc(String(e.message || e))}</p></div>`;
    return;
  }
  const withIns = A.data.rounds.filter((r) => r.insights);
  if (!withIns.length) {
    $('#a-intro').innerHTML = '<div class="glass"><p>Yhdellekään kierrokselle ei ole vielä haettu taustatietoja.</p></div>';
    return;
  }
  const asked = new URLSearchParams(location.search).get('round');
  const first = withIns.find((r) => r.id === asked) || defaultRound(withIns) || withIns.find((r) => r.status === 'open') || withIns[0];
  A.roundId = first.id;
  render();
  jump();
}
main();
