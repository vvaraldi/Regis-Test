/**
 * UserEmail - Administration > Utilisateurs: an admin corrects a person's sign-in address in the edit window, by the Cloud Function
 * "changeUserEmail" (functions/email-change.js). Who may do it is decided there, on the server. The page asks first (confirm), then
 * saves the rest of the form only when the address was changed.
 *
 * Needs: firebase (app + auth), js/core/firebase-loader.js (loadScript).
 */
const UserEmail = (() => {
  'use strict';

  const FUNCTIONS_SDK = 'https://www.gstatic.com/firebasejs/9.22.0/firebase-functions-compat.js';
  const REGION = 'europe-west1';

  async function callFunction(uid, email) {   // replaceable in tests
    if (!(window.firebase && firebase.functions)) await loadScript(FUNCTIONS_SDK);
    const result = await firebase.app().functions(REGION).httpsCallable('changeUserEmail')({ uid, email });
    return result.data;
  }

  const question = (name, from, to) => `Changer l'adresse de connexion de ${name || 'cette personne'} ?\n\nAncienne : ${from || '(aucune)'}\nNouvelle : ${to}\n\nLa personne se connectera avec la nouvelle adresse et le même mot de passe. Ses rapports et ses accès sont conservés.`;

  function errorText(e) {
    const code = String((e && e.code) || ''), message = String((e && e.message) || '');
    if (code === 'functions/unauthenticated') return 'Votre connexion a expiré : reconnectez-vous, puis réessayez.';
    if (code.startsWith('functions/') && code !== 'functions/internal' && message && !/^(not.found|internal|permission.denied|unavailable)$/i.test(message)) return message;
    if (code === 'functions/internal' && /adresse/.test(message)) return message;
    if (code.startsWith('functions/') || /Failed to load|NetworkError|fetch/i.test(message)) {
      return 'La fonction n’a pas répondu. Vérifiez la connexion ; si elle persiste, la fonction n’est peut-être pas encore installée (Guide technique).';
    }
    return 'L’adresse n’a pas pu être changée. Réessayez dans un moment.';
  }

  return { call: callFunction, question, errorText };
})();
window.UserEmail = UserEmail;
