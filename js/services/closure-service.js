/**
 * ClosureService - closes a whole activity TEMPORARILY (Ski alpin, Ski de randonnée, Vélo) and reopens it in one click.
 * ==================================================================================================================
 * The activities and the kinds of trail each one covers are APP_CONFIG.closureActivities:
 *   alpin  the downhill trails (pistes, sous-bois, parcs) and the lifts      rando  the uphill trails (montées)      bike  the bike trails
 *
 * Closing: every trail of the activity that is not already under a closure gets
 *   status 'closed' (what the PUBLIC sees: the public file reads this), openMode null, note = the reason typed (shown as the comment of the trail),
 *   underlying { status, openMode, note, closure }   the state it HAD, which it will get back (closure = the activity's id)
 * and a line of the status log (closure + closurePhase 'close') when the public state changes, i.e. for the trails that were open.
 * An uphill trail with a night status gets it closed too (statusNight, kept in underlying.statusNight, its own line with shift 'night').
 * The pedestrian status (statusFoot) is NOT part of a closure: hiking stays as it is.
 * While the closure lasts, Régis gère and Météo > Remontées work on `underlying` (StatusService does it, TrailService.crewView shows it): the crew can
 * still open or close a trail, a sector, the mountain - the public keeps seeing "closed" until the reopening.
 *
 * Reopening: every trail with underlying.closure == the activity gets its underlying state back (status, openMode, note) and the field goes. A line
 * of the log (closurePhase 'open') for the trails that become open for the public.
 *
 * The record of a closure: temporary_closures/{alpin|rando|bike} { network, activity, active, reason, count, byUid, byName, at,
 * endedAt, endedByUid, endedByName }. Its changes are what the e-mail notices tell (one line per closure / reopening, never one per trail).
 *
 * Needs the `db` and `firebase` objects of the page, StatusService, TrailService, APP_CONFIG.
 */
const ClosureService = (() => {
  const COLLECTION = 'temporary_closures';
  const CHUNK = 150;   // two writes per trail (the trail and its log line): at most 300 of the 500 of a batch
  const REASON_MAX = 200;
  const REOPEN_NOTE = 'Réouverture : retour à l’état d’avant';
  const CLOSE_NOTE = 'Fermeture temporaire';

  const all = () => APP_CONFIG.closureActivities || {};
  /** The activities of one network (the ones Régis gère shows cards for): [{ id, label, noun, network, kinds }] */
  function activitiesOf(network) {
    return Object.keys(all()).filter(id => all()[id].network === network).map(id => Object.assign({ id }, all()[id]));
  }
  /** The id of the activity a trail belongs to, or null */
  function activityOf(trail) {
    if (!trail) return null;
    const kind = TrailService.kindOf(trail);
    return Object.keys(all()).find(id => all()[id].network === trail.network && all()[id].kinds.includes(kind)) || null;
  }
  const under = t => StatusService.underOf(t);
  /** The trails (not hidden) the activity covers, whatever their state */
  const trailsOf = (id, trails) => (trails || []).filter(t => activityOf(t) === id && !TrailService.isArchived(t));
  /** The trails that are under THIS activity's closure now */
  const closedTrails = (id, trails) => (trails || []).filter(t => under(t) && under(t).closure === id);

  /** What a card shows: { id, label, noun, active, reason, byName, at, total (trails covered), under (trails under the closure), counts: what they get back } */
  function view(id, record, trails) {
    const act = all()[id];
    const mine = trailsOf(id, trails), held = closedTrails(id, trails);
    const counts = { open: 0, progressive: 0, closed: 0 };
    held.forEach(t => {
      const u = under(t);
      const open = TrailService.hasShift(t, 'day') ? u.status === 'open' : u.statusNight === 'open';   // a night-only trail is counted on its night status
      if (open) { counts.open++; if (u.openMode === 'progressive') counts.progressive++; } else counts.closed++;
    });
    const r = record || {};
    return { id, label: act.label, noun: act.noun, active: r.active === true, reason: r.reason || '', byName: r.byName || '', at: r.at || null, total: mine.length, under: held.length, counts };
  }

  const clean = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, REASON_MAX);

  function logLine(t, fields, ctx, fb, batchId) {
    return Object.assign({
      network: t.network || ctx.network || null, trailId: t.id, trailName: t.name || t.id, trailNumber: t.number === undefined ? null : t.number,
      kind: t.kind || null, sector: t.sector || null, sectorName: (ctx.sectorNames && ctx.sectorNames[t.sector]) || null,
      mode: 'mountain', scope: ctx.scope || null, app: 'regis', byUid: ctx.user.uid, byName: ctx.user.name || '',
      at: fb.firestore.FieldValue.serverTimestamp(), recommended: null, decision: null, inspectionId: null, batchId: batchId || null
    }, fields);
  }

  /**
   * Closes the activity temporarily. trails: the activity's trails as the page has them. ctx: { user: { uid, name }, network, sectorNames }.
   * Returns { closed: number of trails put under the closure, openToClosed: those the public saw open }.
   */
  async function close(db, fb, id, trails, reason, ctx) {
    const act = all()[id];
    if (!act) throw new Error('Activité inconnue.');
    const why = clean(reason);
    const todo = trailsOf(id, trails).filter(t => !under(t));
    if (!todo.length) return { closed: 0, openToClosed: 0 };   // everything is already under a closure: the record is left as it is
    const stamp = fb.firestore.FieldValue.serverTimestamp();
    const batchId = todo.length > 1 ? db.collection(StatusService.LOG).doc().id : null;
    const c = Object.assign({}, ctx, { network: act.network, scope: act.label });
    // the record first: if the rest is interrupted the card still says "closed" and one click reopens whatever was done
    await db.collection(COLLECTION).doc(id).set({ network: act.network, activity: id, active: true, reason: why, count: todo.length, byUid: ctx.user.uid, byName: ctx.user.name || '', at: stamp });
    let openToClosed = 0;
    for (let i = 0; i < todo.length; i += CHUNK) {
      const batch = db.batch();
      todo.slice(i, i + CHUNK).forEach(t => {
        const status = StatusService.statusOf(t), mode = StatusService.openModeOf(t), note = TrailService.noteOf(t);
        const night = TrailService.shiftStatus(t, 'night');   // null: no night status
        const patch = {
          status: 'closed', openMode: null, note: why || null, lastUpdated: stamp,
          underlying: { status, openMode: mode || null, note: note || null, closure: id }
        };
        if (night !== null) { patch.statusNight = 'closed'; patch.underlying.statusNight = night; }
        batch.update(db.collection('trails').doc(t.id), patch);
        if (status === 'open' && TrailService.hasShift(t, 'day')) {   // the public sees a change only for what was open
          openToClosed++;
          const fields = { action: 'status', from: 'open', to: 'closed', reason: why || CLOSE_NOTE, closure: id, closurePhase: 'close' };
          if (mode) fields.fromOpenMode = mode;
          batch.set(db.collection(StatusService.LOG).doc(), logLine(t, fields, c, fb, batchId));
        }
        if (night === 'open') {
          openToClosed++;
          batch.set(db.collection(StatusService.LOG).doc(), logLine(t, { action: 'status', from: 'open', to: 'closed', shift: 'night', reason: why || CLOSE_NOTE, closure: id, closurePhase: 'close' }, c, fb, batchId));
        }
      });
      await batch.commit();
    }
    return { closed: todo.length, openToClosed };
  }

  /**
   * Reopens the activity: every trail under its closure gets its underlying state back. The trails are read again from the database (the page's
   * list leaves out the hidden ones, which must come back too). Returns { restored, open, progressive, closed }.
   */
  async function reopen(db, fb, id, ctx) {
    const act = all()[id];
    if (!act) throw new Error('Activité inconnue.');
    const snap = await db.collection('trails').where('network', '==', act.network).get();
    const held = [];
    snap.forEach(doc => { const t = Object.assign({ id: doc.id }, doc.data()); if (under(t) && under(t).closure === id) held.push(t); });
    const stamp = fb.firestore.FieldValue.serverTimestamp();
    const batchId = held.length > 1 ? db.collection(StatusService.LOG).doc().id : null;
    const c = Object.assign({}, ctx, { network: act.network, scope: act.label });
    const result = { restored: held.length, open: 0, progressive: 0, closed: 0 };
    for (let i = 0; i < held.length; i += CHUNK) {
      const batch = db.batch();
      held.slice(i, i + CHUNK).forEach(t => {
        const u = under(t);
        const status = u.status === 'open' ? 'open' : 'closed';   // "unknown" comes back closed: the rules only know open and closed
        const mode = status === 'open' && (u.openMode === 'groomed' || u.openMode === 'progressive') ? u.openMode : null;
        const patch = {
          status, openMode: mode, note: u.note || null, lastUpdated: stamp,
          underlying: fb.firestore.FieldValue.delete()
        };
        const night = u.statusNight ? (u.statusNight === 'open' ? 'open' : 'closed') : null;
        if (night) patch.statusNight = night;
        batch.update(db.collection('trails').doc(t.id), patch);
        const day = TrailService.hasShift(t, 'day');
        if (status === 'open' && day) {
          const fields = { action: 'status', from: 'closed', to: 'open', reason: REOPEN_NOTE, closure: id, closurePhase: 'open' };
          if (mode) fields.openMode = mode;
          batch.set(db.collection(StatusService.LOG).doc(), logLine(t, fields, c, fb, batchId));
        }
        if (night === 'open') batch.set(db.collection(StatusService.LOG).doc(), logLine(t, { action: 'status', from: 'closed', to: 'open', shift: 'night', reason: REOPEN_NOTE, closure: id, closurePhase: 'open' }, c, fb, batchId));
        if (day ? status === 'open' : night === 'open') { result.open++; if (mode === 'progressive') result.progressive++; } else result.closed++;
      });
      await batch.commit();
    }
    // the record last: the card says "closed" until every trail is back
    await db.collection(COLLECTION).doc(id).set({ active: false, endedAt: stamp, endedByUid: ctx.user.uid, endedByName: ctx.user.name || '' }, { merge: true });
    return result;
  }

  return { COLLECTION, REASON_MAX, CLOSE_NOTE, REOPEN_NOTE, activitiesOf, activityOf, trailsOf, closedTrails, view, close, reopen };
})();
if (typeof window !== 'undefined') window.ClosureService = ClosureService;
