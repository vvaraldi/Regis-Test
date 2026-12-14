/**
 * ReportDelete - "Supprimer" for the inspections (trails and shelters) and the signalisations.
 * =================================================================================================
 * Nothing is erased: the report is only MARKED
 *   deleted: true, deletedAt, deletedBy, deletedByName
 * and every page leaves marked reports out (lists, maps, dashboards, statistics, medals, exports, printed sheets), for
 * everybody, the system admin included. Only an admin or a system admin deletes. Only the system admin sees the marked reports
 * again, to restore them or to erase them for good: Administration > Données, "Rapports supprimés" (js/admin/hidden-reports.js).
 * Until then, the purge of old records and the nightly backup still include them, and their photos stay in Storage.
 * The open / closed status of a trail never changes. Infractions are not concerned.
 */
const ReportDelete = (() => {
  const CONFIRM = 'Supprimer ce rapport ?\n\nIl disparaîtra pour tout le monde. Seul un administrateur système pourra le récupérer.';

  const isDeleted = data => !!data && data.deleted === true;
  /** The documents of a query (snapshot.docs) without the deleted reports. */
  const live = docs => docs.filter(doc => !isDeleted(doc.data()));
  const allowed = userData => !!userData && (userData.role === 'admin' || userData.role === 'system_admin');

  /** A recommendation left by a deleted trail inspection must not stay in Régis gère. The status is not touched. */
  async function dropRecommendation(db, trailId, inspectionId) {
    const ref = db.collection('trails').doc(trailId);
    const snap = await ref.get();
    const rec = snap.exists ? snap.data().recommendation : null;
    if (rec && rec.inspectionId === inspectionId) await ref.update({ recommendation: null });
  }

  /**
   * The medal of the inspector for that season is a stored count: it is dropped, and counted again (without this report)
   * the next time the person's medal is shown.
   */
  async function resetMedal(db, fb, data) {
    if (!data.inspector_id || typeof Network === 'undefined') return;
    const date = data.date && data.date.toDate ? data.date.toDate() : new Date(data.date);
    if (isNaN(date)) return;
    const networkId = data.network || 'ski';
    const key = `${networkId}_${Network.seasonRange(networkId, date).start.getFullYear()}`;
    try { Object.keys(sessionStorage).filter(k => k.startsWith('regis-badge:' + data.inspector_id)).forEach(k => sessionStorage.removeItem(k)); } catch (e) {}
    await db.collection('inspectors').doc(data.inspector_id).update({ ['medals.' + key]: fb.firestore.FieldValue.delete() });
  }

  /**
   * Asks, then marks one report. report: { collection: 'trail_inspections' | 'shelter_inspections' | 'signalisations', id, data }.
   * Resolves to false when the person cancels (or may not delete), true once the report is marked; rejects when the mark is refused.
   */
  async function remove(db, fb, report, userData) {
    if (!allowed(userData) || !window.confirm(CONFIRM)) return false;
    await db.collection(report.collection).doc(report.id).update({
      deleted: true,
      deletedAt: fb.firestore.FieldValue.serverTimestamp(),
      deletedBy: fb.auth().currentUser.uid,
      deletedByName: userData.name || ''
    });
    // What the report had left elsewhere: best effort, the report is already deleted
    const data = report.data || {};
    const follow = [];
    if (report.collection === 'trail_inspections' && data.trail_id) follow.push(dropRecommendation(db, data.trail_id, report.id));
    if (report.collection !== 'signalisations') follow.push(resetMedal(db, fb, data));
    (await Promise.allSettled(follow)).forEach(r => { if (r.status === 'rejected') console.warn('ReportDelete:', r.reason); });
    return true;
  }

  return { CONFIRM, isDeleted, live, allowed, remove, resetMedal };
})();
if (typeof window !== 'undefined') window.ReportDelete = ReportDelete;
