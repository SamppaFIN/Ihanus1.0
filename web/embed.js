/* Silmäys pääsivun kylkeen: pieni paneeli (leveä näyttö: oikealla, kapea: alapalkki), napautus avaa koko setin
   pääsivun päälle. Sisältö on silmays.html upotettuna (sama origin → lappu ja valinnat ovat samat kaikkialla).
   Viestit: iframe → sivu {type:'open'|'close'|'round'}, sivu → iframe {type:'mode'|'round'}. */
(function () {
  'use strict';
  const wide = window.matchMedia('(min-width: 1180px)');
  let box = null;
  let frame = null;
  let full = false;
  let ready = false;
  let lastFocus = null;

  const small = () => (wide.matches ? 'side' : 'peek');
  const post = (msg) => {
    if (frame && frame.contentWindow) frame.contentWindow.postMessage({ ihanus: 1, ...msg }, location.origin);
  };

  function apply(n) {
    const mode = full ? 'full' : small();
    box.dataset.mode = mode;
    document.body.classList.toggle('sil-side', mode === 'side');
    document.body.classList.toggle('sil-peek', mode === 'peek');
    document.body.classList.toggle('sil-full', mode === 'full');
    post({ type: 'mode', mode, n: n || null });
  }

  function open(n) {
    if (!box) return;
    if (!full) lastFocus = document.activeElement;
    full = true;
    apply(n);
    if (frame) frame.focus();
  }

  function close() {
    if (!box || !full) return;
    full = false;
    apply();
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
    lastFocus = null;
  }

  function create(roundId) {
    box = document.createElement('aside');
    box.id = 'sil';
    box.className = 'sil';
    box.setAttribute('aria-label', 'Silmäys ja vetolappu');
    const back = document.createElement('div');
    back.id = 'sil-back';
    back.addEventListener('click', close);
    frame = document.createElement('iframe');
    frame.id = 'sil-frame';
    frame.title = 'Silmäys ja vetolappu';
    const mode = small();
    box.dataset.mode = mode;
    frame.src = `silmays.html?embed=${mode}&round=${encodeURIComponent(roundId)}`;
    box.appendChild(frame);
    document.body.appendChild(back);
    document.body.appendChild(box);
    document.body.classList.add(mode === 'side' ? 'sil-side' : 'sil-peek');
    ready = true;
  }

  /* Pääsivu kertoo kierroksen vaihtumisesta (ihanus:round) → luo paneeli ensimmäisellä kerralla, sen jälkeen synkkaa */
  document.addEventListener('ihanus:round', (e) => {
    const id = e.detail && e.detail.id;
    if (!id) return;
    if (!ready) create(id); else post({ type: 'round', id });
  });

  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || !frame || e.source !== frame.contentWindow || !e.data || e.data.ihanus !== 1) return;
    const d = e.data;
    if (d.type === 'open') open(d.n);
    else if (d.type === 'close') close();
    else if (d.type === 'round' && typeof state !== 'undefined' && state.roundId !== d.id && typeof selectRound === 'function') selectRound(d.id);
  });

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-sil]');
    if (b) { e.preventDefault(); open(b.dataset.sil); return; }
    /* yläpalkin "Silmäys" avaa koko setin tässä; ilman JS:ää linkki vie omalle sivulleen */
    const l = e.target.closest && e.target.closest('a[href^="silmays.html"]');
    if (l && ready && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); open(); }
  });
  wide.addEventListener('change', () => { if (ready && !full) apply(); });
})();
