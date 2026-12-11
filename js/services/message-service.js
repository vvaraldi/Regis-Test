/**
 * MessageService - the "Mot du jour" (Remontées & Météo > Mot du jour): the rules of its dates and its records.
 *
 * Collection `daily_messages`: { text, validFor ('today' | 'tomorrow' | 'next'), validFrom, validUntil (null = until the
 * next message), createdAt, createdBy, createdByName, modifiedAt, modifiedBy, modifiedByName }.
 *
 * "Show it at the bottom of the simplified pages" is ONE general switch, not part of a message: the document weather_settings/message
 * { showOnSimple, updatedAt, updatedBy, updatedByName }. No document yet = shown.
 *
 * ONE message is public at a time: among those that have STARTED (validFrom <= now) the one that started last; it is shown only while it
 * has not ended (validUntil). So a message that was replaced never comes back, whatever its own end. The same rule is applied by
 * functions/status-publisher.js (currentMessage): tests/specs/message-service.html compares the two.
 *
 * "Day" means the day in Eastern time (midnight at Mont Orford), whatever the clock of the device.
 */
const MessageService = (() => {
  const COLLECTION = 'daily_messages';
  const TIME_ZONE = 'America/Toronto';
  const MAX_LENGTH = 500;
  const FOR = Object.freeze({ today: "Aujourd'hui", tomorrow: 'Demain', next: "Jusqu'au prochain message" });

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

  /** From when to when a message written at `createdAt` is shown. validFrom null = "at once" (the server's time is stored). */
  function validity(validFor, createdAt) {
    if (validFor === 'tomorrow') return { validFrom: midnightAfter(createdAt, 1), validUntil: midnightAfter(createdAt, 2) };
    if (validFor === 'next') return { validFrom: null, validUntil: null };
    return { validFrom: null, validUntil: midnightAfter(createdAt, 1) };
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

  /** The text as it is stored: Windows line ends made plain, no trailing spaces, at most one empty line in a row */
  const cleanText = value => String(value == null ? '' : value).replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();

  function validate(data) {
    const errors = {};
    const text = cleanText(data && data.text);
    if (!text) errors.text = 'Écrivez le message.';
    else if (text.length > MAX_LENGTH) errors.text = `Le message dépasse ${MAX_LENGTH} caractères.`;
    if (!FOR[data && data.validFor]) errors.validFor = 'Choisissez pour quand est le message.';
    return errors;
  }

  const stamp = (firebase, date) => firebase.firestore.Timestamp.fromDate(date);

  /** The general switch: is the message shown at the bottom of the simplified pages? */
  async function showOnSimple(db) {
    const snap = await db.collection('weather_settings').doc('message').get();
    return !(snap.exists && snap.data().showOnSimple === false);
  }

  const setShowOnSimple = (db, firebase, value, user) => db.collection('weather_settings').doc('message')
    .set({ showOnSimple: value === true, updatedAt: firebase.firestore.FieldValue.serverTimestamp(), updatedBy: user.uid, updatedByName: user.name || '' });

  /** A new message. data: { text, validFor }, user: { uid, name } */
  async function save(db, firebase, data, user, now) {
    const errors = validate(data);
    if (Object.keys(errors).length) return { ok: false, errors };
    const server = () => firebase.firestore.FieldValue.serverTimestamp();
    const v = validity(data.validFor, now || new Date());
    const ref = await db.collection(COLLECTION).add({
      text: cleanText(data.text), validFor: data.validFor,
      validFrom: v.validFrom ? stamp(firebase, v.validFrom) : server(),
      validUntil: v.validUntil ? stamp(firebase, v.validUntil) : null,
      createdAt: server(), createdBy: user.uid, createdByName: user.name || ''
    });
    return { ok: true, id: ref.id };
  }

  /**
   * A correction. The dates stay as they were, unless "pour" is changed: they are then counted from the day the message was WRITTEN
   * (correcting an old message never brings it back by itself).
   */
  async function update(db, firebase, id, record, data, user) {
    const errors = validate(data);
    if (Object.keys(errors).length) return { ok: false, errors };
    const patch = {
      text: cleanText(data.text), validFor: data.validFor,
      modifiedAt: firebase.firestore.FieldValue.serverTimestamp(), modifiedBy: user.uid, modifiedByName: user.name || ''
    };
    if (data.validFor !== record.validFor) {
      const written = new Date(msOf(record.createdAt) || Date.now());
      const v = validity(data.validFor, written);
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

  return { COLLECTION, TIME_ZONE, MAX_LENGTH, FOR, msOf, partsOf, midnightAfter, validity, current, stateOf, cleanText, validate, showOnSimple, setShowOnSimple, save, update, remove, list };
})();
if (typeof window !== 'undefined') window.MessageService = MessageService;
