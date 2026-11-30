/**
 * network.js - The current activity (network) for the portal
 * ===========================================================
 * Which activity (ski, bike, ...) the user is working in, and what that
 * activity has (map, shelters, ...). Settings live in APP_CONFIG.networks.
 *
 * Load it right after config.js (before layout.js). auth.js calls
 * Network.setUser(userData) once the user is known, so pages can rely on
 * Network.current() inside checkAuthStatus' onAuthenticated callback.
 *
 * Which activity is current, in order:
 *   1. the user's own choice (header switcher), if it is one of their
 *      activities AND was made during the current season. A choice made last
 *      season is ignored, so nobody opens the ski app in July because of
 *      what they picked last winter. Only administrators and system admins
 *      have the switcher; everybody else follows the season;
 *   2. the season's activity (APP_CONFIG.networks[id].season), if allowed;
 *   3. the first activity the user has.
 * A user's activities are inspectors/{uid}.networks (a system_admin has all).
 *
 * The choice follows the PERSON: it is saved in their profile
 * (inspectors/{uid}.preferences.network = { id, season, year }, the rules
 * already let a user write their own preferences), so the browser, the
 * home-screen app and the other devices show the same activity. A copy stays in
 * the browser (orford-network): it is used when the profile holds nothing for
 * this season, and it wins while it is "pending", that is while the profile has
 * not confirmed it (no signal). The browser's copy of one person is never
 * applied to another one. Uses window.db when it exists (the signed-in pages).
 */
const Network = (function () {
  'use strict';

  const STORAGE_KEY = 'orford-network';
  const SAVE_WAIT_MS = 1500;   // how long a switch waits for the profile before reloading anyway (no signal)
  const ids = Object.keys(APP_CONFIG.networks);
  let allowed = [];
  let currentId = null;
  let switchable = false;
  let userId = null;

  // ---- Season -----------------------------------------------------------------
  // A season is { from: {month, day}, to: {month, day} } (config.js); it may run over New Year.
  const mmdd = (month, day) => month * 100 + day;
  function dateInSeason(season, date) {
    const value = mmdd(date.getMonth() + 1, date.getDate());
    const from = mmdd(season.from.month, season.from.day);
    const to = mmdd(season.to.month, season.to.day);
    return from <= to ? (value >= from && value <= to) : (value >= from || value <= to);
  }

  // The network whose season includes the date; otherwise the default one
  function ofSeason(date) {
    const day = date || api.now();
    const inSeason = ids.find(id => APP_CONFIG.networks[id].season && dateInSeason(APP_CONFIG.networks[id].season, day));
    return inSeason || APP_CONFIG.defaultNetworks[0];
  }

  // ---- The user's own choice ----------------------------------------------------
  function readChoice() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch (e) { return null; }
  }

  function saveChoice(choice, uid, pending) {
    const copy = Object.assign({}, choice);
    delete copy.pending;
    if (uid) copy.uid = uid;
    if (pending) copy.pending = true;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(copy)); } catch (e) { /* private mode */ }
  }

  /** A choice made now: the activity, and the season it was made in (its activity and the year it started) */
  const newChoice = id => ({ id, season: ofSeason(), year: seasonRange(ofSeason()).start.getFullYear() });
  /** Made during the running season? (a choice stored before the year was recorded is judged on the activity only) */
  const ofThisSeason = c => !!c && c.season === ofSeason() && (c.year === undefined || c.year === seasonRange(ofSeason()).start.getFullYear());

  /** Writes the choice in the person's profile; null when there is no profile to write, else a promise of true (saved) or false. */
  function saveToProfile(uid, choice) {
    if (!uid || typeof window === 'undefined' || !window.db) return null;
    let write;
    try { write = window.db.collection('inspectors').doc(uid).update({ 'preferences.network': { id: choice.id, season: choice.season, year: choice.year } }); }
    catch (e) { write = Promise.reject(e); }
    return Promise.resolve(write).then(() => {
      saveChoice(choice, uid, false);
      return true;
    }, e => {
      console.warn('Network: the activity could not be saved in the profile; it is kept in this browser.', e);
      return false;
    });
  }

  function allowedFor(userData) {
    if (!userData) return [];
    if (userData.role === 'system_admin') return ids.slice();
    return (Array.isArray(userData.networks) ? userData.networks : []).filter(id => ids.includes(id));
  }

  // ---- Public API -----------------------------------------------------------------

  // Only administrators and system admins may switch activity by hand (ski <-> bike); the others follow the season
  const canSwitchFor = userData => !!userData && (userData.role === 'admin' || userData.role === 'system_admin');

  /** Called by auth.js once the user is known. Returns the current network id (or null). */
  function setUser(userData) {
    allowed = allowedFor(userData);
    switchable = canSwitchFor(userData);
    // A page for a feature only some activities have (<body data-feature="weather">: the Météo app is for the ski season) offers only those
    // activities: no switch to the others, and nobody lands on a bike season that has no such page. A user who has none of them keeps their
    // own list, so the page can say that the feature is not used in their activity.
    const wanted = document.body && document.body.dataset.feature;
    if (wanted) {
      const withFeature = allowed.filter(id => APP_CONFIG.networks[id].features && APP_CONFIG.networks[id].features[wanted]);
      if (withFeature.length) allowed = withFeature;
    }
    const season = ofSeason();
    userId = (userData && userData.uid) || null;
    const local = readChoice();
    const localOk = ofThisSeason(local) && (!local.uid || !userId || local.uid === userId);
    const pending = localOk && local.pending === true && !!userId && local.uid === userId;
    const profile = userData && userData.preferences && userData.preferences.network;
    // in this order: chosen here and not confirmed yet, the person's choice on any device, this browser's choice
    const choice = [pending && local, ofThisSeason(profile) && profile, localOk && local].find(c => c && allowed.includes(c.id));

    // (a stored choice is ignored for a user who cannot switch: it may date from when they could)
    if (switchable && choice) currentId = choice.id;
    else if (allowed.includes(season)) currentId = season;
    else currentId = allowed[0] || null;

    if (switchable && pending) saveToProfile(userId, local);   // try again

    if (currentId) document.body.dataset.network = currentId;
    document.dispatchEvent(new CustomEvent('networkReady', { detail: { current: currentId, allowed: allowed.slice(), canSwitch: switchable && allowed.length > 1, followsSeason: !switchable } }));
    return currentId;
  }

  /** Public pages (no login): the season's network, or ?network=bike to look at another one. A page made for one activity names it (`only`). */
  function usePublic(only) {
    const asked = only || new URLSearchParams(window.location.search).get('network');
    currentId = ids.includes(asked) ? asked : ofSeason();
    allowed = [currentId];
    document.body.dataset.network = currentId;
    return currentId;
  }

  /**
   * Switches activity (header switcher) and reloads so every page reloads its data. The page waits for the profile to be written
   * (a reload would cut the write short), but never more than SAVE_WAIT_MS: without a signal the choice is kept in the browser and written later.
   */
  function set(id) {
    if (!switchable || !allowed.includes(id) || id === currentId) return;
    const saving = remember(id);
    if (!saving) { api.reload(); return; }
    return saving.then(() => { api.reload(); });
  }

  /** Keeps a choice (browser, profile); null when there is no profile to write, else a promise that waits for it, SAVE_WAIT_MS at most */
  function remember(id) {
    const choice = newChoice(id);
    saveChoice(choice, userId, !!(userId && window.db));
    const saving = saveToProfile(userId, choice);
    return saving && Promise.race([saving, new Promise(resolve => setTimeout(() => resolve(false), SAVE_WAIT_MS))]);
  }

  /** Switches without reloading, for a page that goes elsewhere next (the scan of a QR code). Does nothing for who cannot switch. */
  function choose(id) {
    if (!switchable || !allowed.includes(id)) return Promise.resolve(false);
    return Promise.resolve(remember(id)).then(() => true);
  }

  /** May the person work in this activity? May they switch by hand? */
  const allows = id => allowed.includes(id);
  const canSwitch = () => switchable;

  const current = () => currentId;
  const config = () => APP_CONFIG.networks[currentId] || null;

  /** Does the current network have a feature (shelters, snowCondition, ...)? */
  function feature(name) {
    const c = config();
    return !!(c && c.features && c.features[name]);
  }

  /** The network of a record. */
  const of = doc => doc && doc.network;
  const matches = doc => of(doc) === currentId;
  const filter = docs => docs.filter(matches);

  /**
   * The latest season of an activity (default: the current one) that has started: its start, its
   * end (end of day) and whether it is running now. One rule for ski (1 Nov - 30 Apr) and bike
   * (1 May - 31 Oct): out of season it is the season that just ended (ski in July = last winter).
   * Pages that would otherwise read a whole collection (dashboard, history) only read from its
   * start; the statistics page navigates by season; the export proposes its start.
   */
  function seasonRange(networkId, at) {
    const season = (APP_CONFIG.networks[networkId || currentId] || APP_CONFIG.networks[APP_CONFIG.defaultNetworks[0]]).season;
    const now = at || api.now();
    let start = new Date(now.getFullYear(), season.from.month - 1, season.from.day);
    if (start > now) start = new Date(now.getFullYear() - 1, season.from.month - 1, season.from.day);
    const runsOverNewYear = mmdd(season.to.month, season.to.day) < mmdd(season.from.month, season.from.day);
    const end = new Date(start.getFullYear() + (runsOverNewYear ? 1 : 0), season.to.month - 1, season.to.day, 23, 59, 59, 999);
    return { start, end, active: now <= end };
  }

  function seasonStart(networkId) {
    return seasonRange(networkId).start;
  }

  /** "Saison en cours (depuis le 1 nov. 2025)" or, out of season, "Dernière saison (1 nov. 2025 – 30 avr. 2026)". */
  function seasonLabel(range) {
    const fmt = d => d.toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' });
    return range.active ? `Saison en cours (depuis le ${fmt(range.start)})` : `Dernière saison (${fmt(range.start)} – ${fmt(range.end)})`;
  }
  /** The Météo app's symbol for a date (default: today): the snowflake in the ski season, the sun in the bike season. */
  function seasonIcon(date) {
    return APP_CONFIG.networks[ofSeason(date)].weatherIcon || '🌦️';
  }

  /** A path from the site root ("assets/map/Ski-Touring_Map.png") as a URL valid from the current page. */
  function url(path) {
    return siteUrl(path); // config.js: independent of where the site is hosted
  }

  const api = {
    ids, ofSeason, setUser, usePublic, set, choose, allows, canSwitch,
    current, config, feature,
    of, matches, filter, url, seasonRange, seasonStart, seasonLabel, seasonIcon,
    // Replaceable in tests
    now: () => new Date(),
    reload: () => window.location.reload()
  };
  return api;
})();
window.Network = Network;
