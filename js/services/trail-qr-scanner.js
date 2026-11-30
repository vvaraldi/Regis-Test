/**
 * trail-qr-scanner.js - The scan tile of the portal (phones)
 * ============================================================
 * Opens the camera over the portal, reads the QR code of a trail or a shelter and opens its inspection report in the SAME window (so the person
 * stays in the home-screen app, with its login; the phone's own camera would open the browser instead). Rules: trail-qr.js.
 * The reading library (the same as Infractions) is loaded at the first scan only.
 *
 * Needs config.js (siteUrl), trail-qr.js and what it needs.
 */
const TrailQrScanner = (() => {
  'use strict';

  const LIBRARY = 'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js';
  // The usual QR code symbol, for the tile
  const ICON = '<svg class="qr-icon" viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" aria-hidden="true" focusable="false"><path fill-rule="evenodd" d="M2 2h8v8H2zm2 2v4h4V4zM14 2h8v8h-8zm2 2v4h4V4zM2 14h8v8H2zm2 2v4h4v-4z"/><path d="M5 5h2v2H5zM17 5h2v2h-2zM5 17h2v2H5zM13 13h3v3h-3zM19 13h3v3h-3zM16 16h3v3h-3zM13 19h3v3h-3zM19 19h3v3h-3z"/></svg>';
  let root = null, reader = null, database = null, busy = false, session = 0, opener = null;

  /** A phone: a touch screen whose short side is small (a tablet or a narrow window on a computer is not one) */
  const isPhone = () => window.matchMedia('(pointer: coarse)').matches && Math.min(window.screen.width, window.screen.height) <= 600;

  const part = id => root && root.querySelector('#' + id);
  const say = text => { if (root) part('qr-scan-message').textContent = text; };

  function styles() {
    if (document.getElementById('qr-scan-styles')) return;
    const style = document.createElement('style');
    style.id = 'qr-scan-styles';
    style.textContent = `
      .qr-scan { position: fixed; inset: 0; z-index: 4000; background: #111827; color: #f9fafb; display: flex; flex-direction: column; gap: 0.75rem; padding: max(0.75rem, env(safe-area-inset-top)) 1rem max(1rem, env(safe-area-inset-bottom)); overflow-y: auto; }
      .qr-scan__head { display: flex; justify-content: space-between; align-items: center; }
      .qr-scan__head h2 { margin: 0; font-size: 1.15rem; color: inherit; }
      .qr-scan__close { background: none; border: 0; color: inherit; font-size: 1.8rem; line-height: 1; padding: 0.25rem 0.5rem; cursor: pointer; }
      .qr-scan__view { width: 100%; max-width: 26rem; margin: 0 auto; }
      .qr-scan__view video { border-radius: 12px; }
      .qr-scan .qr-scan__message { text-align: center; margin: 0; font-size: 1rem; color: #f9fafb; }
      .qr-scan__button { width: 100%; max-width: 26rem; margin: 0 auto; padding: 0.8rem; border-radius: 8px; border: 1px solid #9ca3af; background: transparent; color: inherit; font-size: 1rem; cursor: pointer; }
      .qr-scan__button--main { background: #2563eb; border-color: #2563eb; color: #fff; font-weight: 600; }
      .qr-scan__button[hidden] { display: none; }`;
    document.head.appendChild(style);
  }

  function library() {
    if (window.Html5Qrcode) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = LIBRARY;
      script.onload = resolve;
      script.onerror = () => { script.remove(); reject(new Error('reader not loaded')); };
      document.head.appendChild(script);
    });
  }

  async function stopCamera() {
    const current = reader;
    reader = null;
    if (!current) return;
    try { await current.stop(); current.clear(); } catch (e) { /* not started */ }
  }

  function failed(message) {
    say(message);
    if (root) part('qr-scan-again').hidden = false;
  }

  async function startCamera() {
    const mine = ++session;
    busy = false;
    part('qr-scan-again').hidden = true;
    say('Ouverture de la caméra…');
    try { await library(); }
    catch (e) { if (mine === session) failed('Le lecteur n’a pas pu se charger. Vérifiez la connexion, puis réessayez.'); return; }
    if (mine !== session || !root) return;
    try {
      const camera = new window.Html5Qrcode('qr-scan-view');
      reader = camera;
      await camera.start({ facingMode: 'environment' }, { fps: 10, qrbox: (w, h) => { const side = Math.round(Math.min(w, h) * 0.75); return { width: side, height: side }; } }, read, () => {});
      if (mine !== session) { try { await camera.stop(); camera.clear(); } catch (e) { /* closed meanwhile */ } return; }
      if (!busy) say('Visez le code du sentier ou de l’abri');
    } catch (e) {
      console.warn('TrailQrScanner: the camera did not start.', e);
      if (mine === session) { reader = null; failed('La caméra n’a pas pu démarrer. Autorisez la caméra, puis réessayez.'); }
    }
  }

  /** A code was read: another kind of code is said and the camera goes on; a trail's code is checked, then its report opens */
  async function read(text) {
    if (busy || !root) return;
    const ref = TrailQr.parse(text);
    if (!ref) { say('Ce n’est pas un code de sentier ou d’abri Regis.'); return; }
    busy = true;
    const mine = session;
    say('Un instant…');
    await stopCamera();
    const decision = await TrailQr.resolve(database, ref);
    if (mine !== session || !root) return;   // closed meanwhile
    if (!decision.ok) { failed(decision.message); return; }
    await TrailQr.apply(decision);
    if (mine !== session || !root) return;
    say('Ouverture du rapport…');
    api.goTo(siteUrl(TrailQr.page(ref)));
  }

  function onKey(e) { if (e.key === 'Escape') close(); }

  async function close() {
    if (!root) return;
    session++;
    const old = root;
    root = null;
    document.removeEventListener('keydown', onKey);
    await stopCamera();
    old.remove();
    if (opener && document.contains(opener)) opener.focus();
  }

  /** Opens the camera. options: { db } */
  function open(options) {
    if (root) return Promise.resolve();
    database = options.db;
    opener = document.activeElement;
    styles();
    root = document.createElement('div');
    root.className = 'qr-scan';
    root.id = 'qr-scan';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', 'qr-scan-title');
    root.innerHTML = `
      <div class="qr-scan__head"><h2 id="qr-scan-title">Scanner un sentier</h2><button type="button" class="qr-scan__close" id="qr-scan-close" aria-label="Fermer">×</button></div>
      <div class="qr-scan__view" id="qr-scan-view"></div>
      <p class="qr-scan__message" id="qr-scan-message" role="status"></p>
      <button type="button" class="qr-scan__button qr-scan__button--main" id="qr-scan-again" hidden>Scanner à nouveau</button>
      <button type="button" class="qr-scan__button" id="qr-scan-cancel">Annuler</button>`;
    document.body.appendChild(root);
    part('qr-scan-close').addEventListener('click', close);
    part('qr-scan-cancel').addEventListener('click', close);
    part('qr-scan-again').addEventListener('click', async () => { await stopCamera(); if (root) startCamera(); });
    document.addEventListener('keydown', onKey);
    part('qr-scan-cancel').focus();
    return startCamera();
  }

  // Back to the portal with the browser's "back": the camera window must not still be there
  window.addEventListener('pageshow', e => { if (e.persisted) close(); });

  const api = {
    ICON, isPhone, open, close,
    // Replaceable in tests
    goTo: url => { window.location.href = url; }
  };
  return api;
})();
window.TrailQrScanner = TrailQrScanner;
