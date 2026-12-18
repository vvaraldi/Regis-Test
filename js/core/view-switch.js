/**
 * view-switch.js - "Randonnée alpine | Ski alpin": the choice of ski activity, on the pages themselves
 * =====================================================================================================
 *   ViewSwitch.mount(element)            the two large buttons at the top of a dashboard. The choice is Kind's (kind.js): remembered per person
 *                                        and shared by Inspections and Signalisations; choosing reloads the page.
 *   ViewSwitch.fillFilter(select, id)    "Tout" + one option per ski activity, "Tout" unless id says otherwise (lists show everything on opening)
 *   ViewSwitch.kindsOf('downhill')       -> ['downhill', 'lift']; 'all' or anything else -> null (no filtering)
 * With nothing to choose (bike) the switch and the filter are hidden.
 *
 * Needs config.js, network.js, kind.js and trail-service.js.
 */
const ViewSwitch = (function () {
  'use strict';

  const ALL = 'all';
  const ICONS = { downhill: '⛰️' };
  const find = id => TrailService.viewChoices().find(v => v.id === id) || null;

  function mount(element) {
    const choices = TrailService.viewChoices();
    element.hidden = !choices.length;
    element.replaceChildren(...choices.map(v => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'view-switch__btn';
      button.dataset.view = v.id;
      button.setAttribute('aria-pressed', String(v.id === Kind.current()));
      button.textContent = (ICONS[v.id] ? ICONS[v.id] + ' ' : '') + v.label;
      button.onclick = () => Kind.set(v.id);
      return button;
    }));
  }

  function fillFilter(select, id) {
    const choices = TrailService.viewChoices();
    select.replaceChildren(new Option('Tout', ALL), ...choices.map(v => new Option(v.label, v.id)));
    select.value = find(id) ? id : ALL;
    const group = select.closest('.form-group');
    if (group) group.style.display = choices.length ? '' : 'none';
  }

  const kindsOf = id => { const v = find(id); return v ? v.kinds : null; };
  const labelOf = id => { const v = find(id); return v ? v.label : 'Tout'; };

  /** Is an inspection of this view? trail: its trail record; null for a shelter (shelters go with the main map: Randonnée alpine). */
  function matches(id, trail) {
    const kinds = kindsOf(id);
    if (!kinds) return true;
    return trail ? kinds.includes(TrailService.kindOf(trail)) : kinds.some(k => TrailService.mapIdOf(k) === TrailService.mainMapId());
  }

  return { ALL, mount, fillFilter, kindsOf, labelOf, matches };
})();
window.ViewSwitch = ViewSwitch;