/**
 * DataCleanup - Administration > Données, the box "Nettoyage des anciennes données" (system admin only).
 * =================================================================================================
 * One application at a time (a selector on top), then
 *   - a small line with what the database holds for it (all activities together),
 *   - a reminder to EXPORT first (the box above),
 *   - "Supprimer avant le" : the old records of the chosen activity, with their photos. A backup file is
 *     downloaded automatically before anything is deleted,
 *   - the orphan-photo check (js/services/storage-cleanup.js), for the apps that have photos.
 * These tools used to be the "Gestion des données" tab of the five Admin pages (Inspections, Infractions,
 * Signalisations, Entretien, Météo). Deleting is reserved to the system admin (Firestore and Storage rules).
 *
 * Needs: db, firebase, Network, APP_CONFIG, PhotoService, ReportDelete, WeatherService (Météo), StorageCleanup.
 */
const DataCleanup = (() => {
  'use strict';

  const stamp = date => firebase.firestore.Timestamp.fromDate(date);
  const toDate = value => (value && value.toDate ? value.toDate() : (value ? new Date(value) : null));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const number = n => (typeof n === 'number' ? n.toLocaleString('fr-CA') : String(n));
  const none = '—';

  /** The ids of the documents of a collection that belong to an activity (trails, shelters) */
  async function idsOf(collection, net) {
    const snap = await db.collection(collection).get();
    return new Set(snap.docs.filter(doc => Network.of(doc.data()) === net).map(doc => doc.id));
  }

  /**
   * The applications. For each: what the database holds (`overview`, all activities together) and how to
   * find and delete the old records (`deleteOld(choice)`, choice = { net, type }).
   *   activity: true = the records belong to an activity (a selector), a string = to that one only, false = none (Météo)
   */
  const APPS = [
    {
      id: 'inspection', icon: '🔍', name: 'Inspections', orphanApp: 'inspection', activity: true, types: true,
      async overview() {
        const [trailSnap, shelterSnap] = await Promise.all([db.collection('trail_inspections').get(), db.collection('shelter_inspections').get()]);
        const trailReports = ReportDelete.live(trailSnap.docs), shelterReports = ReportDelete.live(shelterSnap.docs);
        let photos = 0;
        trailReports.concat(shelterReports).forEach(doc => { photos += PhotoService.photosFrom(doc.data()).length; });
        return [{ label: 'Inspections de sentiers', value: trailReports.length }, { label: 'Inspections d\'abris', value: shelterReports.length }, { label: 'Photos', value: photos }];
      },
      deleteOld({ net, type }) {
        return {
          noun: type === 'trail' ? 'les inspections de sentiers' : type === 'shelter' ? 'les inspections d\'abris' : 'toutes les inspections',
          backupName: 'backup-inspections',
          async find(before) {
            const items = [];
            if (type === 'all' || type === 'trail') {
              const ids = await idsOf('trails', net);
              const snap = await db.collection('trail_inspections').where('date', '<=', stamp(before)).get();
              snap.forEach(doc => { if (ids.has(doc.data().trail_id)) items.push({ collection: 'trail_inspections', id: doc.id, data: doc.data() }); });
            }
            if (type === 'all' || type === 'shelter') {
              const ids = await idsOf('shelters', net);
              const snap = await db.collection('shelter_inspections').where('date', '<=', stamp(before)).get();
              snap.forEach(doc => { if (ids.has(doc.data().shelter_id)) items.push({ collection: 'shelter_inspections', id: doc.id, data: doc.data() }); });
            }
            return items;
          },
          async remove(item) {
            await PhotoService.deletePhotosFrom(item.data);   // every stored format; a missing file never blocks the record
            await db.collection(item.collection).doc(item.id).delete();
          }
        };
      }
    },
    {
      id: 'infraction', icon: '🚨', name: 'Infractions', orphanApp: 'infraction', activity: true,
      async overview() {
        const snap = await db.collection('infractions').get();
        let photos = 0;
        snap.forEach(doc => { photos += PhotoService.photosFrom(doc.data()).length; });
        return [{ label: 'Infractions', value: snap.size }, { label: 'Photos', value: photos }];
      },
      deleteOld({ net }) {
        return {
          noun: 'les infractions', backupName: 'backup-infractions',
          async find(before) {
            const snap = await db.collection('infractions').where('createdAt', '<=', stamp(before)).get();
            return snap.docs.filter(doc => Network.of(doc.data()) === net).map(doc => ({ collection: 'infractions', id: doc.id, data: doc.data() }));
          },
          async remove(item) {
            await PhotoService.deletePhotosFrom(item.data);
            if (item.data.offenderQRImageUrl) await PhotoService.deletePhotos([{ url: item.data.offenderQRImageUrl }]);
            await db.collection(item.collection).doc(item.id).delete();
          }
        };
      }
    },
    {
      id: 'signalisation', icon: '🚧', name: 'Signalisations', orphanApp: 'signalisation', activity: true,
      async overview() {
        const snap = await db.collection('signalisations').get();
        const reports = ReportDelete.live(snap.docs);
        let photos = 0;
        reports.forEach(doc => { photos += PhotoService.photosFrom(doc.data()).length; });
        return [{ label: 'Signalisations', value: reports.length }, { label: 'Photos', value: photos }];
      },
      deleteOld({ net }) {
        return {
          noun: 'les signalisations', backupName: 'backup-signalisations',
          async find(before) {
            const snap = await db.collection('signalisations').where('createdAt', '<=', stamp(before)).get();
            return snap.docs.filter(doc => Network.of(doc.data()) === net).map(doc => ({ collection: 'signalisations', id: doc.id, data: doc.data() }));
          },
          async remove(item) {
            await PhotoService.deletePhotosFrom(item.data);
            await db.collection(item.collection).doc(item.id).delete();
          }
        };
      }
    },
    {
      id: 'maintenance', icon: '🪏', name: 'Entretien', orphanApp: 'maintenance', activity: 'bike',   // Entretien only exists for the bike activity
      async overview() {
        const [logs, volunteers] = await Promise.all([db.collection('maintenance_logs').get(), db.collection('volunteers').get()]);
        let jobs = 0, photos = 0;
        logs.forEach(doc => { (doc.data().entries || []).forEach(e => { jobs++; photos += PhotoService.urlsFrom({ photos: e.photos }).length; }); });
        return [{ label: 'Rapports', value: logs.size }, { label: 'Travaux', value: jobs }, { label: 'Photos', value: photos }, { label: 'Bénévoles inscrits', value: volunteers.size }];
      },
      deleteOld({ net }) {
        return {
          noun: 'les rapports d\'entretien', backupName: 'backup-entretien',
          async find(before) {
            const snap = await db.collection('maintenance_logs').where('date', '<=', stamp(before)).get();
            return snap.docs.filter(doc => Network.of(doc.data()) === net).map(doc => ({ collection: 'maintenance_logs', id: doc.id, data: doc.data() }));
          },
          async remove(item) {
            await PhotoService.deletePhotos((item.data.entries || []).flatMap(e => e.photos || []));
            await db.collection(item.collection).doc(item.id).delete();
          }
        };
      }
    },
    {
      id: 'meteo', icon: '🌦️', name: 'Météo', orphanApp: null, activity: false,   // the readings belong to no activity; no photos
      async overview() {
        const snap = await db.collection('weather_records').get();
        const times = snap.docs.map(d => toDate(d.data().recordedAt)).filter(Boolean).sort((a, b) => a - b);
        const fmt = d => d.toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' });
        return [
          { label: 'Relevés', value: snap.size },
          { label: 'Premier relevé', value: times.length ? fmt(times[0]) : none },
          { label: 'Dernier relevé', value: times.length ? fmt(times[times.length - 1]) : none },
          { label: 'Avec valeurs du web', value: snap.docs.filter(d => d.data().web && d.data().web.fields).length }
        ];
      },
      deleteOld() {
        return {
          noun: 'les relevés météo', scope: '(hiver et été)', backupName: 'backup-meteo',
          async find(before) {
            const snap = await db.collection('weather_records').where('recordedAt', '<=', stamp(before)).get();
            return snap.docs.filter(doc => { const t = toDate(doc.data().recordedAt); return t && t <= before; })
              .map(doc => ({ collection: 'weather_records', id: doc.id, data: doc.data() }));
          },
          async remove(item) { await db.collection(item.collection).doc(item.id).delete(); },
          // the public "latest reading" follows (it could have been one of those just deleted)
          async done() { await WeatherService.publishLatest(db, firebase); }
        };
      }
    }
  ];

  let root = null, app = APPS[0], busy = false, loading = 0, previewing = 0, netChoice = null;   // netChoice: the activity the person picked (kept from one application to the next)
  const part = id => root && root.querySelector('#' + id);

  const networkIds = () => Object.keys(APP_CONFIG.networks);
  const netLabel = id => (APP_CONFIG.networks[id] ? `${APP_CONFIG.networks[id].icon} ${APP_CONFIG.networks[id].name}` : id);
  const choice = () => ({ net: part('cleanup-net').value, type: part('cleanup-type').value });

  function say(text, kind) {
    const p = part('cleanup-message');
    p.textContent = text || '';
    p.className = 'cleanup-message' + (text && kind ? ' cleanup-message--' + kind : '');
  }

  // ---- what the database holds: ONE small line ----
  async function loadCounts() {
    const mine = ++loading, line = part('cleanup-counts');
    line.textContent = 'Contenu de la base de données : lecture…';
    try {
      const items = await app.overview();
      if (mine !== loading) return;
      line.textContent = 'Dans la base de données (ski et vélo ensemble) : ' + items.map(i => `${i.label} ${number(i.value)}`).join(' · ');
    } catch (error) {
      if (mine !== loading) return;
      console.error('DataCleanup: the counts could not be read', error);
      line.textContent = 'Contenu de la base de données : lecture impossible.';
    }
  }

  // ---- the old records ----
  const beforeDate = () => {
    const value = part('cleanup-before').value;
    if (!value) return null;
    const d = new Date(value);
    d.setHours(23, 59, 59, 999);
    return d;
  };

  async function preview() {
    const mine = ++previewing, before = beforeDate(), box = part('cleanup-preview'), button = part('cleanup-delete');
    if (!before) { box.hidden = true; button.disabled = true; return; }
    try {
      const items = await app.deleteOld(choice()).find(before);
      if (mine !== previewing) return;
      part('cleanup-count').textContent = items.length;
      part('cleanup-with-photos').hidden = !app.orphanApp;
      box.hidden = false;
      button.disabled = busy || items.length === 0;
    } catch (error) {
      if (mine !== previewing) return;
      console.error('DataCleanup: the old records could not be counted', error);
      box.hidden = true; button.disabled = true;
      say('Impossible de compter les enregistrements : ' + error.message, 'error');
    }
  }

  async function deleteOld() {
    const before = beforeDate();
    if (!before || busy) return;
    const { net } = choice(), spec = app.deleteOld(choice());
    const where = spec.scope || (app.activity ? `de l'activité « ${APP_CONFIG.networks[net].name} »` : '');
    if (!window.confirm(`Êtes-vous sûr de vouloir supprimer ${spec.noun} ${where} avant le ${before.toLocaleDateString('fr-CA')}?\n\nUn fichier de sauvegarde sera téléchargé automatiquement.\n\nCette action est IRRÉVERSIBLE.`)) return;
    busy = true; part('cleanup-delete').disabled = true;
    try {
      say('Création de la sauvegarde...', 'info');
      const items = await spec.find(before);
      if (!items.length) { say('Rien à supprimer.', 'ok'); return; }

      // Backup first (Firestore Timestamps become ISO dates)
      const backup = { exportDate: new Date().toISOString(), beforeDate: before.toISOString(), count: items.length, records: items.map(i => ({ collection: i.collection, id: i.id, ...i.data })) };
      const json = JSON.stringify(backup, (key, value) => (value && typeof value === 'object' && value.seconds !== undefined && value.nanoseconds !== undefined ? new Date(value.seconds * 1000).toISOString() : value), 2);
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${spec.backupName}-${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      let deleted = 0;
      for (const item of items) {
        await spec.remove(item);   // its photos, then the record itself
        deleted++;
        if (deleted % 10 === 0) say(`Suppression : ${deleted}/${items.length}...`, 'info');
      }
      if (spec.done) await spec.done();
      say(`${deleted} enregistrement(s) supprimé(s) avec succès. Sauvegarde téléchargée.`, 'ok');
      loadCounts();
    } catch (error) {
      console.error('DataCleanup: deleting failed', error);
      say('Erreur lors de la suppression : ' + error.message, 'error');
    } finally {
      busy = false;
      await preview();
    }
  }

  // ---- the application chosen ----
  function showApp() {
    const owns = app.activity === true, fixed = typeof app.activity === 'string';
    const select = part('cleanup-net');
    if (owns) {
      select.innerHTML = networkIds().map(id => `<option value="${id}">${esc(netLabel(id))}</option>`).join('');
      select.value = netChoice && networkIds().includes(netChoice) ? netChoice : (networkIds().includes(Network.current()) ? Network.current() : networkIds()[0]);
    } else if (fixed) {
      select.innerHTML = `<option value="${app.activity}">${esc(netLabel(app.activity))}</option>`;
    } else {
      select.innerHTML = '';
    }
    part('cleanup-net-group').hidden = !(owns || fixed);
    select.disabled = fixed;
    part('cleanup-type-group').hidden = !app.types;
    if (!app.types) part('cleanup-type').value = 'all';
    say('');
    part('cleanup-desc').textContent = `Supprime pour de bon ${app.deleteOld({ net: select.value, type: 'all' }).noun}${app.orphanApp ? ', avec leurs photos,' : ''} ${app.activity ? 'de l\'activité choisie' : '(hiver et été)'}, avant la date indiquée. Un fichier de sauvegarde est téléchargé automatiquement avant la suppression.`;

    const orphans = part('cleanup-orphans');
    orphans.innerHTML = '';
    if (app.orphanApp) {
      if (typeof StorageCleanup === 'undefined') orphans.innerHTML = '<div class="cleanup-message cleanup-message--error">Outil de nettoyage indisponible : le fichier js/services/storage-cleanup.js n\'est pas chargé (déploiement incomplet ou cache : rechargez la page avec Ctrl+F5).</div>';
      else StorageCleanup.mount(orphans, app.orphanApp, { onDone: loadCounts });
    }
    loadCounts();
    preview();
  }

  function mount(container) {
    root = container;
    root.innerHTML = `
      <div class="data-export-section__header"><span>🧹</span><h3>Nettoyage des anciennes données</h3></div>
      <div class="cleanup-bar">
        <div class="form-group"><label class="form-label" for="cleanup-app">Application</label>
          <select class="form-select" id="cleanup-app" style="width: auto;">${APPS.map(a => `<option value="${a.id}">${a.icon} ${esc(a.name)}</option>`).join('')}</select></div>
        <div class="form-group" id="cleanup-net-group"><label class="form-label" for="cleanup-net">Activité</label>
          <select class="form-select" id="cleanup-net" style="width: auto;"></select></div>
      </div>
      <p class="cleanup-counts" id="cleanup-counts" aria-live="polite"></p>
      <div class="cleanup-warning" role="note">⚠️ <strong>Exportez d'abord</strong> les données dont vous avez besoin (boîte « Exporter les données d'activité » ci-dessus) : la suppression est définitive. Un fichier de sauvegarde est aussi téléchargé automatiquement.</div>
      <div class="management-section management-section--danger">
        <div class="management-section__title">🗑️ Supprimer les anciennes données</div>
        <div class="management-section__desc" id="cleanup-desc"></div>
        <div class="form-row">
          <div class="form-group"><label class="form-label" for="cleanup-before">Supprimer avant le</label>
            <input type="date" class="form-input" id="cleanup-before"></div>
          <div class="form-group" id="cleanup-type-group"><label class="form-label" for="cleanup-type">Type d'inspection</label>
            <select class="form-select" id="cleanup-type">
              <option value="all">Tous (sentiers + abris)</option>
              <option value="trail">Sentiers uniquement</option>
              <option value="shelter">Abris uniquement</option>
            </select></div>
          <div class="form-group" style="flex: 0 0 auto;"><button type="button" class="btn btn-danger" id="cleanup-delete" disabled>Supprimer</button></div>
        </div>
        <p id="cleanup-preview" class="cleanup-preview" hidden><span id="cleanup-count">0</span> enregistrement(s) seront supprimé(s)<span id="cleanup-with-photos"> avec leurs photos</span>.</p>
        <p id="cleanup-message" class="cleanup-message" role="status" aria-live="polite"></p>
      </div>
      <div id="cleanup-orphans"></div>`;
    part('cleanup-app').addEventListener('change', () => { app = APPS.find(a => a.id === part('cleanup-app').value) || APPS[0]; showApp(); });
    part('cleanup-net').addEventListener('change', () => { if (app.activity === true) netChoice = part('cleanup-net').value; say(''); preview(); });
    part('cleanup-type').addEventListener('change', () => { say(''); preview(); });
    part('cleanup-before').addEventListener('change', () => { say(''); preview(); });
    part('cleanup-delete').addEventListener('click', deleteOld);
    app = APPS[0];
    showApp();
  }

  return { mount, APPS };
})();
window.DataCleanup = DataCleanup;
