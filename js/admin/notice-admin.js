/**
 * NoticeAdmin - the "Avis par courriel" tab of Administration (system admin): who is told about the openings, closings and new weather
 * readings ("Statut et météo", column `active`) and about new or changed infractions (column `infractions`), how long the status changes are
 * gathered before ONE e-mail goes, the quiet hours (Statut et météo only), and a preview of the Statut et météo e-mail.
 *
 * Data (rules: the system admin reads and writes; see functions/status-notices.js and functions/infraction-notices.js for what the functions do with it):
 *   notice_settings/config      { enabled, waitMinutes (1-10), quietEnabled, quietFrom, quietTo }  + the report the functions write back:
 *                               lastSendAt, lastResult ('ok' | 'error' | 'training'), lastError, lastChanges, lastWeather, lastRecipients, lastNote
 *                               and, for the infraction e-mails: infractionLastAt, infractionLastResult ('ok' | 'error' | 'training' | 'limit'),
 *                               infractionLastError, infractionLastRecipients, infractionLastNote
 *   notice_recipients/<id>      { name, email, active, infractions, consent, createdBy, createdAt }   the list (not necessarily Regis users)
 *   notice_queue/<id>           the changes waiting (written by the functions only; read here to show what is waiting and to preview)
 *
 * Requires: firebase (window.db), NoticeText (js/services/notice-text.js), the markup #notices-tab of user-management.html.
 */
const NoticeAdmin = (() => {
  const DEFAULTS = { enabled: false, waitMinutes: 2, quietEnabled: false, quietFrom: '22:00', quietTo: '06:00' };
  const MAX_PEOPLE = 30;
  const TIME_ZONE = 'America/Toronto';
  const EMAIL = /^[^\s@<>"',;()\[\]\\]+@[^\s@<>"',;()\[\]\\]+\.[^\s@<>"',;()\[\]\\]+$/;

  const el = id => document.getElementById(id);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isTime = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || '');
  const minutesOf = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const msOf = t => !t ? 0 : typeof t.toMillis === 'function' ? t.toMillis() : typeof t.toDate === 'function' ? t.toDate().getTime() : (t instanceof Date ? t.getTime() : (Number(t) || 0));
  const when = ts => { const ms = msOf(ts); return ms ? new Date(ms).toLocaleString('fr-CA', { dateStyle: 'medium', timeStyle: 'short' }) : '—'; };
  const hhmm = ms => new Date(ms).toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' });
  const plural = (n, one, many) => n + ' ' + (n > 1 ? many : one);
  const toast = (text, kind) => { if (typeof showToast === 'function') showToast(text, kind); };

  /** The settings as clean values (what is missing falls back to the defaults) */
  function settingsFrom(raw) {
    const r = raw || {};
    const wait = Math.round(Number(r.waitMinutes));
    return {
      enabled: r.enabled === true,
      waitMinutes: Number.isFinite(wait) ? Math.min(10, Math.max(1, wait)) : DEFAULTS.waitMinutes,
      quietEnabled: r.quietEnabled === true,
      quietFrom: isTime(r.quietFrom) ? r.quietFrom : DEFAULTS.quietFrom,
      quietTo: isTime(r.quietTo) ? r.quietTo : DEFAULTS.quietTo
    };
  }

  /** Eastern minutes since midnight of an instant (the quiet hours follow Montréal's clock) */
  function easternMinutes(ms) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms));
    return Number(parts.find(p => p.type === 'hour').value) * 60 + Number(parts.find(p => p.type === 'minute').value);
  }
  function inQuiet(ms, s) {
    if (!s.quietEnabled || s.quietFrom === s.quietTo) return false;
    const m = easternMinutes(ms), from = minutesOf(s.quietFrom), to = minutesOf(s.quietTo);
    return from < to ? (m >= from && m < to) : (m >= from || m < to);
  }

  /** Why the settings form cannot be saved, or null */
  function problem(v) {
    if (!Number.isInteger(v.waitMinutes) || v.waitMinutes < 1 || v.waitMinutes > 10) return 'Le délai est de 1 à 10 minutes.';
    if (v.quietEnabled) {
      if (!isTime(v.quietFrom) || !isTime(v.quietTo)) return 'Indiquez le début et la fin des heures silencieuses.';
      if (v.quietFrom === v.quietTo) return 'Le début et la fin des heures silencieuses doivent être différents.';
    }
    return null;
  }

  /** Why this person cannot be added, or null. people: the list as it is now. */
  function personProblem(input, people) {
    const name = String(input.name || '').trim(), email = String(input.email || '').trim();
    if (!name) return 'Écrivez le nom de la personne.';
    if (name.length > 80) return 'Le nom est trop long (80 caractères au plus).';
    if (!EMAIL.test(email) || email.length > 254) return 'Ce courriel n’est pas valide.';
    if ((people || []).some(p => String(p.email || '').toLowerCase() === email.toLowerCase())) return 'Ce courriel est déjà dans la liste.';
    if ((people || []).length >= MAX_PEOPLE) return 'La liste est pleine (' + MAX_PEOPLE + ' personnes au plus).';
    if (!input.consent) return 'Cochez la case : la personne doit avoir accepté de recevoir ces avis.';
    return null;
  }

  let ref = null, user = null, started = false;
  let config = null, people = [], queue = [];
  const confirmAsk = text => window.confirm(text);

  const settings = () => settingsFrom(config);
  const formValues = () => ({
    waitMinutes: parseInt(el('nt-wait').value, 10), quietEnabled: el('nt-quiet-on').checked,
    quietFrom: el('nt-quiet-from').value, quietTo: el('nt-quiet-to').value
  });

  /** What is waiting: the changes that would really be told (cancelled ones are not in the queue), and whether a reading is waiting */
  function pendingOf(entries) {
    // a temporary closure of a whole activity (or its reopening) counts for one change, whatever the number of trails
    const rows = (entries || []).filter(e => (e.kind === 'status' && NoticeText.categoryOf(e)) || (e.kind === 'closure' && e.from !== e.to));
    const weather = (entries || []).some(e => e.kind === 'weather');
    const messageIds = (entries || []).filter(e => e.kind === 'message').reduce((all, e) => all.concat(e.ids || []), []);
    return { changes: rows.length, weather, messageIds, oldest: (entries || []).reduce((m, e) => { const t = msOf(e.firstAt); return t && (!m || t < m) ? t : m; }, 0) };
  }

  function renderState() {
    const s = settings();
    const badge = el('nt-state');
    badge.textContent = s.enabled ? '▶ En marche' : '⏸ En pause';
    badge.className = 'badge ' + (s.enabled ? 'badge-success' : 'badge-warning');
    el('nt-toggle-btn').textContent = s.enabled ? '⏸ Mettre en pause' : '▶ Mettre en marche';
    el('nt-pause-note').hidden = s.enabled;
    if (!el('nt-form').dataset.dirty) {
      el('nt-wait').value = s.waitMinutes;
      el('nt-quiet-on').checked = s.quietEnabled; el('nt-quiet-from').value = s.quietFrom; el('nt-quiet-to').value = s.quietTo;
    }
    const failed = config && config.lastResult === 'error';
    el('nt-error').hidden = !failed;
    el('nt-error').textContent = failed ? 'Le dernier envoi a échoué (il sera réessayé chaque minute) : ' + (config.lastError || 'erreur inconnue') : '';
    let last = 'Pas encore d’envoi.';
    if (config && config.lastSendAt) {
      const what = [config.lastMessage ? 'mot du jour' : '', config.lastChanges ? plural(config.lastChanges, 'changement', 'changements') : '', config.lastWeather ? 'météo' : ''].filter(Boolean).join(' + ');
      if (config.lastResult === 'ok' && config.lastRecipients) last = when(config.lastSendAt) + ' : ' + what + ', envoyé à ' + plural(config.lastRecipients, 'personne', 'personnes') + '.';
      else if (config.lastResult === 'error') last = when(config.lastSendAt) + ' : échec (' + what + ').';
      else last = when(config.lastSendAt) + ' : ' + (config.lastNote || what);
    }
    el('nt-last').textContent = last;
    // the e-mail of the last infraction (sent right away, written by the function noticeOnInfraction)
    let inf = 'Pas encore d’avis d’infraction.';
    const res = config && config.infractionLastResult;
    if (config && config.infractionLastAt) {
      if (res === 'ok') inf = when(config.infractionLastAt) + ' : envoyé à ' + plural(config.infractionLastRecipients || 0, 'personne', 'personnes') + (config.infractionLastNote ? ' (' + config.infractionLastNote + ').' : '.');
      else if (res === 'error') inf = when(config.infractionLastAt) + ' : échec.';
      else inf = when(config.infractionLastAt) + ' : ' + (config.infractionLastNote || '');
    }
    el('nt-inf-last').textContent = inf;
    const infFailed = res === 'error' || res === 'limit';
    el('nt-inf-error').hidden = !infFailed;
    el('nt-inf-error').textContent = res === 'error' ? 'Le dernier avis d’infraction n’est pas parti (il n’est pas réessayé) : ' + (config.infractionLastError || 'erreur inconnue')
      : res === 'limit' ? (config.infractionLastNote || 'Limite de courriels par heure atteinte.') : '';
    renderPending();
  }

  function renderPending() {
    const s = settings(), p = pendingOf(queue);
    const parts = [];
    if (p.messageIds.length) parts.push('un mot du jour');
    if (p.changes) parts.push(plural(p.changes, 'changement d’état', 'changements d’état'));
    if (p.weather) parts.push('un relevé météo');
    el('nt-pending').textContent = !s.enabled ? '— (en pause : rien n’est collecté)' : parts.length ? parts.join(' + ') : 'Rien en attente.';
    let next = '—';
    if (s.enabled && p.oldest) {
      const due = p.oldest + s.waitMinutes * 60000;
      if (inQuiet(due, s)) next = 'à la fin des heures silencieuses (' + s.quietTo + ', heure de l’Est)';
      else next = due <= Date.now() ? 'dans la minute qui vient' : 'vers ' + hhmm(due) + ' (au plus une minute plus tard)';
    }
    el('nt-next').textContent = next;
  }

  function renderPeople() {
    const sorted = people.slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'fr'));
    el('nt-people-tbody').innerHTML = sorted.length ? sorted.map(p => `<tr>
        <td>${esc(p.name)}</td><td>${esc(p.email)}</td>
        <td><label class="nt-check"><input type="checkbox" data-person="${esc(p.id)}" ${p.active !== false ? 'checked' : ''} aria-label="${esc(p.name)} reçoit Statut et météo"> ${p.active !== false ? 'Oui' : 'Non'}</label></td>
        <td><label class="nt-check"><input type="checkbox" data-infractions="${esc(p.id)}" ${p.infractions === true ? 'checked' : ''} aria-label="${esc(p.name)} reçoit les avis d’infractions"> ${p.infractions === true ? 'Oui' : 'Non'}</label></td>
        <td><button type="button" class="btn btn-ghost btn-sm" data-remove="${esc(p.id)}" aria-label="Retirer ${esc(p.name)} de la liste">🗑️ Retirer</button></td></tr>`).join('')
      : '<tr><td colspan="5">Personne dans la liste.</td></tr>';
    const active = people.filter(p => p.active !== false).length;
    const withInf = people.filter(p => p.infractions === true).length;
    el('nt-people-hint').textContent = !people.length ? 'La liste est vide : personne ne recevra de courriel.'
      : !active && !withInf ? 'Personne n’est coché : personne ne recevra de courriel.'
      : plural(active, 'personne reçoit', 'personnes reçoivent') + ' Statut et météo, ' + plural(withInf, 'personne reçoit', 'personnes reçoivent') + ' les avis d’infractions, sur ' + people.length + ' dans la liste (' + MAX_PEOPLE + ' au plus).';
    el('nt-people-tbody').querySelectorAll('[data-person]').forEach(box => box.addEventListener('change', () => setActive(box.dataset.person, box.checked)));
    el('nt-people-tbody').querySelectorAll('[data-infractions]').forEach(box => box.addEventListener('change', () => setInfractions(box.dataset.infractions, box.checked)));
    el('nt-people-tbody').querySelectorAll('[data-remove]').forEach(btn => btn.addEventListener('click', () => removePerson(btn.dataset.remove)));
  }

  async function write(fields, okMessage) {
    try {
      await ref.set(Object.assign({ updatedAt: firebase.firestore.FieldValue.serverTimestamp(), updatedBy: user }, fields), { merge: true });
      if (okMessage) toast(okMessage, 'success');
      return true;
    } catch (e) {
      console.error('Notice settings:', e);
      toast('Impossible d’enregistrer (droits ou connexion).', 'error');
      return false;
    }
  }

  const toggle = () => write({ enabled: !settings().enabled }, settings().enabled ? 'Avis en pause : rien n’est collecté ni envoyé.' : 'Avis en marche : les changements à venir seront envoyés.');

  async function save(event) {
    if (event) event.preventDefault();
    const v = formValues();
    const why = problem(v);
    el('nt-form-error').textContent = why || '';
    el('nt-form-error').hidden = !why;
    if (why) return;
    if (await write(v, 'Réglages enregistrés : ils s’appliquent dès la prochaine minute.')) delete el('nt-form').dataset.dirty;
  }

  async function addPerson(event) {
    if (event) event.preventDefault();
    const input = { name: el('nt-add-name').value, email: el('nt-add-email').value, consent: el('nt-add-consent').checked };
    const why = personProblem(input, people);
    el('nt-add-error').textContent = why || '';
    el('nt-add-error').hidden = !why;
    if (why) return;
    try {
      await window.db.collection('notice_recipients').add({ name: input.name.trim(), email: input.email.trim(), active: true, infractions: false, consent: true, createdBy: user, createdAt: firebase.firestore.FieldValue.serverTimestamp() });
      el('nt-add-name').value = ''; el('nt-add-email').value = ''; el('nt-add-consent').checked = false;
      toast('Personne ajoutée à la liste.', 'success');
    } catch (e) {
      console.error('Notice list:', e);
      el('nt-add-error').textContent = 'Impossible d’ajouter cette personne (droits ou connexion).';
      el('nt-add-error').hidden = false;
    }
  }

  async function setActive(id, active) {
    try { await window.db.collection('notice_recipients').doc(id).update({ active, updatedBy: user, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }); }
    catch (e) { console.error('Notice list:', e); toast('Impossible de modifier cette personne.', 'error'); }
  }

  async function setInfractions(id, infractions) {
    try { await window.db.collection('notice_recipients').doc(id).update({ infractions, updatedBy: user, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }); }
    catch (e) { console.error('Notice list:', e); toast('Impossible de modifier cette personne.', 'error'); }
  }

  async function removePerson(id) {
    const p = people.find(x => x.id === id);
    if (!p || !NoticeAdmin.confirm('Retirer ' + p.name + ' (' + p.email + ') de la liste ? Elle ne recevra plus d’avis.')) return;
    try { await window.db.collection('notice_recipients').doc(id).delete(); toast('Personne retirée de la liste.', 'success'); }
    catch (e) { console.error('Notice list:', e); toast('Impossible de retirer cette personne.', 'error'); }
  }

  /** The e-mail as it would go now: the waiting changes if there are some, else an example */
  async function preview() {
    const pending = pendingOf(queue);
    const now = new Date();
    let built, kind;
    if (pending.changes || pending.weather || pending.messageIds.length) {
      const entries = queue.filter(e => e.kind === 'status');
      let sectors = [], weather = null;
      const messages = [];
      try {
        if (entries.length) { const snap = await window.db.collection('sectors').get(); sectors = snap.docs.map(d => Object.assign({ id: d.id }, d.data())).map(s => ({ id: s.id, name: s.name || s.id, order: Number.isFinite(s.order) ? s.order : null })); }
        if (pending.weather) {
          weather = true;
          const w = await window.db.collection('weather_public').doc('latest').get();
          const d = w.exists ? w.data() : null;
          if (d && d.recordedAt) weather = { locationName: d.locationName || '', recordedAt: new Date(msOf(d.recordedAt)).toISOString(), measures: d.measures || {} };
        }
        // the waiting "mot du jour", as it reads now (the ended ones are not sent; of two for the same day the function keeps the last one)
        for (const id of pending.messageIds) {
          const snap = await window.db.collection('daily_messages').doc(id).get();
          const m = snap.exists ? snap.data() : null;
          const words = m && typeof MessageService !== 'undefined' ? MessageService.mailText(m.texts) : '';
          if (words && (!m.validUntil || now.getTime() < msOf(m.validUntil))) messages.push({ text: words, startsAt: msOf(m.validFrom) > now.getTime() ? new Date(msOf(m.validFrom)).toISOString() : null });
        }
      } catch (e) { console.warn('Notice preview:', e); }
      built = NoticeText.build({ entries, closures: queue.filter(e => e.kind === 'closure'), weather, messages, sectors, now });
      kind = 'Ce qui partirait maintenant (les changements en attente).';
    }
    if (!built) { built = NoticeText.build(NoticeText.sample(now)); kind = 'Exemple inventé : rien n’est en attente.'; }
    el('nt-preview-kind').textContent = kind;
    el('nt-preview-subject').textContent = 'Objet : ' + built.subject;
    el('nt-preview').textContent = built.text;
    el('nt-preview').hidden = false;
  }

  function init(userId) {
    if (started) return;
    started = true;
    user = userId || null;
    ref = window.db.collection('notice_settings').doc('config');
    el('nt-toggle-btn').addEventListener('click', toggle);
    el('nt-form').addEventListener('submit', save);
    el('nt-add-form').addEventListener('submit', addPerson);
    el('nt-preview-btn').addEventListener('click', preview);
    ['nt-wait', 'nt-quiet-on', 'nt-quiet-from', 'nt-quiet-to'].forEach(id => el(id).addEventListener('input', () => { el('nt-form').dataset.dirty = '1'; }));
    ['nt-quiet-on'].forEach(id => el(id).addEventListener('change', () => { el('nt-form').dataset.dirty = '1'; }));
    const failed = what => error => { console.error('Notices (' + what + '):', error); el('nt-error').hidden = false; el('nt-error').textContent = 'Lecture impossible (règles de sécurité non publiées ?).'; };
    ref.onSnapshot(snap => { config = snap.exists ? snap.data() : null; renderState(); }, failed('settings'));
    window.db.collection('notice_recipients').onSnapshot(snap => { people = snap.docs.map(d => Object.assign({ id: d.id }, d.data())); renderPeople(); }, failed('list'));
    window.db.collection('notice_queue').onSnapshot(snap => { queue = snap.docs.map(d => Object.assign({ id: d.id }, d.data())); renderPending(); }, failed('queue'));
  }

  return { init, settingsFrom, problem, personProblem, pendingOf, inQuiet, preview, confirm: confirmAsk, DEFAULTS, MAX_PEOPLE };
})();
