/**
 * StatusWindow - the window that changes the state of a descent or a lift, with a comment (Régis gère, Remontées).
 * ================================================================================================================
 * The choices depend on what is changed (TrailService.modesOf):
 *   a piste                      Fermé | Ouvert damé, Ouvert non damé, Ouverture progressive
 *   a lift                       Fermé | Ouvert, Ouverture progressive
 *   a sous-bois, a parc à neige  Fermé | Ouvert
 *
 *   StatusWindow.attach({ onSave(trail, detail) })   once: builds the window. detail = { status, openMode, note }, as StatusService.update takes it
 *   StatusWindow.open(trail, { openAs })             openAs: the choice preselected for a trail that is not open ('groomed'; default 'open')
 *   StatusWindow.open(trail, { current: true, question, onSave })   preselects what it is NOW (with its comment), for "what does the public
 *                                                                    see?" in Remontées; cancelling keeps it; onSave replaces attach's
 *   StatusWindow.close()
 *
 * Preselected: the opposite of what it is now. The comment follows the current state until it is typed: a new status starts empty.
 * Enter or a double-click on a state saves, Escape closes. Requires config.js, trail-service.js, css/status-window.css.
 */
const StatusWindow = (() => {
  'use strict';
  const HTML = `
    <div class="rg-modal__content">
      <div class="rg-modal__header"><h3 class="rg-modal__title" id="state-title">-</h3><button type="button" class="rg-modal__close" id="state-close" aria-label="Fermer">×</button></div>
      <div class="rg-modal__body">
        <p class="rg-state__now" id="state-now"></p>
        <div class="rg-state__cols">
          <div class="rg-state__col rg-state__col--states">
            <div class="rg-state__label" id="state-label">Nouvel état</div>
            <div class="rg-state__opts" id="state-opts" role="radiogroup" aria-labelledby="state-label">
              <button type="button" class="rg-state__opt" role="radio" data-state="closed">Fermé</button>
              <div class="rg-state__gap" aria-hidden="true"></div>
              <button type="button" class="rg-state__opt" role="radio" data-state="groomed"></button>
              <button type="button" class="rg-state__opt" role="radio" data-state="open">Ouvert</button>
              <button type="button" class="rg-state__opt" role="radio" data-state="progressive"></button>
            </div>
          </div>
          <div class="rg-state__col">
            <label class="rg-state__label" for="state-note">Commentaire (facultatif)</label>
            <textarea class="form-input rg-state__note" id="state-note" maxlength="200"></textarea>
          </div>
        </div>
        <div class="rg-state__foot">
          <button type="button" class="btn btn-secondary" id="state-cancel">Annuler</button>
          <button type="button" class="btn btn-primary" id="state-save">Enregistrer</button>
        </div>
        <p class="rg-state__hint">Entrée enregistre · double-clic sur un état enregistre · Échap annule</p>
      </div>
    </div>`;

  let box = null, trail = null, choice = '', touched = false, save = null, saveThis = null;
  const $ = id => document.getElementById(id);
  const statusFor = key => key === 'closed' ? 'closed' : (key === 'open' || APP_CONFIG.openModes[key]) ? 'open' : null;

  function choose(key) {
    choice = key;
    box.querySelectorAll('.rg-state__opt').forEach(b => b.setAttribute('aria-checked', b.dataset.state === key ? 'true' : 'false'));
    if (!touched && trail) $('state-note').value = statusFor(key) === TrailService.statusOf(trail) ? TrailService.noteOf(trail) : '';
  }

  function submit(key) {
    const t = trail, picked = key || choice, status = statusFor(picked);
    if (!t || !status) return;
    const detail = { status, openMode: APP_CONFIG.openModes[picked] ? picked : null, note: $('state-note').value };
    const done = saveThis || save;
    close();
    done(t, detail);
  }

  function open(t, options) {
    if (!box || !t) return;
    const o = options || {};
    trail = t; touched = false; saveThis = o.onSave || null;
    $('state-cancel').textContent = o.current ? 'Ne rien changer' : 'Annuler';
    $('state-title').textContent = `${TrailService.markerLabel(t)} · ${t.name || t.id}`;
    $('state-now').textContent = (o.question ? o.question + ' ' : '') + 'Actuellement : ' + TrailService.statusWord(t) + (TrailService.noteOf(t) ? ' · ' + TrailService.noteOf(t) : '');
    const modes = TrailService.modesOf(t), piste = TrailService.hasOpenModes(t);
    box.querySelectorAll('.rg-state__opt').forEach(b => {
      const key = b.dataset.state;
      if (APP_CONFIG.openModes[key]) { b.hidden = !modes.includes(key); b.textContent = APP_CONFIG.openModes[key].label; }
      if (key === 'open') b.textContent = piste ? APP_CONFIG.trailTypes.piste.plainOpenLabel : APP_CONFIG.labels.trailStatus.open.label;
    });
    $('state-note').placeholder = TrailService.kindOf(t) === 'lift' ? 'Ex : ouverture retardée à cause du vent' : 'Ex : surface dure en bas, éviter la gauche';
    const isOpen = TrailService.statusOf(t) === 'open';
    if (o.current) choose(isOpen ? (TrailService.openModeOf(t) || 'open') : (TrailService.statusOf(t) === 'closed' ? 'closed' : 'open'));
    else choose(isOpen ? 'closed' : (o.openAs || 'open'));
    if (o.current) $('state-note').value = TrailService.noteOf(t);
    box.classList.add('show');
    const first = box.querySelector(`[data-state="${choice}"]`);
    if (first) first.focus();
  }

  function close() { if (box) box.classList.remove('show'); trail = null; }

  function attach(options) {
    save = options.onSave;
    if (box) return;
    box = document.createElement('div');
    box.className = 'rg-modal rg-state-modal';
    box.id = 'state-modal';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', 'state-title');
    box.innerHTML = HTML;
    document.body.appendChild(box);
    $('state-close').addEventListener('click', close);
    $('state-cancel').addEventListener('click', close);
    $('state-save').addEventListener('click', () => submit());
    box.addEventListener('click', e => { if (e.target === box) close(); });
    $('state-opts').addEventListener('click', e => { const b = e.target.closest('[data-state]'); if (b) choose(b.dataset.state); });
    $('state-opts').addEventListener('dblclick', e => { const b = e.target.closest('[data-state]'); if (b) submit(b.dataset.state); });
    $('state-note').addEventListener('input', () => { touched = true; });
    box.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.id !== 'state-cancel' && e.target.id !== 'state-close') { e.preventDefault(); submit(e.target.dataset && e.target.dataset.state); } });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  }

  return { attach, open, close };
})();
if (typeof window !== 'undefined') window.StatusWindow = StatusWindow;
