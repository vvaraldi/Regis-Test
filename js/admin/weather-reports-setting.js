/**
 * WeatherReportsSetting - the switch "Afficher la météo dans les rapports" of Administration > Météo (system admin; it used to be on the
 * Météo > Admin page). On: the card of a report (Gestion of Inspections, Infractions, Signalisations and Entretien) shows the weather reading
 * nearest to the report's time. Off: fewer reads of the database (the change takes up to 10 minutes to reach the other users).
 *
 * Data: weather_settings/config { showInReports, updatedAt, updatedBy, updatedByName } - read and written through WeatherContext
 * (js/services/weather-context.js); the rules let an administrator write it.
 *
 * Requires: window.db, firebase, WeatherContext, the markup #weather-settings (#show-in-reports, #show-in-reports-status) of user-management.html.
 * init() is called the first time the tab is opened, so the page reads nothing before that.
 */
const WeatherReportsSetting = (() => {
  let started = false;

  async function init(user) {
    if (started) return;
    started = true;
    const box = document.getElementById('show-in-reports'), status = document.getElementById('show-in-reports-status');
    try {
      box.checked = await WeatherContext.readSetting(window.db);
      box.disabled = false;
    } catch (error) {
      console.error('Weather settings:', error);
      status.textContent = 'Réglage illisible (les règles Firebase à jour sont-elles publiées ?).';
      return;
    }
    box.addEventListener('change', async () => {
      const wanted = box.checked;
      box.disabled = true;
      status.textContent = 'Enregistrement…';
      try {
        await WeatherContext.saveSettings(window.db, firebase, { showInReports: wanted }, { uid: user && user.uid, name: (user && user.name) || '' });
        status.textContent = wanted ? 'Enregistré : la météo s\'affiche dans les rapports.' : 'Enregistré : la météo ne s\'affiche plus dans les rapports.';
      } catch (error) {
        console.error('Saving the weather settings:', error);
        box.checked = !wanted;
        status.textContent = 'Erreur : le réglage n\'a pas été enregistré.';
      } finally {
        box.disabled = false;
      }
    });
  }

  return { init };
})();
