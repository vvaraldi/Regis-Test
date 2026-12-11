/**
 * MessageService - the "Mot du jour" (Remontées & Météo > Mot du jour): the rules of its dates and its records.
 *
 * Collection `daily_messages`: { texts: { alpine|touring|pedestrian: { fr, en } } (six boxes, '' = nothing for that audience and
 * language), starts ('today' | 'tomorrow'), ends ('day' = that day only | 'next' = until the next message), validFrom, validUntil
 * (null = until the next message), createdAt, createdBy, createdByName, modifiedAt, modifiedBy, modifiedByName }.
 *
 * A text is stored as "mini HTML": the typed words (& < > as entities), <b>…</b> for bold and <br> for a new line - nothing else ever
 * (cleanHtml). So the website that reads the public file can put it on its page as it is. At most 500 visible characters per box.
 * A message stands alone: an empty box means "no text for that audience and language", never "keep the previous one".
 *
 * ONE message is public at a time: among those that have STARTED (validFrom <= now) the one that started last; it is shown only while it
 * has not ended (validUntil). So a message that was replaced never comes back, whatever its own end. The same rule is applied by
 * functions/status-publisher.js (currentMessage, cleanHtml): tests/specs/message-service.html compares the two.
 * The message is not shown on the public pages: it goes to the public file (for the website) and to the e-mail notice.
 *
 * "Day" means the day in Eastern time (midnight at Mont Orford), whatever the clock of the device.
 */
const MessageService = (() => {
  const COLLECTION = 'daily_messages';
  const TIME_ZONE = 'America/Toronto';
  const MAX_LENGTH = 500;
  const STARTS = Object.freeze({ today: "Aujourd'hui", tomorrow: 'Demain' });
  const ENDS = Object.freeze({ day: 'Ce jour seulement', next: "Jusqu'au prochain message" });
  const AUDIENCES = Object.freeze([{ id: 'alpine', label: 'Ski alpin', short: 'ALPIN' }, { id: 'touring', label: 'Ski de randonnée', short: 'RANDO' }, { id: 'pedestrian', label: 'Randonnée pédestre', short: 'PÉDESTRE' }]);
  const LANGS = Object.freeze([{ id: 'fr', label: 'Français', short: 'FR' }, { id: 'en', label: 'English', short: 'EN' }]);

  const msOf = t => !t ? 0 : typeof t.toMillis === 'function' ? t.toMillis() : typeof t.toDate === 'function' ? t.toDate().getTime() : new Date(t).getTime() || 0;

  /** { y, m, d, h, min } of an instant, in Eastern time */
  function partsOf(date) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
    const get = type => Number((parts.find(p => p.type === type) || { value: 0 }).value);
    return { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), min: get('minute') };
  }

  /** The instant of 00:00 Eastern, `days` days after the day of `date` (1 = the coming midnight). Summer and winter time included. */
  function midnightAfter(date, days) {
    const p = partsOf(date);
    const wanted = Date.UTC(p.y, p.m - 1, p.d + days);   // 00:00 of the wanted day, read as if it were UTC
    let guess = wanted;
    for (let i = 0; i < 3; i++) {
      const q = partsOf(new Date(guess));
      guess -= Date.UTC(q.y, q.m - 1, q.d, q.h, q.min) - wanted;
    }
    return new Date(guess);
  }

  /**
   * From when to when a message written at `createdAt` is shown. validFrom null = "at once" (the server's time is stored).
   * Starting tomorrow: from the coming midnight; "that day only" ends at the midnight after the day it starts.
   */
  function validity(starts, ends, createdAt) {
    const tomorrow = starts === 'tomorrow';
    return {
      validFrom: tomorrow ? midnightAfter(createdAt, 1) : null,
      validUntil: ends === 'next' ? null : midnightAfter(createdAt, tomorrow ? 2 : 1)
    };
  }

  /** The message that is public at `now`, or null. Ties on the start (two "demain") go to the one written last. */
  function current(list, now) {
    const t = now.getTime();
    const started = (list || []).filter(m => m && m.validFrom && msOf(m.validFrom) <= t)
      .sort((a, b) => msOf(b.validFrom) - msOf(a.validFrom) || msOf(b.createdAt) - msOf(a.createdAt));
    const top = started[0];
    return top && (!top.validUntil || t < msOf(top.validUntil)) ? top : null;
  }

  /** 'online' (public now) | 'coming' (starts later) | 'over' (ended or replaced) */
  function stateOf(message, list, now) {
    const on = current(list, now);
    if (on && on.id === message.id) return 'online';
    if (msOf(message.validFrom) > now.getTime()) {
      const replaced = (list || []).some(m => m.id !== message.id && msOf(m.validFrom) === msOf(message.validFrom) && msOf(m.createdAt) > msOf(message.createdAt));
      return replaced ? 'over' : 'coming';
    }
    return 'over';
  }

  // ---- the text of a box: mini HTML ----
  const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  const unescapeText = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => {
    if (e[0] === '#') { const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ''; }
    const v = ENTITIES[e.toLowerCase()];
    return v === undefined ? all : v;
  });
  const escapeText = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  /**
   * Whatever HTML the editor (or anything else) holds, made into the mini HTML: words, <b>, <br>. <strong> and <b> are bold, <br> and the
   * end of a <div> / <p> / <li> are new lines, every other tag is dropped (its words stay). Empty bold and edge new lines are removed.
   */
  function cleanHtml(value) {
    const src = String(value == null ? '' : value).replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '');
    const tokens = src.match(/<\/?[a-zA-Z][^>]*>|[^<]+|</g) || [];
    let out = '', bold = 0, lineStart = true;
    for (const tok of tokens) {
      const tag = /^<(\/?)([a-zA-Z0-9]+)/.exec(tok);
      if (!tag) {
        const text = unescapeText(tok.replace(/[\n\t]+/g, ' ')).replace(/ /g, ' ');
        if (text) { out += escapeText(text); lineStart = false; }
        continue;
      }
      const name = tag[2].toLowerCase(), closing = tag[1] === '/';
      if (name === 'b' || name === 'strong') {
        if (closing) { if (bold > 0) { bold--; out += '</b>'; } } else { bold++; out += '<b>'; }
      } else if (name === 'br') {
        out += '<br>'; lineStart = true;
      } else if (closing && (name === 'div' || name === 'p' || name === 'li')) {
        if (!lineStart) { out += '<br>'; lineStart = true; }
      } else if (!closing && (name === 'div' || name === 'p' || name === 'li') && !lineStart) {
        out += '<br>'; lineStart = true;
      }
    }
    out += '</b>'.repeat(bold);
    return out
      .replace(/<b>(<br>| )*<\/b>/g, m => m.replace(/<\/?b>/g, ''))   // a bold with nothing visible: only its spaces and lines stay
      .replace(/ {2,}/g, ' ')
      .replace(/ +(<br>)/g, '$1').replace(/(<br>) +/g, '$1')
      .replace(/<\/b><b>/g, '')
      .replace(/(<br>){3,}/g, '<br><br>')
      .replace(/^(<br>)+|(<br>)+$/g, '')
      .replace(/(<b>)(<br>)+/g, '$2$1').replace(/(<br>)+(<\/b>)/g, '$2$1')
      .replace(/^(<br>)+|(<br>)+$/g, '')
      .trim();
  }

  /** The visible words of a box (new lines as \n, entities as the characters): what is counted, and what the e-mail says */
  const plainText = value => unescapeText(cleanHtml(value).replace(/<br>/g, '\n').replace(/<\/?b>/g, '')).trim();

  /** { alpine: { fr, en }, touring: ..., pedestrian: ... } with the six boxes always there, each cleaned ('' when empty) */
  function normTexts(texts) {
    const out = {};
    AUDIENCES.forEach(a => { out[a.id] = {}; LANGS.forEach(l => { out[a.id][l.id] = cleanHtml(texts && texts[a.id] && texts[a.id][l.id]); }); });
    return out;
  }

  const emptyTexts = () => normTexts({});
  const isEmpty = texts => !AUDIENCES.some(a => LANGS.some(l => plainText(texts && texts[a.id] && texts[a.id][l.id])));

  /**
   * The French e-mail text of a message: one line per audience that has a text ("Ski alpin : ..."), the French one, or the English one
   * when there is no French. '' when there is nothing to say (an empty message sends no e-mail).
   */
  function mailText(texts) {
    return AUDIENCES.map(a => {
      const t = plainText(texts && texts[a.id] && texts[a.id].fr) || plainText(texts && texts[a.id] && texts[a.id].en);
      return t ? a.label + ' : ' + t : '';
    }).filter(Boolean).join('\n');
  }

  function validate(data) {
    const errors = {};
    if (!STARTS[data && data.starts]) errors.starts = 'Choisissez le début du message.';
    if (!ENDS[data && data.ends]) errors.ends = 'Choisissez la fin du message.';
    AUDIENCES.forEach(a => LANGS.forEach(l => {
      if (plainText(data && data.texts && data.texts[a.id] && data.texts[a.id][l.id]).length > MAX_LENGTH) errors[a.id + '.' + l.id] = `${a.label} (${l.label}) dépasse ${MAX_LENGTH} caractères.`;
    }));
    return errors;
  }

  const stamp = (firebase, date) => firebase.firestore.Timestamp.fromDate(date);

  /** A new message. data: { texts, starts, ends }, user: { uid, name } */
  async function save(db, firebase, data, user, now) {
    const errors = validate(data);
    if (Object.keys(errors).length) return { ok: false, errors };
    const server = () => firebase.firestore.FieldValue.serverTimestamp();
    const v = validity(data.starts, data.ends, now || new Date());
    const ref = await db.collection(COLLECTION).add({
      texts: normTexts(data.texts), starts: data.starts, ends: data.ends,
      validFrom: v.validFrom ? stamp(firebase, v.validFrom) : server(),
      validUntil: v.validUntil ? stamp(firebase, v.validUntil) : null,
      createdAt: server(), createdBy: user.uid, createdByName: user.name || ''
    });
    return { ok: true, id: ref.id };
  }

  /**
   * A correction. The dates stay as they were, unless the start or the end is changed: they are then counted from the day the message was
   * WRITTEN (correcting an old message never brings it back by itself).
   */
  async function update(db, firebase, id, record, data, user) {
    const errors = validate(data);
    if (Object.keys(errors).length) return { ok: false, errors };
    const patch = {
      texts: normTexts(data.texts), starts: data.starts, ends: data.ends,
      modifiedAt: firebase.firestore.FieldValue.serverTimestamp(), modifiedBy: user.uid, modifiedByName: user.name || ''
    };
    if (data.starts !== record.starts || data.ends !== record.ends) {
      const written = new Date(msOf(record.createdAt) || Date.now());
      const v = validity(data.starts, data.ends, written);
      patch.validFrom = stamp(firebase, v.validFrom || written);
      patch.validUntil = v.validUntil ? stamp(firebase, v.validUntil) : null;
    }
    await db.collection(COLLECTION).doc(id).update(patch);
    return { ok: true, id };
  }

  const remove = (db, id) => db.collection(COLLECTION).doc(id).delete();

  /** The messages, the one written last first */
  async function list(db, limit) {
    const snap = await db.collection(COLLECTION).orderBy('createdAt', 'desc').limit(limit || 200).get();
    return snap.docs.map(d => Object.assign({ id: d.id }, d.data({ serverTimestamps: 'estimate' })));
  }

  return { COLLECTION, TIME_ZONE, MAX_LENGTH, STARTS, ENDS, AUDIENCES, LANGS, msOf, partsOf, midnightAfter, validity, current, stateOf, cleanHtml, plainText, normTexts, emptyTexts, isEmpty, mailText, validate, save, update, remove, list };
})();
if (typeof window !== 'undefined') window.MessageService = MessageService;
