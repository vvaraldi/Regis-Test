/**
 * trail-service.js - What a trail is, and how it is labelled
 * ==========================================================
 * One place for the trail vocabulary the apps share: kind (uphill / downhill / bike),
 * difficulty (a scale per kind), status (open / closed), inspection condition, and
 * the text shown for a trail in lists and pickers. The values and labels themselves live
 * in APP_CONFIG (trailKinds, difficulties, difficultyScales, labels).
 *
 * A trail without a `kind` is read as 'bike' in the bike network, else 'uphill' (a safe default).
 *
 * Requires config.js (APP_CONFIG) and network.js (Network).
 */
const TrailService = (function () {
  'use strict';

  /** 'uphill' | 'downhill' | 'bike' */
  function kindOf(trail) {
    if (trail && APP_CONFIG.trailKinds[trail.kind]) return trail.kind;
    return trail && trail.network === 'bike' ? 'bike' : 'uphill';
  }

  function kindLabel(kind) {
    const k = APP_CONFIG.trailKinds[kind];
    return k ? k.label : String(kind || '');
  }

  /** The difficulty ids a kind of trail can have, easiest first. */
  function scaleOf(kind) {
    return (APP_CONFIG.difficultyScales[kind] || []).slice();
  }

  /** 'green' | 'blue' | 'black' | 'double-black', or null when not set or unknown. */
  function difficultyOf(trail) {
    const raw = trail && trail.difficulty;
    return APP_CONFIG.difficulties[raw] ? raw : null;
  }

  function difficultyLabel(id, withIcon) {
    const d = APP_CONFIG.difficulties[id];
    if (!d) return '';
    return withIcon ? `${d.icon} ${d.label}` : d.label;
  }

  // ---- UPHILL trails: up to three statuses (night, day, pedestrian), each ticked in Administration > Sentiers -----------------------------
  // trails/{id}.hasDay (absent = yes) -> `status`; hasNight -> `statusNight`; hasFoot -> `statusFoot`; inspect (absent = yes, day trails only).
  // The order of SHIFTS is the order of the columns of Régis gère: the night is LEFT of the day. Every other kind has the day status only.
  const SHIFTS = [
    { id: 'night', field: 'statusNight', label: 'Nuit', icon: '🌙' },
    { id: 'day', field: 'status', label: 'Jour', icon: '☀️' },
    { id: 'foot', field: 'statusFoot', label: 'Pédestre', icon: '🚶' }
  ];
  const shiftOf = id => SHIFTS.find(s => s.id === id) || SHIFTS[1];

  function hasShift(trail, id) {
    if (!trail) return false;
    if (kindOf(trail) !== 'uphill') return id === 'day';
    if (id === 'day') return trail.hasDay !== false;
    return (id === 'night' && trail.hasNight === true) || (id === 'foot' && trail.hasFoot === true);
  }

  /** 'open' | 'closed' | 'unknown', or null when the trail has no such status */
  function shiftStatus(trail, id) {
    if (!hasShift(trail, id)) return null;
    const v = trail[shiftOf(id).field];
    return v === 'open' || v === 'closed' ? v : 'unknown';
  }

  /** The shifts that at least one of these trails has, in column order */
  function shiftsOf(trails) {
    return SHIFTS.filter(s => (trails || []).some(t => hasShift(t, s.id)));
  }

  /** Can it be inspected? An uphill trail only when it has a day status and "À inspecter" is not unticked. Every other kind: yes. */
  function isInspectable(trail) {
    return kindOf(trail) !== 'uphill' || (trail.hasDay !== false && trail.inspect !== false);
  }

  // ---- the new uphill map (day | night), once a system admin switched to it: config/uphill_map { newMap: true } ----
  let newUphillMap = false;
  const useNewUphillMap = on => { newUphillMap = on === true; };
  const isNewUphillMap = () => newUphillMap;
  /** Reads the switch (signed-in pages; the public pages get it from the public file). Cannot be read = the old map. */
  async function loadUphillMap(db) {
    try {
      const snap = await db.collection('config').doc('uphill_map').get();
      useNewUphillMap(!!snap.exists && snap.data().newMap === true);
    } catch (e) {
      console.warn('The uphill map setting cannot be read: the old map is used.', e);
    }
    return newUphillMap;
  }

  /** Where an uphill trail (or a shelter) is on the status map in use: mapPos.day on the new map, else `coordinates`. null when not placed. */
  function coordinatesOf(item) {
    const pos = newUphillMap && kindOf(item) === 'uphill' ? item && item.mapPos && item.mapPos.day : item && item.coordinates;
    return pos && typeof pos.left === 'number' && typeof pos.top === 'number' ? pos : null;
  }

  /** The id of the activity's main status map (the one the shelters are on). */
  function mainMapId(networkId) {
    const id = networkId || Network.current();
    return newUphillMap && id === 'ski' ? 'ski-rando-jour' : (APP_CONFIG.networks[id] || {}).map;
  }

  /**
   * The markers of the new uphill map (both halves): for each trail one at mapPos.day with the day status and one at mapPos.night with
   * the night status. Each is a copy of the trail whose `coordinates` and `status` are the marker's, so the marker drawing is unchanged.
   */
  function dayNightMarkers(trails) {
    const out = [];
    (trails || []).forEach(t => {
      const pos = t.mapPos || {};
      if (hasShift(t, 'day') && pos.day) out.push(Object.assign({}, t, { coordinates: pos.day, shift: 'day' }));
      if (hasShift(t, 'night') && pos.night) out.push(Object.assign({}, t, { id: t.id + '~night', coordinates: pos.night, status: t.statusNight, openMode: null, shift: 'night' }));
    });
    return out;
  }

  /** Is this trail's kind inspected (and shown on the public status page) in the given activity? */
  function isInspected(trail, networkId) {
    const network = APP_CONFIG.networks[networkId || Network.current()];
    return !!network && network.inspectionKinds.includes(kindOf(trail));
  }

  /** Hidden trail: no longer part of the network, kept for the history. */
  function isArchived(trail) {
    return !!trail && trail.archived === true;
  }

  /**
   * A trail that is part of the network today and can be inspected: what the inspection apps
   * show. (Inspection history keeps archived trails: use isInspected. The public pages show
   * the uphill trails that are not inspected too: !isArchived && isInspected.)
   */
  function isActive(trail, networkId) {
    return !isArchived(trail) && isInspected(trail, networkId) && isInspectable(trail);
  }

  /** The id of the map (APP_CONFIG.maps) that a kind of trail, or a trail, is placed on. */
  function mapIdOf(kindOrTrail) {
    const kind = typeof kindOrTrail === 'string' ? kindOrTrail : kindOf(kindOrTrail);
    if (kind === 'uphill' && newUphillMap) return 'ski-rando-jour';
    return (APP_CONFIG.trailKinds[kind] || {}).map || null;
  }

  /**
   * The kinds of the current activity that share a map with `kind` - what one view of the header
   * Montée / Descente switch covers. Ski: uphill alone on the touring map; downhill AND lift on
   * the downhill map. Bike: just bike.
   */
  function kindsInView(kind, networkId) {
    const network = APP_CONFIG.networks[networkId || Network.current()];
    const map = mapIdOf(kind);
    return ((network && network.trailKinds) || []).filter(k => mapIdOf(k) === map);
  }

  /** The kinds of the view currently selected in the header switch (Kind.current()), or null when there is no switch. */
  function viewKinds() {
    const kind = typeof Kind !== 'undefined' ? Kind.current() : null;
    return kind ? kindsInView(kind) : null;
  }

  /**
   * The id of the map (APP_CONFIG.maps) that a kind of trail's GPS-derived photo pins are placed
   * on (inspection dashboard/history) - a kind can use a separate, GPS-calibrated map for this
   * from the one its status markers are placed on (trailKinds.<kind>.geoMap), falling back to
   * mapIdOf when it has none.
   */
  function geoMapIdOf(kindOrTrail) {
    const kind = typeof kindOrTrail === 'string' ? kindOrTrail : kindOf(kindOrTrail);
    const conf = APP_CONFIG.trailKinds[kind] || {};
    return conf.geoMap || conf.map || null;
  }

  /** The checklist of common issues (APP_CONFIG.trailKinds.<kind>.issues) for a kind of trail, or a trail. */
  function issuesOf(kindOrTrail) {
    const kind = typeof kindOrTrail === 'string' ? kindOrTrail : kindOf(kindOrTrail);
    return ((APP_CONFIG.trailKinds[kind] || {}).issues || []).slice();
  }

  /** 'open' | 'closed' | 'unknown' */
  function statusOf(trail) {
    return trail && (trail.status === 'open' || trail.status === 'closed') ? trail.status : 'unknown';
  }

  /** 'piste' | 'sousbois' | 'parc' for a downhill trail (Piste when not set), null for the other kinds */
  function trailTypeOf(trail) {
    if (!trail || kindOf(trail) !== 'downhill') return null;
    return APP_CONFIG.trailTypes[trail.trailType] ? trail.trailType : 'piste';
  }

  /** 'remontee' | 'tapis' for a lift (Remontée when not set), null for the other kinds */
  function liftTypeOf(trail) {
    if (!trail || kindOf(trail) !== 'lift') return null;
    return APP_CONFIG.liftTypes[trail.liftType] ? trail.liftType : 'remontee';
  }

  /** The words for the type of a downhill trail or a lift ('Sous-bois', 'Tapis magique'), '' for the other kinds */
  function typeLabel(trail) {
    const t = trailTypeOf(trail);
    if (t) return APP_CONFIG.trailTypes[t].label;
    const l = liftTypeOf(trail);
    return l ? APP_CONFIG.liftTypes[l].label : '';
  }

  /** The surface of a downhill trail in acres (0 when not set) */
  function surfaceOf(trail) {
    const n = trail ? Number(trail.surfaceAcres) : 0;
    return isFinite(n) && n > 0 ? n : 0;
  }

  /** True for a piste: the only trails that, once open, are damé, non damé or in ouverture progressive */
  function hasOpenModes(trail) {
    const type = trailTypeOf(trail);
    return !!type && !!APP_CONFIG.trailTypes[type].plainOpenLabel;
  }

  /** The sub-states (keys of APP_CONFIG.openModes) it can have once open: a piste all of them, a lift 'progressive' (config), else none */
  function modesOf(trail) {
    if (hasOpenModes(trail)) return Object.keys(APP_CONFIG.openModes);
    return trail ? (APP_CONFIG.trailKinds[kindOf(trail)].openModes || []) : [];
  }

  /** The sub-state of an open piste or lift ('groomed' | 'progressive'), else null (non damé, closed, sous-bois, parc, other kinds) */
  function openModeOf(trail) {
    if (!trail || trail.status !== 'open') return null;
    return modesOf(trail).includes(trail.openMode) ? trail.openMode : null;
  }

  /** The words of the status of a trail: "Ouvert damé", "Ouvert non damé", "Ouverture progressive" (pistes, lifts), "Ouvert", "Fermé", "Inconnu" */
  function statusWord(trail) {
    const mode = openModeOf(trail);
    if (mode) return APP_CONFIG.openModes[mode].label;
    if (statusOf(trail) === 'open' && hasOpenModes(trail)) return APP_CONFIG.trailTypes[trailTypeOf(trail)].plainOpenLabel;
    return statusText(statusOf(trail));
  }

  /**
   * The words of one side of a line of the status log: side = 'from' | 'to'. trail = the trail as it is today, when known:
   * the log does not keep its type. An ignored recommendation changes nothing and records no state: it stays "Ouvert".
   */
  function logWord(line, side, trail) {
    const status = line[side], mode = side === 'from' ? line.fromOpenMode : line.openMode;
    if (status === 'open' && APP_CONFIG.openModes[mode]) return APP_CONFIG.openModes[mode].label;
    if (line.action === 'ignore') return statusText(status);
    return statusWord({ status, kind: line.kind, trailType: trail && trail.trailType });
  }

  /**
   * The trail as the CREW sees it (Régis gère, Météo > Remontées). While its activity is closed temporarily, the trail document says closed (that
   * is what the public sees) and keeps the state it will get back in `underlying` { status, openMode, note, closure }. The crew works on that
   * state: this returns a copy whose status / openMode / note ARE the underlying ones (so every accessor above works on it unchanged), with
   * `overridden: true` and `publicStatus` (what the public sees). A trail that is not under a closure is returned as it is.
   */
  function crewView(trail) {
    const u = trail && trail.underlying;
    if (!u || typeof u !== 'object') return trail;
    return Object.assign({}, trail, { status: u.status, openMode: u.openMode || null, note: u.note || null, overridden: true, publicStatus: trail.status }, u.statusNight ? { statusNight: u.statusNight } : {});
  }

  /** The comment left with the last status change of a trail (free text), '' when none */
  function noteOf(trail) {
    return trail && typeof trail.note === 'string' ? trail.note.trim() : '';
  }

  function statusText(status, withIcon) {
    const s = APP_CONFIG.labels.trailStatus[status] || APP_CONFIG.labels.trailStatus.unknown;
    return withIcon ? `${s.icon} ${s.label}` : s.label;
  }

  function conditionText(condition, withIcon) {
    const c = APP_CONFIG.labels.condition[condition] || APP_CONFIG.labels.condition.unknown;
    return withIcon ? `${c.icon} ${c.label}` : c.label;
  }

  function conditionIcon(condition) {
    return (APP_CONFIG.labels.condition[condition] || APP_CONFIG.labels.condition.unknown).icon;
  }

  /** Marker label: the trail's number if it has one, else its id without the prefix (trail_3, bike_3 -> 3). */
  function markerLabel(trail) {
    return trail.number != null && trail.number !== '' ? String(trail.number) : String(trail.id || '').replace(/^[a-z]+_/, '');
  }

  /** "Le Campagnol (Bleue · 1.1 km)": the name, then what is known (both are optional). */
  function describe(trail) {
    const extra = [difficultyLabel(difficultyOf(trail)), trail.length != null && trail.length !== '' ? `${trail.length} km` : '']
      .filter(Boolean).join(' · ');
    return extra ? `${trail.name} (${extra})` : `${trail.name}`;
  }

  /** Sort by number (numeric, numbered trails first), then by name. */
  function compare(a, b) {
    const na = a.number != null && a.number !== '' ? String(a.number) : null;
    const nb = b.number != null && b.number !== '' ? String(b.number) : null;
    if (na !== null && nb !== null) {
      const byNumber = na.localeCompare(nb, 'fr', { numeric: true });
      if (byNumber) return byNumber;
    } else if (na !== null || nb !== null) {
      return na !== null ? -1 : 1;
    }
    return String(a.name || '').localeCompare(String(b.name || ''), 'fr');
  }

  /** The id for a new trail of a kind: trail_12, run_1, bike_3 (one more than the highest in use). */
  function nextId(kind, existingIds) {
    const prefix = (APP_CONFIG.trailKinds[kind] || {}).idPrefix || kind;
    const used = existingIds
      .filter(id => id.startsWith(prefix + '_'))
      .map(id => parseInt(id.slice(prefix.length + 1), 10))
      .filter(n => !isNaN(n));
    return `${prefix}_${Math.max(0, ...used) + 1}`;
  }

  return { SHIFTS, shiftOf, hasShift, shiftStatus, shiftsOf, isInspectable, useNewUphillMap, isNewUphillMap, loadUphillMap, coordinatesOf, mainMapId, dayNightMarkers, kindOf, kindLabel,scaleOf, difficultyOf, difficultyLabel, isInspected, isArchived, isActive, mapIdOf, kindsInView, viewKinds, geoMapIdOf, issuesOf, statusOf, trailTypeOf, liftTypeOf, typeLabel, surfaceOf, hasOpenModes, modesOf, openModeOf, statusWord, logWord, crewView, noteOf, statusText, conditionText, conditionIcon, markerLabel, describe, compare, nextId };
})();
window.TrailService = TrailService;
