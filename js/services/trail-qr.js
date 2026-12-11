/**
 * trail-qr.js - What a trail / shelter QR code leads to
 * =======================================================
 * The codes of the printed sheet (pages/qr-sheet.html) are addresses of the inspection reports:
 *   .../pages/inspection-trail-report.html?trail=ID     .../pages/inspection-shelter-report.html?shelter=ID
 * They are read by the phone's camera (the address opens) or by the scan tile of the portal (trail-qr-scanner.js, which takes only the ID from the
 * code and opens the report of THIS site). Both go through the same rules:
 *   - other view (Montée / Descente): switched to the view of the trail;
 *   - other activity: switched when TODAY is in that activity's season, otherwise refused (an administrator who is already on that activity
 *     keeps working there, whatever the season: nothing has to be switched);
 *   - refused too: an activity the person does not have, a hidden or unknown trail, something that is not inspected (a lift).
 *
 * Needs config.js, network.js, kind.js and trail-service.js.
 */
const TrailQr = (() => {
  'use strict';

  const COLLECTION = { trail: 'trails', shelter: 'shelters' };
  const GUARD_KEY = 'regis-qr-switch';   // the report page switches and reloads ONCE for a code: never a loop when the switch cannot be kept

  /** { type: 'trail' | 'shelter', id } for the address of a code of the sheet (any host: only the ID is used), otherwise null */
  function parse(text) {
    let url;
    try { url = new URL(String(text || '').trim()); } catch (e) { return null; }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const page = url.pathname.match(/\/pages\/inspection-(trail|shelter)-report\.html$/);
    if (!page) return null;
    const id = url.searchParams.get(page[1]);
    return id && id.length <= 200 && !id.includes('/') ? { type: page[1], id } : null;
  }

  /** The report of that trail or shelter, from the site root */
  const page = ref => `pages/inspection-${ref.type}-report.html?${ref.type}=${encodeURIComponent(ref.id)}`;

  const refused = message => ({ ok: false, message });

  /**
   * What to do for the record a code points at (null: not found), for the signed-in person:
   *   { ok: false, message }                                 refused
   *   { ok: true, target, network, kind }                    network / kind: what must be switched first (null: nothing)
   */
  function decide(ref, record) {
    const shelter = ref.type === 'shelter';
    if (!record) return Object.assign(refused(`Ce code ne correspond à aucun ${shelter ? 'abri' : 'sentier'} de Regis.`), { unknown: true });
    if (record.archived === true) return refused(shelter ? 'Cet abri n’est plus inspecté.' : 'Ce sentier n’est plus inspecté.');
    const target = record.network || APP_CONFIG.defaultNetworks[0];
    const config = APP_CONFIG.networks[target];
    if (!config) return refused('L’activité de ce code est inconnue.');
    if (!Network.allows(target)) return refused(`Vous n’avez pas accès à l’activité « ${config.name} ».`);
    const switchNetwork = target !== Network.current();
    const season = Network.ofSeason();
    if (switchNetwork && (target !== season || !Network.canSwitch())) {
      return refused(`Ce code est celui d’un ${shelter ? 'abri' : 'sentier'} de l’activité « ${config.name} », et ce n’est pas sa saison : nous sommes dans la saison « ${APP_CONFIG.networks[season].name} ».`);
    }
    const kinds = config.inspectionKinds || [];
    let kind;
    if (shelter) {
      if (!(config.features && config.features.shelters)) return refused(`Il n’y a pas d’abris pour l’activité « ${config.name} ».`);
      // shelters are shown on the views of the activity's main map only (ski: Montée)
      const onMainMap = k => TrailService.mapIdOf(k) === TrailService.mainMapId(target);
      kind = !switchNetwork && onMainMap(Kind.current()) ? Kind.current() : (kinds.find(onMainMap) || kinds[0]);
    } else {
      kind = TrailService.kindOf(record);
      if (!kinds.includes(kind) || !TrailService.isInspectable(record)) return refused('Ce code ne correspond pas à un sentier à inspecter.');
    }
    const switchKind = kinds.length > 1 && (switchNetwork || Kind.current() !== kind);
    return { ok: true, target, network: switchNetwork ? target : null, kind: switchKind ? kind : null };
  }

  /** Reads the record of a code (one read) and decides. `offline: true` when it could not be read. */
  async function resolve(db, ref) {
    let record;
    try {
      const snap = await db.collection(COLLECTION[ref.type]).doc(ref.id).get();
      record = snap.exists ? snap.data() : null;
    } catch (e) {
      console.warn('TrailQr: the code could not be checked.', e);
      return { ok: false, offline: true, message: 'Le code n’a pas pu être vérifié. Vérifiez la connexion, puis réessayez.' };
    }
    return decide(ref, record);
  }

  /** Saves the switches of a decision (the next page opens in that activity and view). */
  function apply(decision) {
    return Promise.all([
      decision.network ? Network.choose(decision.network) : null,
      decision.kind ? Kind.choose(decision.target, decision.kind) : null
    ]);
  }

  const guard = {
    get: () => { try { return sessionStorage.getItem(GUARD_KEY); } catch (e) { return null; } },
    set: v => { try { if (v) sessionStorage.setItem(GUARD_KEY, v); else sessionStorage.removeItem(GUARD_KEY); return true; } catch (e) { return false; } }
  };

  /** Replaces the form by the reason the code is refused */
  function showRefusal(form, type, message) {
    form.style.display = 'none';
    const notice = document.createElement('div');
    notice.className = 'section-card';
    notice.id = 'qr-refused';
    notice.setAttribute('role', 'alert');
    notice.style.cssText = 'padding: 2rem; text-align: center;';
    const text = document.createElement('p');
    text.style.cssText = 'font-size:1.1rem;margin-bottom:1rem;';
    text.textContent = message;
    const home = document.createElement('a');
    home.className = 'btn btn-primary';
    home.href = '../index.html';
    home.textContent = 'Retour au portail';
    const blank = document.createElement('a');
    blank.className = 'btn btn-secondary';
    blank.style.marginLeft = '0.5rem';
    blank.href = `inspection-${type}-report.html`;
    blank.textContent = 'Choisir à la main';
    notice.append(text, home, blank);
    form.after(notice);
  }

  /**
   * For the report pages, once the person is known: applies the rules to ?trail=ID / ?shelter=ID.
   * true: carry on with the page; false: the page is reloading in the right view, or shows why the code is refused.
   */
  async function openFromAddress(db, type, form) {
    const id = new URLSearchParams(window.location.search).get(type);
    if (!id) return true;
    const decision = await resolve(db, { type, id });
    if (decision.offline) return true;   // the page behaves as without this check
    if (decision.unknown) { if (typeof showToast === 'function') showToast(decision.message, 'warning'); return true; }   // nothing preselected: choose by hand
    if (!decision.ok) { showRefusal(form, type, decision.message); return false; }
    if (!decision.network && !decision.kind) { guard.set(null); return true; }
    if (guard.get() === type + ':' + id || !guard.set(type + ':' + id)) {
      guard.set(null);
      showRefusal(form, type, 'La vue de ce code n’a pas pu être choisie toute seule. Changez-la en haut de la page, puis scannez de nouveau.');
      return false;
    }
    await apply(decision);
    Network.reload();
    return false;
  }

  return { parse, page, decide, resolve, apply, openFromAddress };
})();
window.TrailQr = TrailQr;
