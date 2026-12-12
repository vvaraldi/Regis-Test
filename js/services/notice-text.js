'use strict';
/**
 * notice-text.js - the TEXT of the e-mail that tells the list about the changes of state (openings, closings) and the new weather reading.
 *
 * ONE source, two places: functions/notice-text.js (the Cloud Function writes the real e-mail) and js/services/notice-text.js (the page
 * "Avis par courriel" shows a preview). The two files must stay identical: tests/specs/notice-text.html compares them. Edit the one in
 * functions/, then copy it over the other (Copy-Item functions\notice-text.js js\services\notice-text.js).
 *
 * No Firebase here, no library: plain data in, text out.
 *
 * A change of state is described by an "entry" (what the function keeps in the queue):
 *   { trailId, name, number, sector, sectorName, trailKind ('downhill'|'uphill'|'lift'|'bike'), trailType ('piste'|'sousbois'|'parc'|null),
 *     from, to ('closed' | 'open' | 'open:groomed' | 'open:progressive'), note, shift ('day' | 'night' | 'foot', uphill trails only) }
 * "open" alone is "Ouvert non damé" for a piste of a downhill sector, simply "Ouvert" for the others.
 */
(function (root, factory) {
  if (typeof module === 'object' && module && module.exports) module.exports = factory();
  else root.NoticeText = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const TIME_ZONE = 'America/Toronto';
  const MAX_LINES = 20;
  const FILE_LABEL = 'Mont Orford';

  const isOpen = state => typeof state === 'string' && state.indexOf('open') === 0;

  /** The words for a state, as Régis gère and the public pages say them */
  function stateLabel(state, entry) {
    if (!isOpen(state)) return 'Fermé';
    if (state === 'open:groomed') return 'Ouvert damé';
    if (state === 'open:progressive') return 'Ouverture progressive';
    const e = entry || {};
    return e.trailKind === 'downhill' && (!e.trailType || e.trailType === 'piste') ? 'Ouvert non damé' : 'Ouvert';
  }

  /** 'closing' | 'opening' | 'mode' (still open, but not in the same way) | null when nothing changed */
  function categoryOf(entry) {
    const was = isOpen(entry.from), is = isOpen(entry.to);
    if (was && !is) return 'closing';
    if (!was && is) return 'opening';
    if (was && is && entry.from !== entry.to) return 'mode';
    return null;
  }

  /** "12 La Tortue", "Remontée Le Géant", "Sous-bois Les Érables (sous-bois)" */
  function nameOf(entry) {
    const name = String(entry.name || entry.trailId || '').trim();
    const number = entry.number === undefined || entry.number === null || entry.number === '' ? '' : String(entry.number);
    let label = number && !name.toLowerCase().startsWith(number.toLowerCase()) ? number + ' ' + name : name;
    if (entry.trailKind === 'lift' && !/^(remontée|tapis)/i.test(name)) label = (entry.liftType === 'tapis' ? 'Tapis magique ' : 'Remontée ') + label;
    if (entry.trailType === 'sousbois') label += ' (sous-bois)';
    if (entry.trailType === 'parc') label += ' (parc à neige)';
    // an uphill trail always says which status changed: "(jour)", "(nuit)" or "(pédestre)" (no shift = the day status, as in the data)
    const shift = entry.shift || (entry.trailKind === 'uphill' ? 'day' : null);
    if (shift) label += { night: ' (nuit)', foot: ' (pédestre)', day: ' (jour)' }[shift] || '';
    return label;
  }

  function lineOf(entry, category) {
    const note = entry.note ? ' (' + String(entry.note).replace(/\s+/g, ' ').trim() + ')' : '';
    if (category === 'mode') return '• ' + nameOf(entry) + ' — ' + stateLabel(entry.from, entry) + ' → ' + stateLabel(entry.to, entry) + note;
    return '• ' + nameOf(entry) + ' — ' + stateLabel(entry.to, entry) + note;
  }

  const collator = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });
  const numeric = v => { const n = Number(v); return Number.isFinite(n) ? n : null; };
  const byTrail = (a, b) => {
    const x = numeric(a.number), y = numeric(b.number);
    if (x !== null && y !== null && x !== y) return x - y;
    return collator.compare(String(a.name || a.trailId || ''), String(b.name || b.trailId || ''));
  };

  const dateTime = date => {
    const parts = new Intl.DateTimeFormat('fr-CA', { timeZone: TIME_ZONE, day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
    const get = type => (parts.find(p => p.type === type) || { value: '' }).value;
    return get('day') + ' ' + get('month') + ' ' + get('year') + ' à ' + get('hour') + ' h ' + get('minute');
  };

  const num = v => String(v).replace('.', ',');

  /** "jeudi 11 décembre" */
  const dayOnly = date => new Intl.DateTimeFormat('fr-CA', { timeZone: TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long' }).format(date);

  /** The lines of the weather block, from the measures of the public reading (choices already as words) */
  function weatherLines(measures) {
    const m = measures || {};
    const has = k => m[k] !== undefined && m[k] !== null && m[k] !== '';
    const out = [];
    if (has('tempC')) out.push('Température : ' + num(m.tempC) + ' °C' + (has('feelsLikeC') && m.feelsLikeC !== m.tempC ? ' (ressentie ' + num(m.feelsLikeC) + ' °C)' : ''));
    else if (has('feelsLikeC')) out.push('Température ressentie : ' + num(m.feelsLikeC) + ' °C');
    if (has('windKmh') || has('windForce')) out.push('Vent : ' + (has('windKmh') ? num(m.windKmh) + ' km/h' : '') + (has('windKmh') && has('windForce') ? ' — ' : '') + (has('windForce') ? 'force ' + String(m.windForce).toLowerCase() : ''));
    if (has('newSnowCm')) out.push('Neige fraîche (24 h) : ' + num(m.newSnowCm) + ' cm');
    if (has('newSnow48Cm')) out.push('Neige fraîche (48 h) : ' + num(m.newSnow48Cm) + ' cm');
    if (has('newSnow7dCm')) out.push('Neige fraîche (7 jours) : ' + num(m.newSnow7dCm) + ' cm');
    if (has('newSnowSeasonCm')) out.push('Neige tombée (saison) : ' + num(m.newSnowSeasonCm) + ' cm');
    if (has('snowBase')) out.push('Base : ' + m.snowBase);
    if (has('snowType')) out.push('Surface : ' + m.snowType);
    if (has('snowCover')) out.push('Couverture : ' + m.snowCover);
    if (has('cloudCover')) out.push('Nuages : ' + m.cloudCover);
    if (has('sky')) out.push('Conditions générales : ' + m.sky);
    return out;
  }

  /**
   * The e-mail. input: { entries (status entries), weather ({ recordedAt (ISO text), measures, locationName } | null, or true when a reading
   * was typed but cannot be shown), sectors ([{ id, name, order }]), now (Date), link, contact, max }.
   * messages ([{ text, startsAt (ISO text) when it is for a later day, else null }]): the "mot du jour", at the top of the e-mail.
   * Returns { subject, text, counts: { closing, opening, mode, shown, more }, hasWeather, hasMessage } or null when there is nothing to say.
   */
  function build(input) {
    const i = input || {};
    const sectors = new Map((i.sectors || []).map(s => [s.id, s]));
    const buckets = { closing: [], opening: [], mode: [] };
    (i.entries || []).forEach(e => { const c = categoryOf(e); if (c) buckets[c].push(e); });
    // a temporary closure of a whole activity (or its reopening) is ONE line, never one per trail: { label, noun, to (closed now), reason, count }
    const shut = (i.closures || []).filter(c => c && c.label && c.to === true), reopened = (i.closures || []).filter(c => c && c.label && c.to === false);
    const total = buckets.closing.length + buckets.opening.length + buckets.mode.length + shut.length + reopened.length;
    const weather = i.weather || null;
    const messages = (i.messages || []).filter(m => m && String(m.text || '').trim());
    if (!total && !weather && !messages.length) return null;

    const max = i.max || MAX_LINES;
    let budget = max;
    const blocks = [];
    const section = (title, list, category) => {
      if (!list.length) return;
      const groups = new Map();
      list.forEach(e => {
        const s = sectors.get(e.sector);
        const name = (s && s.name) || e.sectorName || 'Autres';
        if (!groups.has(name)) groups.set(name, { name, order: s && Number.isFinite(s.order) ? s.order : 999, items: [] });
        groups.get(name).items.push(e);
      });
      const rows = [title + ' (' + list.length + ')'];
      [...groups.values()].sort((a, b) => a.order - b.order || collator.compare(a.name, b.name)).forEach(g => {
        const lines = g.items.sort(byTrail).slice(0, Math.max(0, budget)).map(e => lineOf(e, category));
        if (!lines.length) return;
        budget -= lines.length;
        if (groups.size > 1 || g.name !== 'Autres') rows.push('', g.name);
        rows.push(...lines);
      });
      blocks.push(rows.join('\n'));
    };
    // the "mot du jour" first, as it was written (it is not part of the 20 lines)
    messages.forEach(m => blocks.push((m.startsAt ? 'MOT DU JOUR — pour le ' + dayOnly(new Date(m.startsAt)) : 'MOT DU JOUR') + '\n' + String(m.text).trim()));
    // the closures of a whole activity (they are not part of the 20 lines: one line each)
    if (shut.length) blocks.push(['FERMETURES TEMPORAIRES (' + shut.length + ')'].concat(shut.map(c => '• ' + c.label + ' — fermeture temporaire' + (c.reason ? ' (' + String(c.reason).replace(/\s+/g, ' ').trim() + ')' : '') + (c.count ? ' — ' + c.count + ' ' + (c.noun || 'sentiers') : ''))).join('\n'));
    if (reopened.length) blocks.push(['RÉOUVERTURES (' + reopened.length + ')'].concat(reopened.map(c => '• ' + c.label + ' — réouverture, retour à l’état d’avant')).join('\n'));
    // closings first: if the list is cut, what is dropped is an opening, never a closing
    section('FERMETURES', buckets.closing, 'closing');
    section('OUVERTURES', buckets.opening, 'opening');
    section('CHANGEMENTS D’OUVERTURE', buckets.mode, 'mode');
    // the foot names the two map-only pages (same folder as the public list address given in NOTICE_LINK); nothing is invented when that address is not a public-list page
    const beside = page => /public-list\.html/.test(i.link || '') ? i.link.replace('public-list.html', page) : '';
    const maps = beside('public-downhill.html') ? ['Descentes, carte seule : ' + beside('public-downhill.html'), 'Montées, carte seule : ' + beside('public-uphill.html')] : [];
    const trailsTotal = buckets.closing.length + buckets.opening.length + buckets.mode.length;
    const shown = max - budget, more = trailsTotal - shown;
    if (more > 0) blocks.push('… et ' + more + ' autre' + (more > 1 ? 's' : '') + ' changement' + (more > 1 ? 's' : '') + (maps.length ? ' (voir les cartes).' : '.'));

    let hasWeather = false;
    if (weather) {
      hasWeather = true;
      const w = typeof weather === 'object' ? weather : null;
      const lines = w ? weatherLines(w.measures) : [];
      const head = 'MÉTÉO' + (w && w.locationName ? ' — ' + w.locationName : '') + (w && w.recordedAt ? ' — relevé du ' + dateTime(new Date(w.recordedAt)) : '');
      blocks.push(lines.length ? head + '\n' + lines.join('\n') : head + '\nUn nouveau relevé a été enregistré.');
    }

    const hasMessage = messages.length > 0;
    const about = [total ? 'Changements d’état (' + total + ')' : '', hasWeather ? (total || hasMessage ? 'météo' : 'Relevé météo') : '', hasMessage ? (total || hasWeather ? 'mot du jour' : 'Mot du jour') : ''].filter(Boolean);
    const words = about.length > 1 ? about.slice(0, -1).join(', ') + ' et ' + about[about.length - 1] : about[0];
    const subject = FILE_LABEL + ' – ' + words.charAt(0).toUpperCase() + words.slice(1);
    const foot = [];
    if (maps.length) foot.push(...maps, '');
    foot.push(i.contact ? 'Pour ne plus recevoir ces avis, écrivez à ' + i.contact + '.' : 'Pour ne plus recevoir ces avis, contactez l’administrateur de Régis.');
    const text = [FILE_LABEL + ' — avis du ' + dateTime(i.now instanceof Date ? i.now : new Date()), ...blocks, foot.join('\n')].join('\n\n');
    return { subject, text, counts: { closing: buckets.closing.length, opening: buckets.opening.length, mode: buckets.mode.length, shut: shut.length, reopened: reopened.length, shown, more: Math.max(0, more) }, hasWeather, hasMessage };
  }

  /** A made-up e-mail for the preview of the page when nothing is waiting */
  function sample(now) {
    const e = (id, name, number, sector, sectorName, kind, from, to, note, type) => ({ trailId: id, name, number, sector, sectorName, trailKind: kind, trailType: type || null, from, to, note: note || '' });
    return {
      entries: [
        e('run_4', 'La Tortue', 4, 's1', 'Mont Orford', 'downhill', 'open:groomed', 'closed', 'Vent fort', 'piste'),
        e('lift_2', 'Le Géant', 2, 's1', 'Mont Orford', 'lift', 'open', 'closed', 'Bris mécanique'),
        e('run_12', 'Les Érables', 12, 's2', 'Alpin', 'downhill', 'closed', 'open:groomed', '', 'piste'),
        e('run_15', 'Sous-bois du Lac', 15, 's2', 'Alpin', 'downhill', 'closed', 'open', '', 'sousbois'),
        e('run_9', 'Le Faucon', 9, 's2', 'Alpin', 'downhill', 'open', 'open:progressive', '', 'piste')
      ],
      weather: { locationName: 'Mont Orford', recordedAt: (now || new Date()).toISOString(), measures: { tempC: -8, feelsLikeC: -14, windKmh: 15, windForce: 'Moyen', newSnowCm: 6, newSnow48Cm: 9, newSnow7dCm: 21, newSnowSeasonCm: 87, snowType: 'Poudreuse', sky: 'Neige' } },
      sectors: [{ id: 's1', name: 'Mont Orford', order: 1 }, { id: 's2', name: 'Alpin', order: 2 }],
      now: now || new Date()
    };
  }

  return { TIME_ZONE, MAX_LINES, stateLabel, categoryOf, nameOf, lineOf, weatherLines, dateTime, build, sample };
});
