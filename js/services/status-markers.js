/**
 * StatusMarkers - the trail markers of the public maps, and the card of a trail.
 * ==============================================================================
 *   const markers = StatusMarkers.create(wrapper, () => sectors);   // wrapper: the positioned element that holds the map image
 *   markers.draw(trails, mapSize);   // (re)draws the markers; mapSize = natural size of the image, null while it is not loaded
 *   markers.unpin();                 // forget the pinned card (the map changed)
 * A card opens on mouse-over, on focus, or by a tap / click (it then stays, also through the refresh of every minute); a tap
 * elsewhere or Escape closes it. A downhill trail in "Ouverture progressive" is orange (as in Régis gère).
 * Used by pages/public-status.html and by the simplified maps (js/services/public-simple-map.js). Needs trail-service.js;
 * the look is in css/public-map.css.
 */
const StatusMarkers = (() => {
  'use strict';
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // the trail's number, else its id without the prefix. On the day | night map (marker copies with `shift`) a trail without a number is a plain dot.
  const numberOf = t => (t.shift && (t.number == null || t.number === '') ? '' : TrailService.markerLabel(t));
  const shiftWord = t => (t.shift ? TrailService.shiftOf(t.shift).label : '');
  /** 'open' | 'closed' | 'unknown', plus 'progressive' on an open downhill trail that is not fully open yet */
  const modifiers = (base, t) => `${base}--${TrailService.statusOf(t)}${TrailService.openModeOf(t) === 'progressive' ? ` ${base}--progressive` : ''}`;

  function create(wrapper, sectorsOf) {
    let pinnedId = null;
    let list = [];

    const hide = () => wrapper.querySelectorAll('.ps-card').forEach(c => c.remove());
    const unpin = () => { pinnedId = null; hide(); };

    // Name, what it is (type, difficulty, sector), the exact state ("Ouvert damé"...) and the manager's comment
    function show(marker, trail) {
      hide();
      const sectors = sectorsOf() || [];
      const sector = trail.sector && (sectors.find(s => s.id === trail.sector) || sectors.find(s => (s.aliases || []).includes(trail.sector)));
      const difficulty = TrailService.difficultyOf(trail) ? TrailService.difficultyLabel(TrailService.difficultyOf(trail)) : '';
      const meta = [shiftWord(trail), TrailService.typeLabel(trail), difficulty, sector ? sector.name : ''].filter(Boolean).join(' · ');
      const note = TrailService.noteOf(trail);
      const card = document.createElement('div');
      card.className = 'ps-card';
      card.setAttribute('role', 'tooltip');
      card.innerHTML = `<div class="ps-card__name">${numberOf(trail) ? esc(numberOf(trail)) + ' · ' : ''}${esc(trail.name || numberOf(trail))}</div>`
        + (meta ? `<div class="ps-card__meta">${esc(meta)}</div>` : '')
        + `<span class="ps-card__state ${modifiers('ps-card__state', trail)}">${esc(TrailService.statusWord(trail))}</span>`
        + (note ? `<div class="ps-card__note">${esc(note)}</div>` : '');
      const view = wrapper.parentElement;
      wrapper.appendChild(card);
      // above the marker (below when there is no room), and inside the part of the map that is on screen (it scrolls sideways on a phone)
      const x = marker.offsetLeft, y = marker.offsetTop, w = card.offsetWidth, h = card.offsetHeight;
      const left = Math.max(view.scrollLeft + 4, Math.min(x - w / 2, view.scrollLeft + view.clientWidth - w - 4));
      const top = y - h - 20 >= 4 ? y - h - 20 : y + 20;
      card.style.left = left + 'px';
      card.style.top = top + 'px';
    }

    /** The mouse or the focus left a marker: back to the card that was pinned, if any */
    function leave() {
      hide();
      const marker = pinnedId && [...wrapper.querySelectorAll('.ps-marker')].find(m => m.dataset.id === pinnedId);
      const trail = pinnedId && list.find(t => t.id === pinnedId);
      if (marker && trail) show(marker, trail);
    }

    function draw(trails, mapSize) {
      list = trails;
      hide();
      wrapper.querySelectorAll('.ps-marker').forEach(m => m.remove());
      if (!mapSize) return;   // drawn once the image has loaded

      list.forEach(trail => {
        const pos = trail.coordinates;
        if (!pos || pos.left == null || pos.top == null) return;
        const marker = document.createElement('button');
        marker.type = 'button';
        marker.className = `ps-marker ${modifiers('ps-marker', trail)}`;
        marker.textContent = numberOf(trail);
        marker.style.left = `${(pos.left / mapSize.width) * 100}%`;
        marker.style.top = `${(pos.top / mapSize.height) * 100}%`;
        marker.dataset.id = trail.id;
        // the card replaces the browser's own tooltip (no title attribute); screen readers get the name and the state from the label
        marker.setAttribute('aria-label', `${trail.name || numberOf(trail)}${trail.shift ? ' (' + shiftWord(trail).toLowerCase() + ')' : ''} - ${TrailService.statusWord(trail)}${TrailService.noteOf(trail) ? ' - ' + TrailService.noteOf(trail) : ''}`);
        marker.addEventListener('mouseenter', () => show(marker, trail));
        marker.addEventListener('mouseleave', leave);
        marker.addEventListener('focus', () => show(marker, trail));
        marker.addEventListener('blur', leave);
        marker.addEventListener('click', () => {
          if (pinnedId === trail.id) { unpin(); return; }
          pinnedId = trail.id;
          show(marker, trail);
        });
        wrapper.appendChild(marker);
        if (pinnedId === trail.id) show(marker, trail);
      });
    }

    // Tapping anywhere but a marker (or Escape) closes the card
    document.addEventListener('click', e => { if (!e.target.closest('.ps-marker')) unpin(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') unpin(); });

    return { draw, unpin };
  }

  return { create };
})();
if (typeof window !== 'undefined') window.StatusMarkers = StatusMarkers;
