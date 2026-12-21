/**
 * config.js - Main Configuration for the portal
 * ==============================================
 * Central configuration file for branding, Firebase, and app settings.
 *
 * TO CUSTOMIZE THE APP:
 * - Rename the portal / change its logo: edit BRANDING just below (nothing else)
 * - Firebase config should match your project
 */

// ===== WHERE THE SITE IS HOSTED =====
// Nothing here depends on the address the site is published at (domain, repository sub-folder,
// local folder...). The site root is derived from where THIS script was loaded from
// (<root>/js/core/config.js), and siteUrl() turns any path written from the site root
// ("index.html", "pages/login.html", "assets/map/x.png") into a URL valid from the current page.
// Moving the site to another address needs no change to the files.
const SITE_ROOT_URL = (() => {
  const own = document.currentScript
    || [...document.scripts].find(s => /\/js\/core\/config\.js(\?|#|$)/.test(s.src));
  if (own && own.src) return new URL('../../', own.src).href;
  // Last resort (script injected without a trace): the folder above "pages/", or the current folder
  return new URL(window.location.pathname.includes('/pages/') ? '../' : './', window.location.href).href;
})();

// The relative link from the page at pageUrl to `path` (written from the site root at rootUrl)
function relativeSiteUrl(rootUrl, pageUrl, path) {
  const target = new URL(path, rootUrl);
  const there = target.pathname.split('/');
  const file = there.pop();
  const here = new URL('./', pageUrl).pathname.split('/');
  here.pop(); // the empty part after the trailing slash
  let common = 0;
  while (common < here.length && common < there.length && here[common] === there[common]) common++;
  return '../'.repeat(here.length - common) + [...there.slice(common), file].join('/') + target.search + target.hash;
}

function siteUrl(path) {
  return relativeSiteUrl(SITE_ROOT_URL, window.location.href, path);
}

// ===== BRANDING: the ONE place for the portal's name and logo =====
// The header logo, the browser tab title and description, the favicon and the login page
// all read this (see "Apply the branding" at the end of this file). Pages only write their
// own part of the title ("Connexion"); the name is added for them.
// Do NOT rename the localStorage keys 'orford-theme' / 'orford-network' (js/core/theme.js,
// network.js): they are invisible to users and renaming them would reset everyone's settings.
const BRANDING = {
  name: 'Regis',                   // trial name
  logo: '🏔️',                     // emoji, used when there is no logoImage
  logoImage: 'assets/Logo_Mont-Orford transparent.png', // path from the site root (far left of the header; needs a transparent background), or null for the emoji
  tagline: 'Patrouille Mont Orford',
  footerText: '© 2026 Regis for Mont Orford'
};

// The "Problèmes identifiés" checklist of the inspection report: one list for both ski activities (Randonnée alpine and Ski alpin)
const SKI_ISSUES = ['Plaques de glace importantes', 'Manque de neige', 'Érosion', 'Branches sur la piste', 'Filet de sécurité endommagé', 'Signalisation manquante/endommagée'];

const APP_CONFIG = {
  branding: BRANDING,

  // ===== TRAINING SITE =====
  // Always false in this project (= the real data). tools/publish-site.ps1 -Training turns it on, and swaps the
  // firebase block below for tools/training-firebase.json, ONLY in the copy it publishes to the test site
  // (Regis-Test): that site then works on a separate training database and shows a "MODE FORMATION" banner.
  training: true,

  // ===== FIREBASE CONFIGURATION =====
  firebase: {
    apiKey: "AIzaSyDXiiolsjBoZkbCQqYsY_d466HxHKFbMOk",
    authDomain: "regis-training.firebaseapp.com",
    projectId: "regis-training",
    storageBucket: "regis-training.firebasestorage.app",
    messagingSenderId: "54467864852",
    appId: "1:54467864852:web:8388509ab87a8aec243a01"
  },

  // ===== WEATHER (Météo app, js/services/weather-service.js) =====
  // Environment Canada's near-real-time observations (hourly, public, no key). A place ("location") has
  // stations, best first: a value comes from the FIRST station that has it. publish: false = the station's values
  // only help the person typing in the office (the airport data carries a NAV CANADA "all rights reserved"
  // notice): they are stored but never put on the public page. More places can be added later.
  //   profile  'ground' = a plain weather station, 'airport' = an airport (adds the clouds and the general conditions)
  weather: {
    api: 'https://api.weather.gc.ca/collections/swob-realtime/items',
    maxAgeHours: 3,                 // an observation older than this (before the chosen time) is not offered
    stationConnected: false,        // the Davis station of the mountain: false = the "Station Mont Orford" button of the Météo page is grey and cannot be clicked (true once it is connected)
    defaultLocation: 'mountain',
    // The choices of the fields typed by hand (the customer's sheet): id -> words shown. windForce is a drop-down: the id is what is
    // stored, so a word can be changed here without touching the readings already saved; do not change an id that is already used.
    // snowType (shown as "Surface"), snowBase ("Base") and snowCover ("Couverture") are drop-downs, ONE choice each: the WORDS are what
    // is stored, shown in this order. A reading saved earlier with other words keeps them (weather-service.js also knows the old ids).
    lists: {
      windForce:  { nul: 'Nul', faible: 'Faible', moyen: 'Moyen', fort: 'Fort', 'tres-fort': 'Très fort' },
      snowType:   { printaniere: 'Conditions printanières', granuleuse: 'Granuleuse', 'granuleuse-fine': 'Granuleuse fine', 'neige-humide': 'Neige humide', 'neige-damee': 'Neige damée', 'neige-fabriquee': 'Neige fabriquée', 'poudreuse-legere': 'Poudreuse légère', 'poudreuse-profonde': 'Poudreuse profonde', 'surface-durcie': 'Surface durcie', 'surface-bosselee': 'Surface bosselée', 'non-disponible': 'Non-disponible' },
      snowBase:   { durcie: 'Durcie', ferme: 'Ferme', glacee: 'Glacée', ramollie: 'Ramollie', variable: 'Variable', 'non-disponible': 'Non-disponible' },
      snowCover:  { 'bonne-en-general': 'Bonne en général', bonne: 'Bonne', complete: 'Complète', 'endroits-a-decouvert': 'Endroits à découvert', partielle: 'Partielle', 'non-disponible': 'Non-disponible' }
    },
    locations: {
      mountain: {
        id: 'mountain', name: 'Mont Orford',
        stations: [
          { id: 'lac', name: 'Lac Memphrémagog', mscId: '702CFGG', profile: 'ground', publish: true },
          { id: 'sherbrooke', name: 'Aéroport de Sherbrooke', mscId: '7028123', profile: 'airport', publish: false }
        ]
      }
    }
  },

  // ===== VERSION =====
  version: new Date().toISOString().split('T')[0].replace(/-/g, ''),
  
  // ===== MAPS =====
  // Each map: image (path from the site root) and its size in pixels. Trail coordinates are
  // pixels on that image, so keep its size once trails are placed on it. The GPS calibration
  // is not here: the system admin saves it in Administration > Cartes (Firestore maps/{id}).
  // No calibration = GPS positions cannot be drawn on that map (Google Maps links still work).
  // The id 'bike' is also the id of the calibration saved before there were several maps: do not
  // rename it. (The old 'ski' status map, the touring map 800 x 700, no longer exists.)
  //   Ski-Downhill_Map_web.jpg is Ski-Downhill_Map.png (same 1670 x 736 px) as a lighter JPG.
  // Every kind of trail has a status map (trailKinds.<kind>.map: trail markers, open/closed) and
  // a geolocalisation map (trailKinds.<kind>.geoMap: GPS-calibrated, report/photo locations only -
  // never has trail status markers placed on it). The two are always separate images, even where
  // they show the same area, so a geolocalisation map's calibration is never disturbed by trail
  // marker edits and vice versa.
  maps: {
    // Ski-Touring_geolocalisation_Map_web.jpg is Ski-Touring_geolocalisation_Map.png (same 800 x 700 px) as a lighter JPG.
    'ski-geo':          { name: 'Ski - Montée (géolocalisation)', icon: '📍', image: 'assets/map/Ski-Touring_geolocalisation_Map_web.jpg', width: 800,  height: 700 },
    // Ski-Downhill_Map_web.jpg is Ski-Downhill_Map.png (same 1670 x 736 px) as a lighter JPG.
    'ski-downhill':     { name: 'Ski - Descente (statut)', icon: '🎿', image: 'assets/map/Ski-Downhill_Map_web.jpg',                       width: 1670, height: 736 },
    // Ski-Downhill_Geolocalisation-map_web.jpg is Ski-Downhill_Geolocalisation-map.png (same 1404 x 932 px) as a lighter JPG.
    'ski-downhill-geo': { name: 'Ski - Descente (géolocalisation)', icon: '📍', image: 'assets/map/Ski-Downhill_Geolocalisation-map_web.jpg', width: 1404, height: 932 },
    // The uphill status map (the only one since December 2026): day on the left half, night on the right half (from
    // assets-source/map/Carte-rando-alpine-2025-26.png). The day map is the left half alone (the same pixels, so a day position is the same
    // on both): the inspection app and the QR sheet use it. The old touring map (800 x 700, `coordinates` of the uphill trails) is gone.
    'ski-rando':        { name: 'Ski - Montée (jour et nuit)', icon: '⛷️', image: 'assets/map/Ski-Rando_JourNuit_web.jpg',                 width: 2400, height: 1204, statusOnly: true },   // statusOnly: no GPS calibration
    'ski-rando-jour':   { name: 'Ski - Montée (jour)',     icon: '☀️', image: 'assets/map/Ski-Rando_Jour_web.jpg',                         width: 1200, height: 1204, statusOnly: true },
    // The illustrated map (Bike_Map.jpg, not to scale) resized to 1600 px wide
    'bike':             { name: 'Vélo (statut)',            icon: '🚵', image: 'assets/map/Bike_Map_web.jpg',                             width: 1600, height: 919 },
    'bike-geo':         { name: 'Vélo (géolocalisation)',   icon: '📍', image: 'assets/map/Bike_Geolocalisation_Map_web.jpg',              width: 1600, height: 919 }
  },

  // ===== NETWORKS (activities) =====
  // A user's access is the list of these ids in inspectors/{uid}.networks.
  // defaultNetworks[0] is what a CSV import gives users when its networks column is empty,
  // and the network used when no activity is in season (see js/core/network.js ofSeason).
  //
  // Per network:
  //   season        { from: {month, day}, to: {month, day} } - THE definition of the activity's season,
  //                 used everywhere: which activity opens by default on a given date (header, public
  //                 status page), the window the dashboard and history read, the seasons of the admin
  //                 statistics, the default start date of the data export. A season may run over New
  //                 Year (ski: 1 Nov to 30 Apr). See js/core/network.js (seasonRange, ofSeason).
  //   map           id of the network's main map (in maps above), the one behind the inspection
  //                 markers and the report locations. Trails of another kind can use another
  //                 map: see trailKinds.<kind>.map
  //   trailKinds    the kinds of trail this activity has (keys of trailKinds below)
  //   reportMaps    the maps (ids of maps above) the report locations (infractions, signalisations)
  //                 can be shown on, the default one first; several = a switch between them
  //   inspectionKinds  the kinds that are inspected, and shown on the public status page and the
  //                 inspection dashboard. More than one (ski: uphill + downhill) means the dashboards
  //                 have the "Randonnée alpine | Ski alpin" buttons (js/core/view-switch.js)
  //   features      what the network has: shelters, snowCondition (ski-only inspection field)
  //   infractions   the fault types and practices offered on the infraction form (id -> label)
  //   publicTitle   what the public status page calls this activity's trails
  //   weatherIcon   the Météo app's symbol while the season runs (ski: snowflake, bike: sun)
  networks: {
    ski: {
      id: 'ski', name: 'Ski', icon: '⛷️',
      weatherIcon: '❄️',   // symbol of the Météo app while this activity's season runs (Network.seasonIcon)
      season: { from: { month: 11, day: 1 }, to: { month: 4, day: 30 } }, // 1 November to 30 April
      map: 'ski-rando-jour',
      trailKinds: ['uphill', 'downhill', 'lift'],
      reportMaps: ['ski-downhill-geo', 'ski-geo'],
      inspectionKinds: ['uphill', 'downhill'],
      medal: { kinds: ['uphill'], shelters: false },   // what counts for the season medal (js/services/badges.js): only the UPHILL trails in winter (no downhill, no shelters). Without this line (bike): every trail inspection counts
      signPhotos: { required: true, max: 4 },   // signalisation report: 1 to 4 photos, the status is optional (without this line: a status OR a photo, up to 10)
      staleKinds: ['uphill'],   // the "À inspecter" list (dashboard) is on for these kinds; add 'downhill' to turn it on there (js/services/inspection-gaps.js)
      features: { shelters: true, snowCondition: true, weather: true, regisTabs: true },   // regisTabs: Régis gère has two tabs (Ski alpin, Randonnée)
      publicTitle: 'État des sentiers de randonnée alpine',
      infractions: {
        faults: {
          'downhill': 'Downhill',
          'saut-dangereux': 'Saut dangereux',
          'ski-hors-piste': 'Ski hors piste',
          'ski-piste-fermee': 'Ski piste fermée',
          'saut-des-chaises': 'Saut des chaises',
          'manoeuvre-dangereuse': 'Manoeuvre dangereuse',
          'autres': 'Autres (voir commentaire)'
        },
        practices: { 'ski': 'Ski', 'snowboard': 'Snowboard', 'raquette': 'Raquette', 'autres': 'Autres' }
      }
    },
    bike: {
      id: 'bike', name: 'Vélo', icon: '🚵',
      weatherIcon: '☀️',
      season: { from: { month: 5, day: 1 }, to: { month: 10, day: 31 } }, // 1 May to 31 October
      map: 'bike',
      trailKinds: ['bike'],
      reportMaps: ['bike-geo'],
      inspectionKinds: ['bike'],
      signPhotos: { required: true, max: 4 },   // same rule as ski
      staleKinds: ['bike'],
      features: { shelters: false, snowCondition: false, weather: false },   // weather: the Météo app, its public panel and the weather in reports are for the ski season only, for now (true brings them back)
      publicTitle: 'État des sentiers de vélo de montagne',
      infractions: {
        faults: {
          'acces-non-accredite': 'Utilise une piste sans droit d\'accès accrédité',
          'deterioration': 'Détériore les pistes / signalisation',
          'autres': 'Autre (voir commentaires)'
        },
        practices: { 'velo': 'Vélo', 'autres': 'Autres' }
      }
    }
  },
  defaultNetworks: ['ski'],

  // ===== TÂCHES (JOBS) =====
  // "Créer un job" in the details of a report (js/services/job-from-report.js). One switch per kind of report: false hides the button AND the
  // list of the tasks created from it, for everybody. Even when true, only an administrator or a user with the Jobs permission sees it.
  jobs: {
    createFrom: { inspections: true, signalisations: true },
    // In the Entretien report: the open tasks of the place and the link of a travail to a task (false = none of it, the report works as before)
    entretien: true,
    // A job still open (à faire / en cours) after this many days is "old": an orange number on the Jobs tile of the portal, an orange line in the lists
    oldDays: 14
  },

  // The earliest season the admin Statistiques tab's season navigator can go back to, for every
  // activity (winter 2025-2026: when the app went live - nothing meaningful exists before it).
  // A season (see pages/inspection-admin.html and each network's season above) is
  // reachable only if it STARTS on or after this date; "Previous" disables itself once going back
  // one more season would start earlier than this.
  earliestSeasonStart: { year: 2025, month: 9, day: 1 },

  // ===== TRAILS =====
  // trails/{id}: name, number (optional, shown on the map markers), kind, network, difficulty,
  // length (km, optional, information only), status ('open' | 'closed'), coordinates
  // ({left, top}: pixels on the map of its kind), sector (id of a sector: the area the infraction and
  // signalisation forms list it under; set by a system admin), archived (true = hidden: no longer part of the
  // network, kept for the history). Uphill and downhill are separate records even when they
  // follow the same path: they have their own number, status and difficulty.
  // A trail saved before `kind` existed is uphill (bike network: bike); one saved with the
  // old difficulty easy / medium / hard is green / blue / black (see js/services/trail-service.js).
  // idPrefix: new trails are numbered trail_12, run_1, bike_3...
  // map: the map (in maps above) the trails of this kind are placed on (status markers, open/closed).
  // geoMap: the map (GPS-calibrated) this kind's photo locations (inspection dashboard/history) are
  // placed on, when different from `map`. Falls back to `map` when absent (see TrailService.geoMapIdOf).
  // issues: the checklist offered by the inspection form's "Problèmes identifiés" section (an
  // inspector can also type a free-text "other" issue on top of it). No entry = no checklist
  // (lift: never inspected, see inspectionKinds).
  trailKinds: {
    uphill:   { label: 'Montée',   viewLabel: 'Randonnée alpine', idPrefix: 'trail', map: 'ski-rando-jour', geoMap: 'ski-geo',
      issues: SKI_ISSUES },
    downhill: { label: 'Descente', viewLabel: 'Ski alpin', idPrefix: 'run',   map: 'ski-downhill', geoMap: 'ski-downhill-geo',
      issues: SKI_ISSUES },
    bike:     { label: 'Vélo',     idPrefix: 'bike',  map: 'bike', geoMap: 'bike-geo',
      issues: ['Ornières / érosion importante', 'Arbres/branches tombés sur le sentier', 'Pont/passerelle endommagé', 'Obstacle technique endommagé (saut, module, virage relevé)', 'Signalisation manquante/endommagée', 'Boue excessive / sentier détrempé'] },
    // Lifts (Remontées mécaniques): listed so reports can be filed against them; no difficulty,
    // never inspected (see inspectionKinds)
    lift:     { label: 'Remontée', idPrefix: 'lift',  map: 'ski-downhill', geoMap: 'ski-downhill-geo', openModes: ['progressive'] }   // Fermé, Ouvert, Ouverture progressive
  },
  difficulties: {
    'green':        { label: 'Verte',        icon: '🟢' },
    'blue':         { label: 'Bleue',        icon: '🔵' },
    'black':        { label: 'Noire',        icon: '⚫' },
    'double-black': { label: 'Double noire', icon: '⚫⚫' }
  },
  // Sub-types, entered in Administration > Sentiers: a downhill trail is a Piste (default), a Sous-bois or a Parc à neige
  // (trails/{id}.trailType, + surfaceAcres); a lift is a Remontée (default) or a Tapis magique (trails/{id}.liftType).
  trailTypes: {
    piste:    { label: 'Piste', plainOpenLabel: 'Ouvert non damé' },   // plainOpenLabel: this type has the open states below
    sousbois: { label: 'Sous-bois' },                                  // the others are just Ouvert or Fermé
    parc:     { label: 'Parc à neige' }
  },
  liftTypes: {
    remontee: { label: 'Remontée' },
    tapis:    { label: 'Tapis magique' }
  },
  // What a PISTE can be once it is open (trails/{id}.openMode; none = "Ouvert non damé", see trailTypes.piste). Régis gère
  // and the public pages show 'progressive' in orange (not fully open yet: to be updated once it is). Sous-bois and
  // Parc à neige have no such state: an openMode they still carry is ignored. A LIFT can be 'progressive' (trailKinds.lift.openModes).
  openModes: {
    groomed:     { label: 'Ouvert damé' },
    progressive: { label: 'Ouverture progressive' }
  },
  // The activities that Régis gère can close TEMPORARILY, all at once, and reopen in one click (js/services/closure-service.js): the kinds of trail each one
  // covers, the activity (network) it belongs to and how the e-mail notices count what is in it. A copy of the ids and labels is kept in
  // functions/status-notices.js (tests/specs/closure-service.html compares the two).
  closureActivities: {
    alpin: { label: 'Ski alpin',        network: 'ski',  kinds: ['downhill', 'lift'], noun: 'pistes et remontées' },
    rando: { label: 'Ski de randonnée', network: 'ski',  kinds: ['uphill'],           noun: 'montées' },
    bike:  { label: 'Vélo',             network: 'bike', kinds: ['bike'],             noun: 'sentiers' }
  },
  // The INTERNAL technical codes of a lift stop (js/services/lift-service.js), in the order of the buttons; never public. The first one is
  // the normal state. ends: closes the incident. motor: ask which motor. bypass: 'optional' (dérivation or not) | 'always'.
  // timerMinutes: a countdown; again: the choice that restarts it. A new code is one line here.
  liftCodes: [
    { id: 'vert',   label: 'Vert',   color: '#97c459', ink: '#173404', ends: true },
    { id: 'jaune',  label: 'Jaune',  color: '#ffe066', ink: '#412402', timerMinutes: 15, again: 'Maintenu 15 min' },
    { id: 'bleu',   label: 'Bleu',   color: '#85b7eb', ink: '#042c53', motor: true, bypass: 'optional' },
    { id: 'mauve',  label: 'Mauve',  color: '#afa9ec', ink: '#26215c', motor: true, bypass: 'always' },
    { id: 'orange', label: 'Orange', color: '#f7a04b', ink: '#412402' },
    { id: 'rouge',  label: 'Rouge',  color: '#f09595', ink: '#501313', ends: true }
  ],
  liftMotors: { electrique: 'Moteur électrique', secours: 'Moteur de secours' },
  // The difficulties each kind of trail can have, easiest first
  difficultyScales: {
    uphill:   ['green', 'blue', 'black'],
    downhill: ['green', 'blue', 'black', 'double-black'],
    bike:     ['green', 'blue', 'black', 'double-black'],
    lift:     []
  },

  // ===== LABELS shared by the apps =====
  // trail status (what is open or closed) and inspection condition (what state it is in)
  labels: {
    trailStatus: {
      open:    { label: 'Ouvert',  icon: '🟢' },
      closed:  { label: 'Fermé',   icon: '🔴' },
      unknown: { label: 'Inconnu', icon: '❓' }
    },
    condition: {
      'good':          { label: 'Bon état',          icon: '✅' },
      'warning':       { label: 'Attention requise', icon: '⚠️' },
      'critical':      { label: 'État critique',     icon: '❌' },
      'not-inspected': { label: 'Non inspecté',      icon: '⚪' },
      'unknown':       { label: 'Inconnu',           icon: '❓' }
    }
  },

  // ===== NAVIGATION (rendered by js/core/layout.js) =====
  // One set per module, chosen with <body data-nav="...">. The current page is
  // <body data-page="...">. Paths are relative to the site root.
  // The header always shows the portal logo and name (BRANDING); title: 'Inspections' adds
  // "  -  Inspections" after the name (no title on the portal and profile pages).
  // admin: true = only shown to admins (unless it is the current page).
  // desktopIcons: false = the desktop bar shows labels only (mobile always has icons).
  // requires: 'shelters' = only shown when the current network has that feature.
  // mobileProfile: true = the mobile drawer lists "Mon profil" (only on portal-level pages;
  // in the apps it stays in the desktop user menu).
  nav: {
    portal: {
      mobileProfile: true,
      items: []
    },
    inspection: {
      title: 'Inspections',
      desktopIcons: false,
      items: [
        { id: 'inspection-dashboard', label: 'Tableau de bord', icon: '📊', href: 'pages/inspection-dashboard.html' },
        { id: 'inspection-trail-report', label: 'Rapport sentier', icon: '📝', href: 'pages/inspection-trail-report.html' },
        { id: 'inspection-shelter-report', label: 'Rapport abri', icon: '📝', href: 'pages/inspection-shelter-report.html', requires: 'shelters' },
        { id: 'inspection-history', label: 'Gestion', icon: '📋', href: 'pages/inspection-history.html' },
        { id: 'inspection-admin', label: 'Admin', icon: '⚙️', href: 'pages/inspection-admin.html', admin: true }
      ]
    },
    infraction: {
      title: 'Infractions',
      items: [
        { id: 'infraction-report', label: 'Rapport', icon: '📝', href: 'pages/infraction-report.html' },
        { id: 'infraction-admin', label: 'Gestion', icon: '📋', href: 'pages/infraction-admin.html', admin: true },
        { id: 'infraction-stats', label: 'Admin', icon: '⚙️', href: 'pages/infraction-stats.html', admin: true }
      ]
    },
    signalisation: {
      title: 'Signalisations',
      items: [
        { id: 'signalisation-resume', label: 'Tableau de bord', icon: '🗺️', href: 'pages/signalisation-resume.html' },
        { id: 'signalisation-report', label: 'Rapport', icon: '📝', href: 'pages/signalisation-report.html' },
        { id: 'signalisation-admin', label: 'Gestion', icon: '📋', href: 'pages/signalisation-admin.html' },   // read-only history for non-admins
        { id: 'signalisation-stats', label: 'Admin', icon: '⚙️', href: 'pages/signalisation-stats.html', admin: true }
      ]
    },
    maintenance: {
      title: 'Entretien',
      items: [
        { id: 'maintenance-report', label: 'Rapport', icon: '📝', href: 'pages/maintenance-report.html' },
        { id: 'maintenance-admin', label: 'Gestion', icon: '📋', href: 'pages/maintenance-admin.html' },   // read-only history for non-admins
        { id: 'maintenance-stats', label: 'Admin', icon: '⚙️', href: 'pages/maintenance-stats.html', admin: true }
      ]
    },
    meteo: {
      title: 'Remontées & Météo',
      items: [
        { id: 'meteo-report', label: 'Météo', icon: '🌡️', href: 'pages/meteo-report.html' },
        { id: 'meteo-lifts', label: 'Remontées', icon: '🚠', href: 'pages/meteo-lifts.html' },
        { id: 'meteo-message', label: 'Mot du jour', icon: '💬', href: 'pages/meteo-message.html' },   // history on the same page, no management page
        { id: 'meteo-stats', label: 'Admin Météo', icon: '⚙️', href: 'pages/meteo-stats.html', admin: true },
        { id: 'meteo-lift-log', label: 'Admin remontées', icon: '📋', href: 'pages/meteo-lift-log.html', admin: true }   // incidents and journal of the lifts, read only
        // no separate "Gestion": readings are listed, corrected (and deleted by the system admin) on the Météo page
      ]
    },
    regis: {
      title: 'Régis gère',
      items: [
        // Ski: two tabs of the same page (regis-manage.html, ?view=rando for the second): "Ski alpin" (descents and lifts) and "Randonnée" (uphill and pedestrian).
        // The bike activity has the one dashboard (labelWhen: the label used when the network has that feature).
        { id: 'regis-manage', label: 'Tableau de bord', labelWhen: { feature: 'regisTabs', label: 'Ski alpin' }, icon: '🏔️', href: 'pages/regis-manage.html' },
        { id: 'regis-rando', label: 'Randonnée', icon: '🥾', href: 'pages/regis-manage.html?view=rando', requires: 'regisTabs' },
        { id: 'regis-log', label: 'Gestion', icon: '📋', href: 'pages/regis-log.html' },   // the status log, read only
        { id: 'regis-at', label: 'À une date', icon: '🕒', href: 'pages/regis-at.html', admin: true }   // the mountain at any date and hour (administrators)
      ]
    },
    jobs: {
      title: 'Jobs',
      items: [
        { id: 'jobs', label: 'Liste', icon: '🛠️', href: 'pages/jobs.html', hideForAdmin: true },   // an administrator has everything in Admin (same list, plus priority, done, cancel, reopen)
        { id: 'jobs-admin', label: 'Admin', icon: '⚙️', href: 'pages/jobs-admin.html', admin: true }
      ]
    },
    support: {
      title: 'Support',
      items: []
    },
    admin: {
      title: 'Administration',
      mobileProfile: true,
      items: []
    },
    profile: {
      mobileProfile: true,
      items: []
    }
  }
};

// Freeze config to prevent accidental modification
Object.freeze(APP_CONFIG);
Object.freeze(APP_CONFIG.branding);
Object.freeze(APP_CONFIG.firebase);
Object.freeze(APP_CONFIG.nav);
Object.freeze(APP_CONFIG.maps);
Object.freeze(APP_CONFIG.networks);
Object.freeze(APP_CONFIG.defaultNetworks);
Object.freeze(APP_CONFIG.trailKinds);
Object.freeze(APP_CONFIG.trailTypes);
Object.freeze(APP_CONFIG.liftTypes);
Object.freeze(APP_CONFIG.openModes);
Object.freeze(APP_CONFIG.liftCodes);
Object.freeze(APP_CONFIG.liftMotors);
Object.freeze(APP_CONFIG.difficulties);
Object.freeze(APP_CONFIG.difficultyScales);
Object.freeze(APP_CONFIG.labels);

// ===== Apply the branding to the page (browser only) =====
// - <title>: "<name> - <page's own text>"; <meta name="description">: "<page's own text> - <name>"
//   (each skipped if the tag has data-no-brand, or already contains the name)
// - <link rel="icon" data-brand>: the logo image, or the emoji drawn as an icon
// - [data-brand-name] / [data-brand-tagline] / [data-brand-logo]: filled in (login page)
(function applyBranding() {
  if (typeof document === 'undefined') return;
  const brand = APP_CONFIG.branding;

  const title = document.querySelector('title');
  if (title && !title.hasAttribute('data-no-brand') && !title.textContent.includes(brand.name)) {
    title.textContent = `${brand.name} - ${title.textContent}`; // "Regis - Administration"
  }
  const description = document.querySelector('meta[name="description"]');
  if (description && !description.hasAttribute('data-no-brand') && !description.content.includes(brand.name)) {
    description.content = `${description.content} - ${brand.name}`;
  }

  document.querySelectorAll('link[rel="icon"][data-brand]').forEach(link => {
    link.href = brand.logoImage
      ? siteUrl(brand.logoImage)
      : 'data:image/svg+xml,' + encodeURIComponent(
          `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>${brand.logo}</text></svg>`);
  });

  const fill = () => {
    document.querySelectorAll('[data-brand-name]').forEach(el => { el.textContent = brand.name; });
    document.querySelectorAll('[data-brand-tagline]').forEach(el => { el.textContent = brand.tagline; });
    document.querySelectorAll('[data-brand-logo]').forEach(el => {
      el.textContent = '';
      if (brand.logoImage) {
        const image = document.createElement('img');
        image.src = siteUrl(brand.logoImage);
        image.alt = brand.name;
        el.appendChild(image);
      } else {
        el.textContent = brand.logo;
      }
    });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fill); else fill();
})();

// ===== Training site banner (browser only) =====
// On the training copy of the site (APP_CONFIG.training, see above) every page starts with a bar saying so,
// and the browser tab title starts with "FORMATION". Nothing happens on the real site.
function showTrainingBanner(force) {
  if (typeof document === 'undefined' || !(force || APP_CONFIG.training)) return;
  const add = () => {
    if (document.getElementById('training-banner')) return;
    const bar = document.createElement('div');
    bar.id = 'training-banner';
    bar.setAttribute('role', 'status');
    bar.style.cssText = 'flex-shrink:0;padding:6px 12px;background:#b45309;color:#fff;text-align:center;font:600 14px/1.3 system-ui,sans-serif;position:relative;z-index:9999';
    bar.textContent = 'MODE FORMATION – données fictives, effacées après la session. Ceci n’est pas le vrai site.';
    document.body.prepend(bar);
    const title = document.querySelector('title');
    if (title && !/^FORMATION/.test(title.textContent)) title.textContent = 'FORMATION - ' + title.textContent;
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add); else add();
}
showTrainingBanner();

// Export for use
if (typeof module !== 'undefined' && module.exports) {
  module.exports = APP_CONFIG;
}
