/**
 * LiftService - the INTERNAL technical state of the lifts: the colour codes of a stop, the mechanics on it, the private notes.
 * ================================================================================================================
 * Nothing here is ever public: it lives in its own collections, which the public status file never reads. The public state of a lift
 * (Fermé / Ouvert / Ouverture progressive) is a separate thing, changed through StatusService.
 *
 * The codes are APP_CONFIG.liftCodes (a new colour or option is one line there; the database rules accept any code).
 *
 * lift_state/{liftId}   what is true NOW: network, code, motor, bypass, mechanics (names), note, incidentId (null: no incident open),
 *                       since (when the incident, or the Rouge, began), timerFrom (Jaune only), at, byUid, byName
 * lift_log/{id}         one line per save, never edited, never deleted (a mistake is fixed by a new line):
 *                       network, liftId, liftName, liftNumber, sector, sectorName, code, fromCode, motor, bypass, extended,
 *                       mechanics, note, incidentId, changed [code, detail, extended, mechanics, note], publicStatus, publicOpenMode,
 *                       happenedAt (the hour typed), at (server: when it was typed), byUid, byName
 * mechanics/{id}        the list of names: name, active (false: removed from the list, the history keeps the name), at, byUid
 *
 * An INCIDENT starts with the first code other than Vert and ends at Vert or Rouge: its lines share incidentId.
 *
 * plan() is pure (tests/specs/lift-service.html); save() writes with the page's `db` and `firebase`.
 */
const LiftService = (() => {
  'use strict';
  const STATE = 'lift_state', LOG = 'lift_log', MECHANICS = 'mechanics';
  const NOTE_MAX = 500, NAME_MAX = 60;

  const codeOf = id => APP_CONFIG.liftCodes.find(c => c.id === id) || APP_CONFIG.liftCodes[0];
  /** A lift that gets technical codes: every lift except a tapis magique */
  const hasCodes = lift => !!lift && lift.kind === 'lift' && lift.liftType !== 'tapis';
  const clean = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
  const ms = t => t && typeof t.toMillis === 'function' ? t.toMillis() : t && typeof t.toDate === 'function' ? t.toDate().getTime() : t instanceof Date ? t.getTime() : (typeof t === 'number' ? t : null);

  /** "Bleu · Moteur électrique, avec dérivation", "Jaune · Maintenu 15 min", "Vert" */
  function describe(entry) {
    const code = codeOf(entry && entry.code);
    const more = [];
    if (code.motor && entry.motor) more.push(APP_CONFIG.liftMotors[entry.motor] || entry.motor);
    if (code.bypass === 'optional') more.push(entry.bypass ? 'avec dérivation' : 'sans dérivation');
    if (code.bypass === 'always') more.push('dérivation');
    if (code.again && entry.extended) more.push(code.again);
    return more.length ? `${code.label} · ${more.join(', ')}` : code.label;
  }

  /** Milliseconds left on the timer of a code that has one (negative: expired), else null */
  function timeLeft(state, now) {
    const code = state && codeOf(state.code), from = state && ms(state.timerFrom);
    return code && code.timerMinutes && from !== null ? from + code.timerMinutes * 60000 - now : null;
  }

  /**
   * What a save writes. prev: the lift's state document or null (= Vert, nothing going on).
   * input: { code, motor, bypass, extend, mechanics [names], note, happenedAt (Date), newIncidentId }
   * Returns { error }, or null when nothing differs, or { line, state } (without the lift's and the person's fields).
   */
  function plan(prev, input) {
    const code = codeOf(input.code), fromCode = codeOf(prev && prev.code).id;
    const motor = code.motor && APP_CONFIG.liftMotors[input.motor] ? input.motor : null;
    const bypass = code.bypass === 'always' || (code.bypass === 'optional' && !!input.bypass);
    const mechanics = [...new Set((input.mechanics || []).map(n => clean(n, NAME_MAX)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
    const note = clean(input.note, NOTE_MAX);
    const colour = code.id !== fromCode;
    const detail = !colour && !!prev && ((prev.motor || null) !== motor || !!prev.bypass !== bypass);
    const extended = !colour && !!code.again && !!input.extend;
    const before = ((prev && prev.mechanics) || []).slice().sort((a, b) => a.localeCompare(b, 'fr'));
    const changed = [colour && 'code', detail && 'detail', extended && 'extended', before.join('|') !== mechanics.join('|') && 'mechanics', !!note && 'note'].filter(Boolean);
    if (!changed.length) return null;
    if (code.motor && !motor) return { error: 'Choisir le moteur : électrique ou de secours.' };

    const open = (prev && prev.incidentId) || null;
    let lineIncident, nextIncident;
    if (code.ends) {   // Vert and Rouge close the incident; a Rouge straight from nowhere is an incident of its own
      lineIncident = open || (colour && code.id !== 'vert' ? input.newIncidentId : null);
      nextIncident = null;
    } else {
      lineIncident = nextIncident = open || input.newIncidentId;
    }
    const at = input.happenedAt;
    const backToGreen = colour && code.id === 'vert';
    let since = null;
    if (nextIncident) since = open ? prev.since : at;
    else if (code.id !== 'vert') since = colour ? at : (prev && prev.since) || null;
    return {
      line: { code: code.id, fromCode, motor, bypass, extended, mechanics, note, incidentId: lineIncident || null, changed, happenedAt: at },
      state: {
        code: code.id, motor, bypass,
        mechanics: backToGreen ? [] : mechanics,
        note: backToGreen ? '' : (note || (!colour || open ? (prev && prev.note) || '' : '')),
        incidentId: nextIncident || null, since,
        timerFrom: !code.timerMinutes ? null : (colour || extended ? at : (prev && prev.timerFrom) || at)
      }
    };
  }

  /**
   * Writes the state of a lift and one line of its log, in one batch.
   * ctx: { user: {uid, name}, network, sectorName, publicDetail: { status, openMode } | null (what the public now sees, when it changed) }
   * Returns { changed: 0|1, state } or { error }.
   */
  async function save(db, fb, lift, prev, input, ctx) {
    const logRef = db.collection(LOG).doc();
    const result = plan(prev, Object.assign({}, input, { newIncidentId: db.collection(LOG).doc().id }));
    if (!result) return { changed: 0 };
    if (result.error) return { error: result.error };
    const stamp = d => d instanceof Date ? fb.firestore.Timestamp.fromDate(d) : (d || null);
    const who = { byUid: ctx.user.uid, byName: ctx.user.name || '', at: fb.firestore.FieldValue.serverTimestamp() };
    const network = lift.network || ctx.network;
    const line = Object.assign({
      network, liftId: lift.id, liftName: lift.name || lift.id, liftNumber: lift.number === undefined ? null : lift.number,
      sector: lift.sector || null, sectorName: ctx.sectorName || null,
      publicStatus: ctx.publicDetail ? ctx.publicDetail.status : null, publicOpenMode: ctx.publicDetail ? ctx.publicDetail.openMode || null : null
    }, result.line, { happenedAt: stamp(result.line.happenedAt) }, who);
    const state = Object.assign({ network }, result.state, { since: stamp(result.state.since), timerFrom: stamp(result.state.timerFrom) }, who);
    const batch = db.batch();
    batch.set(logRef, line);
    batch.set(db.collection(STATE).doc(lift.id), state);
    await batch.commit();
    return { changed: 1, state: Object.assign({ id: lift.id }, state, result.state) };
  }

  /** Adds a name to the list of mechanics; a name removed earlier comes back. list: the mechanics documents. */
  async function addMechanic(db, fb, list, name, user) {
    const wanted = clean(name, NAME_MAX);
    if (!wanted) return { error: 'Écrire un nom.' };
    const same = list.find(m => String(m.name).toLocaleLowerCase('fr') === wanted.toLocaleLowerCase('fr'));
    if (same && same.active !== false) return { error: `${same.name} est déjà dans la liste.` };
    const ref = same ? db.collection(MECHANICS).doc(same.id) : db.collection(MECHANICS).doc();
    await ref.set({ name: wanted, active: true, byUid: user.uid, at: fb.firestore.FieldValue.serverTimestamp() });
    return { changed: 1 };
  }

  async function removeMechanic(db, fb, mechanic, user) {
    await db.collection(MECHANICS).doc(mechanic.id).set({ name: mechanic.name, active: false, byUid: user.uid, at: fb.firestore.FieldValue.serverTimestamp() });
  }

  const when = l => ms(l.happenedAt) || ms(l.at) || 0;

  /**
   * The incidents in a set of log lines, the most recent first: { id, liftId, liftName, liftNumber, sectorName, lines (oldest first),
   * codes (in order, without repeats), mechanics, start, end (null: still going), minutes (null while going), partial (its first line is
   * not among the lines given) }
   */
  function incidents(lines) {
    const groups = new Map();
    (lines || []).forEach(l => { if (!l.incidentId) return; if (!groups.has(l.incidentId)) groups.set(l.incidentId, []); groups.get(l.incidentId).push(l); });
    return [...groups].map(([id, list]) => {
      list.sort((a, b) => when(a) - when(b) || (ms(a.at) || 0) - (ms(b.at) || 0));
      const first = list[0], last = list.slice().reverse().find(l => codeOf(l.code).ends) || null;
      const start = new Date(when(first)), end = last ? new Date(when(last)) : null;
      return {
        id, liftId: first.liftId, liftName: first.liftName, liftNumber: first.liftNumber, sectorName: first.sectorName, lines: list,
        codes: list.map(l => l.code).filter((c, i, all) => c !== all[i - 1]),
        mechanics: [...new Set(list.flatMap(l => l.mechanics || []))].sort((a, b) => a.localeCompare(b, 'fr')),
        start, end, minutes: end ? Math.max(0, Math.round((end - start) / 60000)) : null,
        partial: !((first.changed || []).includes('code') && codeOf(first.fromCode).ends)
      };
    }).sort((a, b) => b.start - a.start);
  }

  /**
   * One list of what happened, the most recent first: [{ kind: 'tech' | 'public', when (Date), line }]. tech: lines of lift_log; pub: lines of
   * status_log about lifts. A public change made with a code is already on the code's line (publicStatus): it is not listed twice.
   */
  function journal(tech, pub) {
    const left = (pub || []).slice();
    (tech || []).forEach(t => {
      if (!t.publicStatus) return;
      const i = left.findIndex(p => p.trailId === t.liftId && p.byUid === t.byUid && p.app === 'meteo' && p.to === t.publicStatus && Math.abs((ms(p.at) || 0) - (ms(t.at) || 0)) <= 60000);
      if (i >= 0) left.splice(i, 1);
    });
    return (tech || []).map(l => ({ kind: 'tech', when: new Date(when(l)), line: l }))
      .concat(left.map(l => ({ kind: 'public', when: new Date(ms(l.at) || 0), line: l })))
      .sort((a, b) => b.when - a.when);
  }

  return { STATE, LOG, MECHANICS, NOTE_MAX, NAME_MAX, codeOf, hasCodes, describe, timeLeft, plan, save, addMechanic, removeMechanic, incidents, journal };
})();
if (typeof window !== 'undefined') window.LiftService = LiftService;
