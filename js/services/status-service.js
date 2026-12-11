/**
 * StatusService - the open / closed status of the trails and lifts, and the recommendations that inspections leave.
 * =================================================================================================================
 * The status is changed by a person who decides, never by an inspection:
 *   - the mountain manager in "Régis gère" (one trail, a whole sector, the whole mountain),
 *   - the Météo person, lifts only (Météo > Remontées).
 * An inspection only leaves a RECOMMENDATION on the trail (trails/{id}.recommendation); the manager accepts it (by
 * switching the status) or ignores it (the arrow). Every change goes through change() / ignore() below, which write the
 * trail AND a line of the status log (collection `status_log`, never edited, never deleted) in the same batch.
 *
 * trails/{id}.recommendation  null, or { status: 'open'|'closed', inspectionId, at, condition, issueCount }
 *                             - always the OPPOSITE of the trail's status (an inspection that agrees with the status
 *                             clears it); a newer inspection replaces an older recommendation.
 *
 * UPHILL trails also have a night and a pedestrian status (trails/{id}.statusNight, statusFoot; TrailService.SHIFTS). change() takes
 * ctx.shift = 'night' | 'foot' for them: no recommendation, sub-state or comment there, and the log line carries `shift`. A line
 * without `shift` is about the day status (`status`), as always.
 *
 * trails/{id}.openMode, note   descents and lifts: the sub-state of an open piste or lift ('groomed' = Ouvert damé, 'progressive' = Ouverture
 *                             progressive, the only one of a lift; none = Ouvert (non damé); sous-bois and parc à neige have none) and a free comment
 *                             (<= 200 characters), both kept until the next change of status or of the window (a new status clears them).
 *
 * trail_inspections/{id}.recommendationOutcome  written when the manager decides what to do with that inspection's recommendation:
 *                             { decision: 'accepted'|'ignored', status, byUid, byName, at } - so whoever opens the inspection in
 *                             Inspections sees what became of it (see outcomeText).
 *
 * status_log/{id}
 *   network, trailId, trailName, trailNumber, kind, sector, sectorName   what was changed
 *   action       'status' (the status was switched) | 'detail' (same status, the sub-state or the comment changed)
 *                | 'ignore' (a recommendation was dismissed, the status stays)
 *   from, to     the status before and after ('open' | 'closed' | 'unknown')
 *   openMode, fromOpenMode   the sub-state after / before ('groomed' | 'progressive'): only present when there is one
 *   mode         how: 'individual' | 'sector' | 'mountain'      scope: the sector's name for 'sector', else null
 *   app          which app: 'regis' (Régis gère) | 'meteo' (Météo)
 *   byUid, byName, at                                           who and when (server time)
 *   reason       free text: the comment typed in the window of Régis gère, or "Secteur ouvert en batch" and the like for a sector / mountain action
 *                (empty for the one-click switches)
 *   recommended  the status an inspection had recommended at that time, or null
 *   decision     'accepted' | 'ignored' | null                  what was done with that recommendation
 *   inspectionId the inspection that made it, or null
 *   batchId      shared by all lines of one sector / mountain action
 *
 * Needs the `db` and `firebase` objects of the page (same style as WeatherService).
 */
const StatusService = (() => {
  const LOG = 'status_log';
  const CHUNK = 150;   // two writes per trail (the trail and its log line): at most 300 of the 500 of a batch

  const statusOf = trail => (trail && (trail.status === 'open' || trail.status === 'closed')) ? trail.status : 'unknown';

  /** The pending recommendation of a trail, or null */
  function recommendationOf(trail) {
    const r = trail && trail.recommendation;
    return r && (r.status === 'open' || r.status === 'closed') && r.status !== statusOf(trail) ? r : null;
  }

  /**
   * What an inspection leaves on the trail: null when it agrees with the current status (that also clears an older
   * recommendation), otherwise the recommendation. info: { inspectionId, condition, issueCount }.
   */
  function recommendationFrom(currentStatus, chosen, info, fb) {
    if (chosen !== 'open' && chosen !== 'closed') return null;
    if (chosen === currentStatus) return null;
    const i = info || {};
    return {
      status: chosen,
      inspectionId: i.inspectionId || null,
      at: fb.firestore.FieldValue.serverTimestamp(),
      condition: i.condition || null,
      issueCount: Number.isFinite(i.issueCount) ? i.issueCount : 0
    };
  }

  /**
   * The state a trail will get back when its activity is reopened (trails/{id}.underlying { status, openMode, note, closure }), or null. While the
   * activity is closed temporarily the trail document says "closed" for the public and a change made by the crew goes HERE instead
   * (see TrailService.crewView, js/services/closure-service.js). Its log lines carry closure + closurePhase 'under': they are not public.
   */
  const underOf = trail => (trail && trail.underlying && typeof trail.underlying === 'object') ? trail.underlying : null;

  function logLine(trail, fields, ctx, fb, batchId) {
    const rec = recommendationOf(trail);
    const under = underOf(trail);
    return Object.assign(under ? { closure: under.closure || null, closurePhase: 'under' } : {}, {
      network: trail.network || ctx.network || null,
      trailId: trail.id,
      trailName: trail.name || trail.id,
      trailNumber: trail.number === undefined ? null : trail.number,
      kind: trail.kind || null,
      sector: trail.sector || null,
      sectorName: (ctx.sectorNames && ctx.sectorNames[trail.sector]) || null,
      mode: ctx.mode || 'individual',
      scope: ctx.scope || null,
      app: ctx.app,
      byUid: ctx.user.uid,
      byName: ctx.user.name || '',
      at: fb.firestore.FieldValue.serverTimestamp(),
      reason: String(ctx.reason || '').trim().slice(0, 500),
      recommended: rec ? rec.status : null,
      inspectionId: rec ? (rec.inspectionId || null) : null,
      batchId: batchId || null
    }, fields);
  }

  /**
   * Tells the inspection behind a recommendation what the manager decided. Best effort, AFTER the status change is saved: a missing
   * inspection (deleted) or a refused write must never undo or block the status change itself.
   */
  async function markOutcome(db, fb, rec, decision, ctx) {
    if (!rec || !rec.inspectionId) return false;
    try {
      await db.collection('trail_inspections').doc(rec.inspectionId).update({
        recommendationOutcome: { decision, status: rec.status, byUid: ctx.user.uid, byName: ctx.user.name || '', at: fb.firestore.FieldValue.serverTimestamp() }
      });
      return true;
    } catch (e) {
      console.warn('StatusService: the inspection could not be told the decision.', e);
      return false;
    }
  }

  /**
   * The words for an inspection that has an outcome, e.g. "Recommandation de fermer : ignorée par Marie, le 14 oct. 2026 à 21 h 40";
   * null when the manager has not decided (or the inspection had no recommendation).
   */
  function outcomeText(inspection) {
    const o = inspection && inspection.recommendationOutcome;
    if (!o || (o.decision !== 'accepted' && o.decision !== 'ignored')) return null;
    const d = o.at && typeof o.at.toDate === 'function' ? o.at.toDate() : (o.at ? new Date(o.at) : null);
    const when = d && !isNaN(d) ? `, le ${d.toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' })} à ${d.toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' })}` : '';
    return `Recommandation ${o.status === 'open' ? "d'ouvrir" : 'de fermer'} : ${o.decision === 'ignored' ? 'ignorée' : 'acceptée'} par ${o.byName || 'le gestionnaire'}${when}`;
  }

  /**
   * Switches trails to `status` ('open' | 'closed'). Only the trails whose status is different are written.
   * ctx: { user: {uid, name}, app: 'regis'|'meteo', mode, scope, reason, sectorNames: {sectorId: name}, openModeFor }.
   * openModeFor(trail), optional: the sub-state a trail gets when it is opened (Régis gère opens a piste as 'groomed').
   * A recommendation that says the new status is accepted (and removed from the trail). Returns { changed, skipped }.
   */
  async function change(db, fb, trails, status, ctx) {
    if (status !== 'open' && status !== 'closed') throw new Error('Statut invalide.');
    if (ctx.shift === 'night' || ctx.shift === 'foot') return changeShift(db, fb, trails, status, ctx);
    const todo = trails.filter(t => statusOf(t) !== status);
    const batchId = todo.length > 1 ? db.collection(LOG).doc().id : null;
    const accepted = [];   // the recommendations this change accepts: their inspections are told afterwards
    for (let i = 0; i < todo.length; i += CHUNK) {
      const batch = db.batch();
      todo.slice(i, i + CHUNK).forEach(t => {
        const rec = recommendationOf(t);
        const under = underOf(t);
        const mode = openedMode(t, status, ctx);
        // under a temporary closure the public still sees "closed": the change is made to the state underneath (no `lastUpdated`: nothing public changed)
        const patch = under ? { underlying: Object.assign({}, under, { status, openMode: mode, note: null, closure: under.closure || null }) } : { status, lastUpdated: fb.firestore.FieldValue.serverTimestamp() };
        if (rec && rec.status === status) accepted.push(rec);
        if (t.recommendation && (!rec || rec.status === status)) patch.recommendation = null;   // accepted (or stale)
        // a new status ends what described the old one: the sub-state ("Ouvert damé") and the comment
        if (!under) {
          if (mode || t.openMode) patch.openMode = mode;
          if (t.note) patch.note = null;
        }
        batch.update(db.collection('trails').doc(t.id), patch);
        batch.set(db.collection(LOG).doc(), logLine(t, Object.assign({ action: 'status', from: statusOf(t), to: status, decision: rec && rec.status === status ? 'accepted' : null }, modeFields(t, mode)), ctx, fb, batchId));
      });
      await batch.commit();
    }
    for (const rec of accepted) await markOutcome(db, fb, rec, 'accepted', ctx);
    return { changed: todo.length, skipped: trails.length - todo.length };
  }

  const SHIFT_FIELD = { night: 'statusNight', foot: 'statusFoot' };
  const shiftStatusOf = (trail, shift) => { const v = trail && trail[SHIFT_FIELD[shift]]; return v === 'open' || v === 'closed' ? v : 'unknown'; };

  /**
   * The night or pedestrian status of uphill trails (those that have it). Under a temporary closure the night status is closed for the
   * public, so a change goes to the state underneath; the pedestrian status is never part of a closure.
   */
  async function changeShift(db, fb, trails, status, ctx) {
    const shift = ctx.shift, field = SHIFT_FIELD[shift], has = shift === 'night' ? 'hasNight' : 'hasFoot';
    const todo = trails.filter(t => t[has] === true && shiftStatusOf(t, shift) !== status);
    const batchId = todo.length > 1 ? db.collection(LOG).doc().id : null;
    for (let i = 0; i < todo.length; i += CHUNK) {
      const batch = db.batch();
      todo.slice(i, i + CHUNK).forEach(t => {
        const under = shift === 'night' ? underOf(t) : null;
        batch.update(db.collection('trails').doc(t.id), under ? { underlying: Object.assign({}, under, { statusNight: status }) }
          : { [field]: status, lastUpdated: fb.firestore.FieldValue.serverTimestamp() });
        const line = logLine(t, { action: 'status', from: shiftStatusOf(t, shift), to: status, shift, recommended: null, inspectionId: null, decision: null }, ctx, fb, batchId);
        if (!under) { delete line.closure; delete line.closurePhase; }   // a pedestrian change is public even while the activity is closed
        batch.set(db.collection(LOG).doc(), line);
      });
      await batch.commit();
    }
    return { changed: todo.length, skipped: trails.length - todo.length };
  }

  /** The sub-state of a downhill trail ('groomed' | 'progressive') or null; only an open trail has one */
  const openModeOf = t => (t && t.status === 'open' && (t.openMode === 'groomed' || t.openMode === 'progressive')) ? t.openMode : null;
  /** The sub-state a trail gets as it is opened by change() (ctx.openModeFor), or null */
  function openedMode(trail, status, ctx) {
    const mode = status === 'open' && ctx.openModeFor ? ctx.openModeFor(trail) : null;
    return mode === 'groomed' || mode === 'progressive' ? mode : null;
  }
  const NOTE_MAX = 200;
  const noteText = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX);

  /** The sub-state fields of a log line: only written when a sub-state is involved (before or after) */
  function modeFields(trail, toMode) {
    const from = openModeOf(trail);
    const out = {};
    if (from) out.fromOpenMode = from;
    if (toMode) out.openMode = toMode;
    return out;
  }

  /**
   * One descent or lift, in the state window (status-window.js): the new status, the sub-state when it is open ('groomed' | 'progressive' | null =
   * plain "Ouvert") and a free comment (kept until the next change). Written even when the status stays the same (Ouvert -> Ouvert damé,
   * or only the comment changed); nothing is written when nothing differs. Recommendation: accepted when it says the new status, like change().
   * The log line says what the person typed (reason); its action is 'status' when the status switched, else 'detail'.
   * ctx: as for change(). Returns { changed: 0|1 }.
   */
  async function update(db, fb, trail, detail, ctx) {
    const status = detail && detail.status;
    if (status !== 'open' && status !== 'closed') throw new Error('Statut invalide.');
    const mode = status === 'open' && (detail.openMode === 'groomed' || detail.openMode === 'progressive') ? detail.openMode : null;
    const note = noteText(detail.note);
    const sameStatus = statusOf(trail) === status;
    if (sameStatus && (openModeOf(trail) || null) === mode && noteText(trail.note) === note) return { changed: 0 };
    const rec = recommendationOf(trail);
    const accepts = !!rec && rec.status === status;
    const under = underOf(trail);
    const patch = under ? { underlying: Object.assign({}, under, { status, openMode: mode, note: note || null, closure: under.closure || null }) }
      :{ status, openMode: mode, note: note || null, lastUpdated: fb.firestore.FieldValue.serverTimestamp() };
    if (trail.recommendation && (!rec || accepts)) patch.recommendation = null;
    const batch = db.batch();
    batch.update(db.collection('trails').doc(trail.id), patch);
    batch.set(db.collection(LOG).doc(), logLine(trail, Object.assign({ action: sameStatus ? 'detail' : 'status', from: statusOf(trail), to: status, decision: accepts ? 'accepted' : null }, modeFields(trail, mode)),
      Object.assign({}, ctx, { mode: 'individual', scope: null, reason: note }), fb, null));
    await batch.commit();
    if (accepts) await markOutcome(db, fb, rec, 'accepted', ctx);
    return { changed: 1 };
  }

  /** Dismisses the recommendation of a trail (the status stays); the line of the log says it was ignored. */
  async function ignore(db, fb, trail, ctx) {
    const rec = recommendationOf(trail);
    if (!rec) return { changed: 0 };
    const batch = db.batch();
    batch.update(db.collection('trails').doc(trail.id), { recommendation: null });
    batch.set(db.collection(LOG).doc(), logLine(trail, { action: 'ignore', from: statusOf(trail), to: statusOf(trail), decision: 'ignored' }, Object.assign({}, ctx, { mode: 'individual', scope: null }), fb, null));
    await batch.commit();
    await markOutcome(db, fb, rec, 'ignored', ctx);
    return { changed: 1 };
  }

  return { LOG, NOTE_MAX, underOf, statusOf, openModeOf, recommendationOf, recommendationFrom, outcomeText, change, update, ignore };
})();
if (typeof window !== 'undefined') window.StatusService = StatusService;
