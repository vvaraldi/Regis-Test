/**
 * UserReset - Administration > Utilisateurs: an admin helps a person who cannot sign in (the key button of a row, on the people they manage).
 * Two ways, in one window:
 *   - send the person the usual reset e-mail (a link to pages/new-password.html);
 *   - create a temporary password ("Orford" and four digits, by the Cloud Function resetUserPassword, functions/password-reset.js), shown ONCE with a
 *     Copy button, to give by phone. The person's open sessions are closed.
 * The window builds itself; the Firebase Functions library is loaded at the first use only.
 *
 * Needs: firebase (app + auth), js/core/firebase-loader.js (loadScript), the user's { id, name, email }.
 */
const UserReset = (() => {
  'use strict';

  const FUNCTIONS_SDK = 'https://www.gstatic.com/firebasejs/9.22.0/firebase-functions-compat.js';
  const REGION = 'europe-west1';
  let root = null, person = null, opener = null, busy = false, made = false;

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const part = id => root && root.querySelector('#' + id);
  const isTrainingAddress = email => /@[^@]*\.test$/i.test(String(email || '').trim());

  // ---- what the window asks of Firebase (replaceable in tests) ----
  async function callFunction(uid) {
    if (!(window.firebase && firebase.functions)) await loadScript(FUNCTIONS_SDK);
    const result = await firebase.app().functions(REGION).httpsCallable('resetUserPassword')({ uid });
    return result.data;
  }
  function sendLink(email) {
    const auth = firebase.auth();
    auth.languageCode = 'fr';
    return auth.sendPasswordResetEmail(email);
  }

  function errorText(e) {
    const code = String((e && e.code) || '');
    if (code === 'functions/permission-denied') return (e && e.message && !/^permission.denied$/i.test(e.message)) ? e.message : 'Vous ne pouvez pas réinitialiser le mot de passe de cette personne.';
    if (code === 'functions/unauthenticated') return 'Votre connexion a expiré : reconnectez-vous, puis réessayez.';
    if (code === 'functions/not-found' && e.message && e.message !== 'NOT_FOUND' && !/^not.found$/i.test(e.message)) return e.message;
    if (code === 'functions/not-found' || code === 'functions/internal' || code === 'functions/unavailable' || /Failed to load|NetworkError|fetch/i.test(String(e && e.message))) {
      return 'La fonction n’a pas répondu. Vérifiez la connexion ; si elle persiste, la fonction n’est peut-être pas encore installée (Guide technique).';
    }
    if (code.startsWith('functions/') && e.message) return e.message;
    if (code === 'auth/user-not-found') return 'Aucun compte de connexion ne correspond à cette adresse.';
    if (code === 'auth/too-many-requests') return 'Trop d’essais : réessayez dans quelques minutes.';
    if (code === 'auth/invalid-email') return 'Cette adresse courriel n’est pas valide.';
    return 'Une erreur est survenue. Réessayez dans un moment.';
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* older browser or refused: the fallback below */ }
    const box = document.createElement('textarea');
    box.value = text; box.setAttribute('readonly', ''); box.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(box); box.select();
    let done = false;
    try { done = document.execCommand('copy'); } catch (e) { done = false; }
    box.remove();
    return done;
  }

  function styles() {
    if (document.getElementById('user-reset-styles')) return;
    const style = document.createElement('style');
    style.id = 'user-reset-styles';
    style.textContent = `
      .reset-person { margin: 0 0 1rem; }
      .reset-person span { color: var(--theme-text-secondary, #64748b); font-size: 0.9rem; }
      .reset-option { border: 1px solid var(--theme-border, #e2e8f0); border-radius: 10px; padding: 0.9rem 1rem; margin-bottom: 0.8rem; }
      .reset-option h4 { margin: 0 0 0.3rem; font-size: 1rem; }
      .reset-option p { margin: 0 0 0.7rem; font-size: 0.9rem; color: var(--theme-text-secondary, #64748b); }
      .reset-confirm { margin-top: 0.7rem; padding: 0.7rem; border-radius: 8px; background: var(--theme-surface-alt, #f1f5f9); }
      .reset-confirm[hidden], .reset-result[hidden] { display: none; }
      .reset-confirm p { color: inherit; }
      .reset-confirm .btn + .btn { margin-left: 0.5rem; }
      .reset-result { margin-top: 0.4rem; font-size: 0.95rem; }
      .reset-result--error { color: #b91c1c; }
      .reset-password { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; margin: 0.4rem 0; }
      .reset-password code { font-size: 1.6rem; font-weight: 700; letter-spacing: 0.04em; padding: 0.35rem 0.8rem; border-radius: 8px; background: var(--theme-surface-alt, #f1f5f9); user-select: all; }`;
    document.head.appendChild(style);
  }

  const result = (html, error) => {
    const box = part('reset-result');
    box.hidden = !html;
    box.className = 'reset-result' + (error ? ' reset-result--error' : '');
    box.innerHTML = html || '';
  };
  const lock = on => { busy = on; ['reset-mail', 'reset-temp', 'reset-confirm-yes', 'reset-confirm-no'].forEach(id => { const b = part(id); if (b) b.disabled = on || (id === 'reset-mail' && b.dataset.never === '1') || (id === 'reset-temp' && made); }); };

  async function mail() {
    if (busy) return;
    lock(true); result('');
    try {
      await api.sendLink(person.email);
      result(`Courriel envoyé à <strong>${esc(person.email)}</strong> : la personne y trouve un lien pour choisir son nouveau mot de passe (vérifier aussi les pourriels).`);
    } catch (e) {
      console.warn('UserReset: the e-mail was not sent.', e);
      result(esc(errorText(e)), true);
    }
    lock(false);
  }

  function askTemp() {
    if (busy || made) return;
    part('reset-confirm').hidden = false;
    part('reset-confirm-yes').focus();
  }

  async function createTemp() {
    if (busy) return;
    part('reset-confirm').hidden = true;
    lock(true); result('');
    try {
      const data = await api.call(person.id);
      if (!data || !data.password) throw new Error('empty answer');
      made = true;
      result(`<div class="reset-password"><code id="reset-pw">${esc(data.password)}</code><button type="button" class="btn btn-secondary" id="reset-copy">Copier</button></div>
        <p>Donnez-le à <strong>${esc(person.name || 'la personne')}</strong> (par téléphone, par exemple). Il <strong>ne sera plus affiché</strong> une fois cette fenêtre fermée. La personne pourra le changer dans « Mon profil » ; ses connexions en cours sont fermées.</p>`);
      part('reset-copy').addEventListener('click', async () => {
        const button = part('reset-copy');
        button.textContent = (await api.copy(data.password)) ? 'Copié ✓' : 'À copier à la main';
      });
    } catch (e) {
      console.warn('UserReset: the temporary password was not created.', e);
      result(esc(errorText(e)), true);
    }
    lock(false);
  }

  function onKey(e) { if (e.key === 'Escape') close(); }

  function close() {
    if (!root) return;
    const old = root; root = null; person = null; made = false; busy = false;
    document.removeEventListener('keydown', onKey);
    old.remove();
    document.body.classList.remove('modal-open');
    if (opener && document.contains(opener)) opener.focus();
  }

  /** Opens the window for one person: { id, name, email } */
  function open(user) {
    if (root) close();
    styles();
    person = { id: user.id, name: user.name || '', email: String(user.email || '').trim() };
    opener = document.activeElement;
    const noMail = !person.email || isTrainingAddress(person.email);
    root = document.createElement('div');
    root.className = 'modal is-active';
    root.id = 'reset-modal';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', 'reset-title');
    root.innerHTML = `
      <div class="modal__container">
        <div class="modal__header"><h3 class="modal__title" id="reset-title">Réinitialiser le mot de passe</h3><button type="button" class="modal__close" id="reset-x" aria-label="Fermer">✕</button></div>
        <div class="modal__body">
          <p class="reset-person"><strong>${esc(person.name || '-')}</strong><br><span>${esc(person.email || 'sans adresse courriel')}</span></p>
          <section class="reset-option">
            <h4>Envoyer un lien par courriel</h4>
            <p>${noMail ? (person.email ? 'Adresse de formation : aucun courriel ne peut y arriver. Utilisez le mot de passe temporaire.' : 'Ce compte n’a pas d’adresse courriel. Utilisez le mot de passe temporaire.') : 'La personne reçoit le courriel habituel avec un lien pour choisir elle-même son nouveau mot de passe.'}</p>
            <button type="button" class="btn btn-secondary" id="reset-mail" ${noMail ? 'disabled data-never="1"' : ''}>Envoyer le lien</button>
          </section>
          <section class="reset-option">
            <h4>Créer un mot de passe temporaire</h4>
            <p>Regis crée un mot de passe (« Orford » et quatre chiffres) à donner à la personne, par exemple par téléphone.</p>
            <button type="button" class="btn btn-primary" id="reset-temp">Créer le mot de passe</button>
            <div class="reset-confirm" id="reset-confirm" hidden>
              <p>Le mot de passe actuel de <strong>${esc(person.name || 'cette personne')}</strong> ne fonctionnera plus et ses connexions en cours seront fermées.</p>
              <button type="button" class="btn btn-primary" id="reset-confirm-yes">Oui, créer</button><button type="button" class="btn btn-secondary" id="reset-confirm-no">Non</button>
            </div>
          </section>
          <div class="reset-result" id="reset-result" role="status" aria-live="polite" hidden></div>
        </div>
        <div class="modal__footer"><button type="button" class="btn btn-secondary" id="reset-close">Fermer</button></div>
      </div>`;
    document.body.appendChild(root);
    document.body.classList.add('modal-open');
    part('reset-x').addEventListener('click', close);
    part('reset-close').addEventListener('click', close);
    part('reset-mail').addEventListener('click', mail);
    part('reset-temp').addEventListener('click', askTemp);
    part('reset-confirm-yes').addEventListener('click', createTemp);
    part('reset-confirm-no').addEventListener('click', () => { part('reset-confirm').hidden = true; });
    document.addEventListener('keydown', onKey);
    part('reset-close').focus();
  }

  const api = { open, close, call: callFunction, sendLink, copy, errorText, isTrainingAddress };
  return api;
})();
window.UserReset = UserReset;
