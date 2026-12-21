/**
 * HiddenReports - Administration > Données, "Supprimer les données effacées par les utilisateurs" (system admin only;
 * the guides call it "Rapports supprimés").
 * =================================================================================================
 * "Supprimer" only MARKS a report (js/services/report-delete.js). This section lists the marked trail inspections,
 * shelter inspections and signalisations (ski and bike together) so that the system admin can
 *   - look at one (read only, with its photos),
 *   - RESTORE the ticked ones: the marks are removed (restoredAt / restoredBy / restoredByName say who and when), the
 *     report is visible everywhere again and counts for the medals; no trail status and no recommendation is changed;
 *   - DELETE the ticked ones for good, after typing SUPPRIMER: the record, then its photos, except a photo that
 *     another record still points to. There is no backup file and no way back.
 * The system admin's right to do both comes from the Firestore and Storage rules.
 *
 * Needs: db, firebase, Network, ReportDelete, PhotoService, TrailService.
 */
const HiddenReports = (() => {
  'use strict';

  const TYPES = [
    { key: 'trail', collection: 'trail_inspections', label: 'Inspection de sentier', icon: '🥾' },
    { key: 'shelter', collection: 'shelter_inspections', label: 'Inspection d’abri', icon: '🏠' },
    { key: 'signal', collection: 'signalisations', label: 'Signalisation', icon: '🚧' }
  ];
  const WORD = 'SUPPRIMER';
  const SIGNAL_STATUS = { 'ouverte': 'Ouverte', 'attention-requise': 'Attention requise', 'fermee': 'Fermée' };

  let root = null, userData = null, rows = [], busy = false, viewer = null, opener = null;
  const picked = new Set();

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const part = id => root && root.querySelector('#' + id);
  const toDate = v => { const d = v && v.toDate ? v.toDate() : (v ? new Date(v) : null); return d && !isNaN(d) ? d : null; };
  const when = d => (d ? d.toLocaleDateString('fr-CA', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-');
  const activity = id => { const n = APP_CONFIG.networks[id]; return n ? `${n.icon} ${n.name}` : id; };
  const count = n => `${n} rapport${n > 1 ? 's' : ''}`;
  const keyOf = row => row.collection + '/' + row.id;

  // ---- photos: compared by their path in Storage (the address also carries a token that may differ) ----
  const pathOf = url => { const m = String(url || '').match(/\/o\/([^?#]+)/); if (!m) return String(url || ''); try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; } };
  // every collection whose records can point to a photo, and where
  const HOLDERS = {
    trail_inspections: d => PhotoService.urlsFrom(d),
    shelter_inspections: d => PhotoService.urlsFrom(d),
    signalisations: d => PhotoService.urlsFrom(d),
    inspections: d => PhotoService.urlsFrom(d),
    infractions: d => PhotoService.urlsFrom(d).concat(d.offenderQRImageUrl ? [d.offenderQRImageUrl] : []),
    maintenance_logs: d => (d.entries || []).flatMap(e => PhotoService.urlsFrom({ photos: e.photos }))
  };

  // ---- reading ----
  async function namesOf(collection) {
    const names = new Map();
    try { (await db.collection(collection).get()).forEach(doc => names.set(doc.id, doc.data().name || '')); }
    catch (e) { console.warn('HiddenReports: ' + collection, e); }
    return names;
  }

  async function read() {
    const [trails, shelters, people] = await Promise.all([namesOf('trails'), namesOf('shelters'), namesOf('inspectors')]);
    const found = [];
    for (const type of TYPES) {
      const snap = await db.collection(type.collection).where('deleted', '==', true).get();
      snap.docs.filter(doc => ReportDelete.isDeleted(doc.data())).forEach(doc => {
        const d = doc.data(), signal = type.key === 'signal';
        const place = type.key === 'trail' ? (trails.get(d.trail_id) || 'Sentier inconnu')
          : type.key === 'shelter' ? (shelters.get(d.shelter_id) || 'Abri inconnu')
          : [d.sectorDisplayName, d.trail].filter(Boolean).join(' - ') || '-';
        const author = signal ? (d.inspectorName || people.get(d.inspectorId)) : (d.inspector_name || people.get(d.inspector_id));
        found.push({ id: doc.id, collection: type.collection, type, data: d, network: Network.of(d), place, author: author || 'Inconnu',
          date: toDate(signal ? d.createdAt : d.date), hiddenAt: toDate(d.deletedAt), hiddenBy: d.deletedByName || people.get(d.deletedBy) || '-' });
      });
    }
    return found.sort((a, b) => (b.hiddenAt || 0) - (a.hiddenAt || 0));
  }

  // ---- the section ----
  function styles() {
    if (document.getElementById('hidden-reports-styles')) return;
    const style = document.createElement('style');
    style.id = 'hidden-reports-styles';
    style.textContent = `
      .hidden-bar { display: flex; gap: 0.75rem; flex-wrap: wrap; align-items: flex-end; margin-bottom: 0.75rem; }
      .hidden-bar .form-select { width: auto; }
      .hidden-actions { display: flex; gap: 0.75rem; flex-wrap: wrap; margin-top: 0.75rem; }
      .hidden-table tbody tr { cursor: pointer; }
      .hidden-table tbody tr:focus-visible { outline: 2px solid var(--color-primary, #2563eb); outline-offset: -2px; }
      .hidden-pick { width: 2.5rem; }
      .hidden-empty { color: var(--theme-text-secondary, #64748b); }
      .hidden-field { display: flex; justify-content: space-between; gap: 1rem; padding: 0.4rem 0; border-bottom: 1px solid var(--theme-border, #e2e8f0); }
      .hidden-field span:first-child { color: var(--theme-text-secondary, #64748b); }
      .hidden-text { white-space: pre-wrap; background: var(--theme-surface-alt, #f1f5f9); padding: 0.7rem; border-radius: 8px; margin-top: 0.75rem; }
      .hidden-photos { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.75rem; }
      .hidden-photos img { width: 130px; height: 130px; object-fit: cover; border-radius: 8px; }`;
    document.head.appendChild(style);
  }

  function build() {
    styles();
    const options = TYPES.map(t => `<option value="${t.key}">${t.label}</option>`).join('');
    const networks = Object.keys(APP_CONFIG.networks).map(id => `<option value="${id}">${esc(APP_CONFIG.networks[id].name)}</option>`).join('');
    root.innerHTML = `
      <div class="data-export-section__header"><span>🗂️</span><h3>Supprimer les données effacées par les utilisateurs</h3></div>
      <p class="data-export-section__description">Restaurer ou supprimer pour de bon les rapports effacés par un administrateur (inspections et signalisations). Ils n'apparaissent nulle part ailleurs : restaurez-les, ou supprimez-les définitivement.</p>
      <div class="hidden-bar">
        <select class="form-select" id="hidden-type" aria-label="Type de rapport"><option value="">Tous les types</option>${options}</select>
        <select class="form-select" id="hidden-network" aria-label="Activité"><option value="">Toutes les activités</option>${networks}</select>
        <button type="button" class="btn btn-secondary btn-sm" id="hidden-reload">Actualiser</button>
      </div>
      <div id="hidden-list" aria-live="polite"></div>
      <div class="hidden-actions">
        <button type="button" class="btn btn-secondary" id="hidden-restore" disabled></button>
        <button type="button" class="btn btn-danger" id="hidden-delete" disabled></button>
      </div>
      <p id="hidden-status" role="status" aria-live="polite"></p>`;
    part('hidden-type').addEventListener('change', filterChanged);
    part('hidden-network').addEventListener('change', filterChanged);
    part('hidden-reload').addEventListener('click', () => { say(''); load(); });
    part('hidden-restore').addEventListener('click', restore);
    part('hidden-delete').addEventListener('click', destroy);
    buttons();
  }

  const say = text => { const p = part('hidden-status'); if (p) p.textContent = text; };
  const visible = () => rows.filter(r => (!part('hidden-type').value || r.type.key === part('hidden-type').value) && (!part('hidden-network').value || r.network === part('hidden-network').value));
  const chosen = () => rows.filter(r => picked.has(keyOf(r)));

  function buttons() {
    const n = picked.size;
    part('hidden-restore').textContent = `♻️ Restaurer${n ? ` (${n})` : ''}`;
    part('hidden-delete').textContent = `🗑️ Supprimer définitivement${n ? ` (${n})` : ''}`;
    part('hidden-restore').disabled = part('hidden-delete').disabled = busy || !n;
    part('hidden-reload').disabled = busy;
  }

  // a choice made under another filter must not stay ticked out of sight
  function filterChanged() { picked.clear(); say(''); render(); }

  function render() {
    const list = visible(), box = part('hidden-list');
    if (!list.length) {
      box.innerHTML = `<p class="hidden-empty">${rows.length ? 'Aucun rapport supprimé avec ces filtres.' : 'Aucun rapport supprimé.'}</p>`;
      buttons();
      return;
    }
    box.innerHTML = `
      <table class="table table--hover table--responsive hidden-table">
        <thead><tr><th scope="col" class="hidden-pick"><input type="checkbox" id="hidden-all" aria-label="Tout cocher"></th>
          <th scope="col">Type</th><th scope="col">Activité</th><th scope="col">Date</th><th scope="col">Lieu</th><th scope="col">Auteur</th><th scope="col">Supprimé par</th></tr></thead>
        <tbody>${list.map(r => `
          <tr data-key="${esc(keyOf(r))}" tabindex="0">
            <td class="hidden-pick" data-label="Choisir"><input type="checkbox" ${picked.has(keyOf(r)) ? 'checked' : ''} aria-label="Choisir : ${esc(r.type.label)}, ${esc(r.place)}, ${esc(when(r.date))}"></td>
            <td data-label="Type">${r.type.icon} ${esc(r.type.label)}</td>
            <td data-label="Activité">${esc(activity(r.network))}</td>
            <td data-label="Date">${esc(when(r.date))}</td>
            <td data-label="Lieu">${esc(r.place)}</td>
            <td data-label="Auteur">${esc(r.author)}</td>
            <td data-label="Supprimé par">${esc(r.hiddenBy)}<br><small>${esc(when(r.hiddenAt))}</small></td>
          </tr>`).join('')}</tbody>
      </table>`;
    const all = part('hidden-all');
    const sync = () => { all.checked = list.every(r => picked.has(keyOf(r))); all.indeterminate = !all.checked && list.some(r => picked.has(keyOf(r))); buttons(); };
    all.addEventListener('change', () => { list.forEach(r => picked[all.checked ? 'add' : 'delete'](keyOf(r))); render(); });
    box.querySelectorAll('tbody tr').forEach(tr => {
      const row = list.find(r => keyOf(r) === tr.dataset.key), tick = tr.querySelector('input');
      tick.addEventListener('change', () => { picked[tick.checked ? 'add' : 'delete'](keyOf(row)); sync(); });
      tr.addEventListener('click', e => { if (!e.target.closest('.hidden-pick')) view(row); });
      tr.addEventListener('keydown', e => { if (e.target === tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); view(row); } });
    });
    sync();
  }

  async function load() {
    picked.clear();
    part('hidden-list').innerHTML = '<p class="hidden-empty">Chargement…</p>';
    buttons();
    try { rows = await read(); }
    catch (e) {
      console.error('HiddenReports: not read', e);
      rows = [];
      part('hidden-list').innerHTML = '<p class="hidden-empty">La liste n’a pas pu être lue. Vérifiez la connexion, puis « Actualiser ».</p>';
      return;
    }
    render();
  }

  // ---- one report, read only ----
  function onKey(e) { if (e.key === 'Escape') closeView(); }

  function closeView() {
    if (!viewer) return;
    viewer.remove(); viewer = null;
    document.removeEventListener('keydown', onKey);
    document.body.classList.remove('modal-open');
    if (opener && document.contains(opener)) opener.focus();
  }

  function view(row) {
    closeView();
    opener = document.activeElement;
    const d = row.data, key = row.type.key;
    const condition = v => (v ? TrailService.conditionText(v, true) : '');
    const fields = [['Type', row.type.label], ['Activité', activity(row.network)], ['Date', when(row.date)], ['Lieu', row.place], ['Auteur', row.author],
      ['Supprimé par', `${row.hiddenBy} (${when(row.hiddenAt)})`]];
    if (key === 'signal') fields.push(['Statut', SIGNAL_STATUS[d.status] || d.status || '']);
    else fields.push(['État général', condition(d.condition)]);
    if (key === 'trail') fields.push(['Statut du sentier', d.trail_status === 'open' ? 'Ouvert' : d.trail_status === 'closed' ? 'Fermé' : ''], ['Conditions neige', condition(d.snow_condition)]);
    if (key === 'shelter') fields.push(['Propreté', condition(d.cleanliness)], ['Accessibilité', condition(d.accessibility)]);
    const texts = [['Problèmes', (d.issues || []).join(', ')], ['Notes', d.notes], ['Commentaires', d.comments], ['Commentaires administratifs', d.adminComments],
      ['Détails propreté', d.cleanliness_details], ['Détails accessibilité', d.accessibility_details]];
    const photos = PhotoService.photosFrom(d);
    viewer = document.createElement('div');
    viewer.className = 'modal is-active';
    viewer.id = 'hidden-modal';
    viewer.setAttribute('role', 'dialog');
    viewer.setAttribute('aria-modal', 'true');
    viewer.setAttribute('aria-labelledby', 'hidden-title');
    viewer.innerHTML = `
      <div class="modal__container">
        <div class="modal__header"><h3 class="modal__title" id="hidden-title">${esc(row.type.label)} (supprimé)</h3><button type="button" class="modal__close" aria-label="Fermer">✕</button></div>
        <div class="modal__body">
          ${fields.filter(f => f[1]).map(f => `<div class="hidden-field"><span>${esc(f[0])}</span><span>${esc(f[1])}</span></div>`).join('')}
          ${texts.filter(t => t[1]).map(t => `<div class="hidden-text"><strong>${esc(t[0])}</strong><br>${esc(t[1])}</div>`).join('')}
          ${photos.length ? `<div class="hidden-photos">${photos.map((p, i) => `<a href="${esc(p.url)}" target="_blank" rel="noopener"><img src="${esc(p.url)}" alt="Photo ${i + 1}"></a>`).join('')}</div>` : '<p class="hidden-empty">Aucune photo.</p>'}
        </div>
        <div class="modal__footer"><button type="button" class="btn btn-secondary" id="hidden-close">Fermer</button></div>
      </div>`;
    document.body.appendChild(viewer);
    document.body.classList.add('modal-open');
    viewer.querySelector('.modal__close').addEventListener('click', closeView);
    viewer.querySelector('#hidden-close').addEventListener('click', closeView);
    viewer.addEventListener('click', e => { if (e.target === viewer) closeView(); });
    document.addEventListener('keydown', onKey);
    viewer.querySelector('#hidden-close').focus();
  }

  // ---- restore ----
  async function restore() {
    const list = chosen();
    if (busy || !list.length) return;
    if (!window.confirm(`Restaurer ${count(list.length)} ?\n\nIls redeviennent visibles pour tout le monde.`)) return;
    busy = true; buttons(); say('Restauration…');
    const gone = firebase.firestore.FieldValue.delete();
    let done = 0, failed = 0;
    for (const row of list) {
      try {
        await db.collection(row.collection).doc(row.id).update({
          deleted: gone, deletedAt: gone, deletedBy: gone, deletedByName: gone,
          restoredAt: firebase.firestore.FieldValue.serverTimestamp(), restoredBy: firebase.auth().currentUser.uid, restoredByName: userData.name || ''
        });
        done++;
        // the inspector's stored medal is counted again, with this report
        if (row.type.key !== 'signal') { try { await ReportDelete.resetMedal(db, firebase, row.data); } catch (e) { console.warn('HiddenReports: medal', e); } }
      } catch (e) { failed++; console.error('HiddenReports: not restored ' + keyOf(row), e); }
    }
    busy = false;
    await load();
    say(`${count(done)} restauré${done > 1 ? 's' : ''}.` + (failed ? ` ${count(failed)} non restauré${failed > 1 ? 's' : ''} : réessayez.` : ''));
  }

  // ---- delete for good ----
  async function destroy() {
    const list = chosen();
    if (busy || !list.length) return;
    const typed = window.prompt(`Supprimer définitivement ${count(list.length)} et leurs photos ?\n\nIl sera impossible de revenir en arrière.\n\nTapez ${WORD} pour confirmer.`);
    if (typed === null) return;
    if (typed.trim().toUpperCase() !== WORD) { say(`Rien n’a été supprimé : il fallait taper ${WORD}.`); return; }
    busy = true; buttons(); say('Suppression…');

    // Everything that points to a photo is read BEFORE anything is erased: without the whole list, a shared photo could be lost
    const records = [];
    try {
      for (const name of Object.keys(HOLDERS)) (await db.collection(name).get()).docs.forEach(doc => records.push({ key: name + '/' + doc.id, name, data: doc.data() }));
    } catch (e) {
      console.error('HiddenReports: photos not checked', e);
      busy = false; buttons();
      say('Rien n’a été supprimé : les photos partagées n’ont pas pu être vérifiées. Réessayez.');
      return;
    }

    const erased = new Set();
    let failed = 0, restored = 0;
    for (const row of list) {
      const now = records.find(r => r.key === keyOf(row));
      if (!now || !ReportDelete.isDeleted(now.data)) { restored++; continue; }   // restored or gone in the meantime: left alone
      try { await db.collection(row.collection).doc(row.id).delete(); erased.add(keyOf(row)); }
      catch (e) { failed++; console.error('HiddenReports: not deleted ' + keyOf(row), e); }
    }
    const kept = new Set();
    records.filter(r => !erased.has(r.key)).forEach(r => HOLDERS[r.name](r.data).forEach(url => kept.add(pathOf(url))));
    const doomed = new Map();
    records.filter(r => erased.has(r.key)).forEach(r => PhotoService.photosFrom(r.data).forEach(p => { if (!kept.has(pathOf(p.url))) doomed.set(pathOf(p.url), p); }));
    let photos = { deleted: 0, failed: 0 };
    try { photos = await PhotoService.deletePhotos([...doomed.values()]); }
    catch (e) { console.error('HiddenReports: photos', e); photos.failed = doomed.size; }

    busy = false;
    await load();
    const s = n => (n > 1 ? 's' : '');
    say(`${count(erased.size)} supprimé${s(erased.size)} définitivement, ${photos.deleted} photo${s(photos.deleted)} effacée${s(photos.deleted)}.`
      + (failed ? ` ${count(failed)} non supprimé${s(failed)} : réessayez.` : '')
      + (restored ? ` ${count(restored)} laissé${s(restored)} (déjà restauré${s(restored)} ou absent${s(restored)}).` : '')
      + (photos.failed ? ` ${photos.failed} photo${s(photos.failed)} non effacée${s(photos.failed)} (voir le nettoyage des fichiers orphelins).` : ''));
  }

  /** Called each time the Données tab is opened (system admin): builds the section once, reads the list again. */
  function show(element, user) {
    if (!element || !user || user.role !== 'system_admin' || busy) return;
    userData = user;
    if (root !== element) { root = element; build(); }
    say('');
    load();
  }

  return { show, WORD };
})();
if (typeof window !== 'undefined') window.HiddenReports = HiddenReports;
