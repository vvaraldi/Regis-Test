/**
 * The simplified public maps: pages/public-downhill.html and pages/public-uphill.html.
 * ====================================================================================
 * One map per page (<body data-kind="downhill|uphill">), ski activity whatever the season: no banner, no links, no switches.
 * From the top: the numbers of the mountain, the map, the legend, the weather, the "mot du jour" (when its box is ticked), then
 * one grey line (copyright, last change, last check). Meant to be shown on a screen or placed in another website.
 * Data, as on pages/public-status.html: the public file first (rewritten by the function "publishStatus"; in the bike season
 * the ski activity is in the preview file), and the live Firestore listeners only when the file cannot be read.
 */
(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const kind = document.body.dataset.kind;

  let allTrails = [];   // every ski trail and lift (hidden ones left out): what the numbers count
  let allSectors = [];  // the card of a trail names its sector
  let mapSize = null;   // natural size of the map image; marker coordinates are pixels on it
  let lastWeather = null;
  let lastMessage = null;
  let markers = null;
  let fallbackStarted = false;
  let dayNight = false;   // the uphill page, once the new map (day | night side by side) is switched on
  let shownMap = null;

  /** The map image: chosen once the data says which uphill map is in use (never the old one flashing first) */
  function showMap() {
    const id = dayNight ? 'ski-rando' : TrailService.mapIdOf(kind);
    if (id === shownMap) return;
    shownMap = id;
    mapSize = null;
    el('map-wrapper').classList.toggle('ps-map__wrapper--daynight', dayNight);
    document.querySelector('.ps-main').classList.toggle('ps-main--wide', dayNight);
    MapService.showImage(el('map-image'), id);
  }

  function render() {
    const trails = allTrails.filter(t => TrailService.kindOf(t) === kind).sort((a, b) => a.id.localeCompare(b.id, 'fr', { numeric: true }));
    markers.draw(dayNight ? TrailService.dayNightMarkers(trails) : trails, mapSize);
    const times = trails.map(t => t.lastUpdated && t.lastUpdated.toDate ? t.lastUpdated.toDate().getTime() : 0).filter(Boolean);
    el('last-update').textContent = times.length ? formatDateTime(new Date(Math.max(...times))) : '--';
    const html = MountainStats.html(MountainStats.compute(allTrails));
    if (html) MountainStats.injectStyles();
    el('mountain-stats').innerHTML = html;
    el('mountain-stats').hidden = !html;
  }

  function redrawWeather() {
    const panel = el('weather-panel');
    if (!lastWeather) { panel.hidden = true; panel.innerHTML = ''; return; }
    WeatherPublic.injectStyles();
    panel.innerHTML = WeatherPublic.panelHtml(lastWeather, { icon: Network.seasonIcon() });
    panel.hidden = false;
  }

  // The "mot du jour", at the bottom: only when its box was ticked, and never after its end (a file left unwritten, a screen left open)
  function redrawMessage() {
    const box = el('daily-message');
    const m = lastMessage;
    const show = !!(m && m.showOnSimplePages !== false && typeof m.text === 'string' && m.text.trim() && (!m.validUntil || Date.now() < new Date(m.validUntil).getTime()));
    el('daily-message-text').textContent = show ? m.text : '';
    box.hidden = !show;
  }

  function showError(message) {
    el('loading').hidden = true;
    el('error').textContent = message;
    el('error').hidden = false;
  }

  const ready = () => { el('loading').hidden = true; el('error').hidden = true; };

  function applySnapshot(snapshot) {
    allTrails = snapshot.trails.filter(t => Network.matches(t) && t.archived !== true);
    allSectors = snapshot.sectors || [];
    lastWeather = snapshot.weather;
    lastMessage = snapshot.message || null;
    dayNight = kind === 'uphill' && snapshot.uphillMap === 'day-night';
    showMap();
    redrawMessage();
    if (snapshot.generatedAt) {
      el('data-checked').textContent = formatDateTime(snapshot.generatedAt);
      el('data-checked-wrap').hidden = false;
    }
    ready();
    const note = el('stale-note');
    note.hidden = !StatusSnapshot.isStale(snapshot);
    if (!note.hidden) note.textContent = snapshot.generatedAt ? `Les données n'ont pas été mises à jour depuis le ${formatDateTime(snapshot.generatedAt)}.` : 'Les données ne sont peut-être pas à jour.';
    render();
    redrawWeather();
  }

  async function readSnapshot() {
    try {
      const bucket = APP_CONFIG.firebase.storageBucket;
      let snapshot = await StatusSnapshot.fetchSnapshot(bucket);
      // status.json holds the activity of the SEASON: out of the ski season these pages read status-preview.json
      if (snapshot.network && snapshot.network !== Network.current()) snapshot = await StatusSnapshot.fetchSnapshot(bucket, undefined, true);
      if (snapshot.network && snapshot.network !== Network.current()) throw new Error('No public file for the activity ' + Network.current());
      applySnapshot(snapshot);
      return true;
    } catch (error) {
      console.warn('Status file:', error);
      return false;
    }
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error(`Failed to load ${src}`));
      document.head.appendChild(s);
    });
  }

  async function startFirestore() {
    await loadScript('https://www.gstatic.com/firebasejs/9.22.0/firebase-app-compat.js');
    await loadScript('https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore-compat.js');
    if (!firebase.apps.length) firebase.initializeApp(APP_CONFIG.firebase);
    const fs = firebase.firestore();
    if (kind === 'uphill') { dayNight = await TrailService.loadUphillMap(fs); TrailService.useNewUphillMap(false); showMap(); }

    fs.collection('trails').onSnapshot(snapshot => {
      // an empty snapshot from the local cache means "not connected yet", not "no trails"
      if (snapshot.empty && snapshot.metadata.fromCache) { el('loading').textContent = 'Connexion en cours...'; return; }
      allTrails = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })).filter(t => Network.matches(t) && t.archived !== true);
      ready();
      render();
    }, error => {
      console.error('Error loading trails:', error);
      showError("Impossible de charger l'état des sentiers. Veuillez réessayer plus tard.");
    });

    // the weather is an extra: whatever goes wrong only hides the panel
    fs.collection('weather_public').doc('latest').onSnapshot(snap => {
      lastWeather = snap.exists ? WeatherPublic.fromSdk(snap.data()) : null;
      redrawWeather();
    }, error => {
      console.error('Weather:', error);
      lastWeather = null;
      redrawWeather();
    });
  }

  async function startData() {
    if (await readSnapshot()) {
      // the file is cached for a minute: read it again about every minute, while the page is shown
      setInterval(() => { if (!document.hidden) readSnapshot(); }, StatusSnapshot.POLL_MS);
    } else if (!fallbackStarted) {
      fallbackStarted = true;
      await startFirestore();
    }
    setInterval(redrawWeather, 10 * 60 * 1000);   // the "(ancien)" mark appears by itself on a screen left open
    setInterval(redrawMessage, 60 * 1000);        // and yesterday's message goes by itself
  }

  function init() {
    Network.usePublic('ski');
    el('copyright').textContent = APP_CONFIG.branding.footerText;
    markers = StatusMarkers.create(el('map-wrapper'), () => allSectors);

    const img = el('map-image');
    const loaded = () => {
      if (!img.naturalWidth) return;
      mapSize = { width: img.naturalWidth, height: img.naturalHeight };
      render();
    };
    img.addEventListener('load', loaded);
    if (kind !== 'uphill') showMap();   // the uphill map waits for the data: it says which of the two is in use
    if (img.complete) loaded();

    startData().catch(error => {
      console.error('Failed to load the status:', error);
      showError("Impossible de charger l'application. Veuillez rafraîchir la page.");
    });
  }

  init();
})();
