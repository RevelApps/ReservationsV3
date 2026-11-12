/* =====================================================================================================================
   Guestit Reservations — access environment (host layer)

   Three layers live on this page:
     #auth  the passwordless sign-in module (guestit-login.js) — reused as it is, nothing redesigned
     #onb   this file: the entry screen and the prospect sign-up, drawn with the module's own classes
     #app   the reservation back-office behind the gate

   The sign-up ends in the module's own challenge (request -> verify), so a new restaurant lands in exactly the same
   session, audit and step-up machinery as an existing user. There is no second sign-in path and no password anywhere.
   The server, the mailbox and the directory are the simulation from the module; production = SERVER_CONTRACT.md.
   ===================================================================================================================== */
(function () {
  'use strict';
  var GL = window.GuestitLogin;

  /* ---- strings ------------------------------------------------------------------------------------------------- */
  var L = {
    nl: {
      entryK: 'Guestit Reserveringen', entryH: 'Elke reservering, elke vestiging. Eén plek.',
      entryP: 'Tafels, gasten en diensten — overal tegelijk kloppend.',
      chipNoPw: 'Geen wachtwoorden', chipCode: 'Eén code', chipTrial: '30 dagen proberen',
      entryTitle: 'Welkom bij Guestit', entryLead: 'Log in op je reserveringen, of meld je restaurant aan en probeer het dertig dagen gratis.',
      doorInNm: 'Inloggen', doorInSb: 'Je hebt al een account — we sturen je een code, geen wachtwoord.',
      doorUpNm: 'Restaurant aanmelden', doorUpSb: 'Nieuw hier · dertig dagen gratis, geen creditcard.',
      entryFoot: 'Dit is een demo-omgeving. De server, de e-mail en de gebruikers draaien in deze pagina.',
      stepOf: 'Stap {n} van {t}',
      bizH: 'Over je restaurant', bizP: 'We hebben alleen de naam nodig die je gasten zien, en waar je zit.',
      bizName: 'Naam van het restaurant', bizNamePh: 'Bijvoorbeeld Tatsu Haarlem',
      bizCity: 'Plaats', bizCityPh: 'Haarlem',
      bizNote: 'Heb je meer vestigingen? Die voeg je straks toe — je hoeft niet opnieuw te beginnen.',
      bizK: 'Aanmelden', bizOvH: 'In één avond ingericht.', bizOvP: 'Je tafels, je diensten, je gasten. Daarna neemt het systeem het over.',
      youH: 'En jij bent?', youP: 'Jij wordt de eigenaar van dit account. Collega’s nodig je later uit.',
      youName: 'Je naam', youNamePh: 'Voor- en achternaam',
      youMail: 'E-mailadres', youMailPh: 'naam@restaurant.nl',
      youNote: 'Hierop krijg je je inlogcodes. We maken geen wachtwoord aan — dat valt ook niet te stelen.',
      youK: 'Je account', youOvH: 'Nooit meer een wachtwoord.', youOvP: 'Eén adres, één code. Niets om te vergeten of te delen.',
      codeH: 'Check je e-mail', codeP: 'We stuurden een code van 6 cijfers naar {masked}. Je kunt ook op de knop in die e-mail klikken.',
      codeK: 'Bevestigen', codeOvH: 'Eén code. Geen wachtwoord.', codeOvP: 'Open de e-mail op je telefoon of computer en typ de code hier over.',
      otpLabel: 'Bevestigingscode van 6 cijfers', digit: 'Cijfer {i} van 6',
      expiresIn: 'Code verloopt over', resend: 'Opnieuw sturen', resendIn: 'Opnieuw sturen over {s}',
      verify: 'Bevestigen', verifying: 'Bezig…', newCode: 'Nieuwe code gestuurd.',
      errAll6: 'Vul alle zes de cijfers in', errWrongN: 'Deze code klopt niet — nog {n} pogingen',
      errLocked: 'Te veel pogingen. Vraag een nieuwe code aan.', askNew: 'Nieuwe code aanvragen',
      roomH: 'Je zaal, grof geschetst', roomP: 'Twee getallen zijn genoeg om te beginnen. Je plattegrond teken je later precies.',
      roomTables: 'Aantal tafels', roomSeats: 'Plaatsen in totaal', roomSkip: 'Later doen',
      roomK: 'Je zaal', roomOvH: 'Capaciteit is geen gok.', roomOvP: 'Het systeem rekent met tafels, zittijd en aankomsten — niet met een onderbuikgevoel.',
      doneH: 'Klaar. Je reserveringen staan open.', doneP: 'Je proefperiode loopt dertig dagen. Alles wat je nu instelt, blijft staan.',
      doneK: 'Welkom', doneOvH: 'Welkom bij Guestit, {name}.', doneOvP: 'We openen je werkplek…',
      sumRest: 'Restaurant', sumCity: 'Plaats', sumYou: 'Eigenaar', sumMail: 'E-mail', sumRoom: 'Zaal',
      sumRoomV: '{t} tafels · {s} plaatsen', sumTrial: 'Proefperiode', sumTrialV: '30 dagen, tot {d}',
      open: 'Open je reserveringen', next: 'Verder', back: 'Terug',
      errName: 'Vul de naam van je restaurant in', errCity: 'Vul je plaats in',
      errYourName: 'Vul je naam in', errMailEmpty: 'Vul je e-mailadres in', errMailBad: 'Dit lijkt geen geldig e-mailadres',
      errMailTaken: 'Dit adres heeft al een account. Log in met je e-mail — we sturen je een code.',
      toLogin: 'Naar inloggen',
      mailSim: 'Simulatie', mailBox: 'Demo-mailbox', mailFrom: 'Van', mailSubjUp: 'Bevestig je e-mailadres',
      mailHiUp: 'Hoi {name}, dit is je bevestigingscode:', mailBtnUp: 'E-mailadres bevestigen',
      mailFill: 'Code invullen', mailSmallUp: 'De code is 10 minuten geldig, de knop 15. Beide werken één keer.<br><b>Deel deze code nooit.</b>',
      foot: 'Inloggen zonder wachtwoord · Beveiligd met eenmalige codes',
      appHello: 'Goedemorgen', appHello2: 'Goedemiddag', appHello3: 'Goedenavond',
      appSub: 'Dit is je reserveringssysteem. De toegang hierboven is wat dit pakket toevoegt.',
      appTrial: 'nog {n} dagen. Daarna kies je een abonnement; je data blijft staan.',
      appPlan: 'Abonnement bekijken', appSetUp: 'Instellen', appNotHere: 'Dit zit niet in deze demo.',
      appToday: 'Vandaag', appTodayP: 'De reserveringen van vandaag in deze vestiging.',
      appTime: 'Tijd', appGuest: 'Gast', appPax: 'Gasten', appTable: 'Tafel', appStatus: 'Status',
      appEmpty: 'Nog geen reserveringen. Zodra je boekingswidget online staat, komen ze hier binnen.',
      appSetup: 'Aan de slag', appSetupP: 'Drie stappen en je neemt online reserveringen aan.',
      appS1: 'Tafels en zones', appS1s: 'Zet je zaal op de plattegrond.',
      appS2: 'Openingstijden', appS2s: 'Wanneer kunnen gasten boeken?',
      appS3: 'Boekingswidget', appS3s: 'Zet de knop op je eigen site.',
      appSens: 'Gevoelige actie (step-up)', appSensP: 'Een actie die om een verse code vraagt — bijvoorbeeld een export van persoonsgegevens.',
      appExport: 'Gastgegevens exporteren', appExported: 'Export gestart · {t}',
      appSessions: 'Actieve sessies', appOut: 'Uitloggen', appSeats: 'plaatsen', appTables: 'tafels',
      appCap: 'Capaciteit', appCapP: 'Waar het systeem mee rekent zolang je plattegrond nog niet af is.',
      reset: 'Demo resetten', resetOk: 'Demo-omgeving teruggezet.',
      resetAsk: 'Alle demo-accounts, vestigingen en sessies wissen?',
      allLocs: 'Alle vestigingen', locSub: 'Vestiging', locsSub: '{n} locaties',
      signedOut: 'Je bent uitgelogd.'
    },
    en: {
      entryK: 'Guestit Reservations', entryH: 'Every reservation, every location. One place.',
      entryP: 'Tables, guests and services — right everywhere at once.',
      chipNoPw: 'No passwords', chipCode: 'One code', chipTrial: '30-day trial',
      entryTitle: 'Welcome to Guestit', entryLead: 'Sign in to your reservations, or register your restaurant and try it free for thirty days.',
      doorInNm: 'Sign in', doorInSb: 'You already have an account — we send you a code, not a password.',
      doorUpNm: 'Register a restaurant', doorUpSb: 'New here · thirty days free, no credit card.',
      entryFoot: 'This is a demo environment. The server, the e-mail and the users all run inside this page.',
      stepOf: 'Step {n} of {t}',
      bizH: 'About your restaurant', bizP: 'We only need the name your guests see, and where you are.',
      bizName: 'Restaurant name', bizNamePh: 'For example Tatsu Haarlem',
      bizCity: 'Town or city', bizCityPh: 'Haarlem',
      bizNote: 'More than one location? You add those later — you never start over.',
      bizK: 'Registration', bizOvH: 'Set up in one evening.', bizOvP: 'Your tables, your services, your guests. After that the system takes over.',
      youH: 'And you are?', youP: 'You become the owner of this account. Colleagues get invited later.',
      youName: 'Your name', youNamePh: 'First and last name',
      youMail: 'E-mail address', youMailPh: 'name@restaurant.com',
      youNote: 'This is where your sign-in codes arrive. We create no password — so there is none to steal.',
      youK: 'Your account', youOvH: 'Never a password again.', youOvP: 'One address, one code. Nothing to forget or to share.',
      codeH: 'Check your e-mail', codeP: 'We sent a 6-digit code to {masked}. You can also click the button in that e-mail.',
      codeK: 'Confirm', codeOvH: 'One code. No password.', codeOvP: 'Open the e-mail on your phone or computer and type the code here.',
      otpLabel: '6-digit confirmation code', digit: 'Digit {i} of 6',
      expiresIn: 'Code expires in', resend: 'Send again', resendIn: 'Send again in {s}',
      verify: 'Confirm', verifying: 'Working…', newCode: 'New code sent.',
      errAll6: 'Fill in all six digits', errWrongN: 'This code is not right — {n} attempts left',
      errLocked: 'Too many attempts. Request a new code.', askNew: 'Request a new code',
      roomH: 'Your room, roughly', roomP: 'Two numbers are enough to start. You draw the exact floor plan later.',
      roomTables: 'Number of tables', roomSeats: 'Seats in total', roomSkip: 'Do this later',
      roomK: 'Your room', roomOvH: 'Capacity is not a guess.', roomOvP: 'The system works with tables, sitting time and arrivals — not with a hunch.',
      doneH: 'Done. Your reservations are open.', doneP: 'Your trial runs for thirty days. Everything you set up now stays.',
      doneK: 'Welcome', doneOvH: 'Welcome to Guestit, {name}.', doneOvP: 'Opening your workspace…',
      sumRest: 'Restaurant', sumCity: 'Town', sumYou: 'Owner', sumMail: 'E-mail', sumRoom: 'Room',
      sumRoomV: '{t} tables · {s} seats', sumTrial: 'Trial', sumTrialV: '30 days, until {d}',
      open: 'Open your reservations', next: 'Continue', back: 'Back',
      errName: 'Fill in your restaurant name', errCity: 'Fill in your town',
      errYourName: 'Fill in your name', errMailEmpty: 'Fill in your e-mail address', errMailBad: 'This does not look like a valid e-mail address',
      errMailTaken: 'This address already has an account. Sign in with your e-mail — we send you a code.',
      toLogin: 'Go to sign-in',
      mailSim: 'Simulation', mailBox: 'Demo mailbox', mailFrom: 'From', mailSubjUp: 'Confirm your e-mail address',
      mailHiUp: 'Hi {name}, this is your confirmation code:', mailBtnUp: 'Confirm e-mail address',
      mailFill: 'Fill in the code', mailSmallUp: 'The code is valid for 10 minutes, the button for 15. Both work once.<br><b>Never share this code.</b>',
      foot: 'Passwordless sign-in · Protected with one-time codes',
      appHello: 'Good morning', appHello2: 'Good afternoon', appHello3: 'Good evening',
      appSub: 'This is your reservation system. The access above is what this package adds.',
      appTrial: '{n} days left. After that you pick a plan; your data stays.',
      appPlan: 'See plans', appSetUp: 'Set up', appNotHere: 'This is not part of this demo.',
      appToday: 'Today', appTodayP: 'Today’s reservations in this location.',
      appTime: 'Time', appGuest: 'Guest', appPax: 'Guests', appTable: 'Table', appStatus: 'Status',
      appEmpty: 'No reservations yet. As soon as your booking widget is live they arrive here.',
      appSetup: 'Getting started', appSetupP: 'Three steps and you take online reservations.',
      appS1: 'Tables and zones', appS1s: 'Lay out your room on the floor plan.',
      appS2: 'Opening hours', appS2s: 'When can guests book?',
      appS3: 'Booking widget', appS3s: 'Put the button on your own site.',
      appSens: 'Sensitive action (step-up)', appSensP: 'An action that asks for a fresh code — for example an export of personal data.',
      appExport: 'Export guest data', appExported: 'Export started · {t}',
      appSessions: 'Active sessions', appOut: 'Sign out', appSeats: 'seats', appTables: 'tables',
      appCap: 'Capacity', appCapP: 'What the system works with while your floor plan is not finished.',
      reset: 'Reset demo', resetOk: 'Demo environment reset.',
      resetAsk: 'Erase all demo accounts, locations and sessions?',
      allLocs: 'All locations', locSub: 'Location', locsSub: '{n} locations',
      signedOut: 'You are signed out.'
    }
  };
  var LANG = 'nl';
  try { LANG = localStorage.getItem('gr_lang') || 'nl'; } catch (e) {}
  if (LANG !== 'en') LANG = 'nl';
  function T(k, v) {
    var s = L[LANG][k] !== undefined ? L[LANG][k] : L.nl[k];
    return String(s).replace(/\{(\w+)\}/g, function (m, n) { return v && v[n] !== undefined ? v[n] : m; });
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---- demo database (the host's own data, not the module's) ----------------------------------------------------- */
  /* Netlify-versie: de demo-accounts zijn de medewerkers uit het reserveringsprototype
     (Tatsu Haarlem 1), zodat rol en rechten na het inloggen kloppen. Iris Kramer staat
     in het prototype op inactief en kan daarom niet inloggen. */
  var DB_KEY = 'gr_demo_v3';
  function seed() {
    return {
      users: [
        { uid: 'u-marco', email: 'marco@tatsu.nl', name: 'Marco de Vries', role: 'eigenaar', locs: ['tatsu-haarlem-1'], owner: true },
        { uid: 'u-sanne', email: 'sanne@tatsu.nl', name: 'Sanne Bakker', role: 'manager', locs: ['tatsu-haarlem-1'] },
        { uid: 'u-youssef', email: 'youssef@tatsu.nl', name: 'Youssef Amrani', role: 'gastvrouw', locs: ['tatsu-haarlem-1'] },
        { uid: 'u-ming', email: 'ming@tatsu.nl', name: 'Ming Hua Huang', role: 'bediening', locs: ['tatsu-haarlem-1'] }
      ],
      locs: {
        'tatsu-haarlem-1': { name: 'Tatsu Haarlem 1', city: 'Haarlem', tables: 30, seats: 126, demo: true }
      }
    };
  }
  function db() {
    try {
      var raw = localStorage.getItem(DB_KEY);
      if (raw) { var d = JSON.parse(raw); if (d && d.users && d.locs) return d; }
    } catch (e) {}
    var s = seed(); saveDb(s); return s;
  }
  function saveDb(d) { try { localStorage.setItem(DB_KEY, JSON.stringify(d)); } catch (e) {} return d; }

  /* de werkplek is in deze versie het reserveringsprototype zelf (reserveringen.html) */
  var RES = {};
  var APP_URL = 'reserveringen.html';
  function naarApp() { try { location.replace(APP_URL); } catch (e) { location.href = APP_URL; } }
  var STATUS = { bev: { nl: 'Bevestigd', en: 'Confirmed' }, aanv: { nl: 'Aanvraag', en: 'Request' } };

  /* ---- the login module's options -------------------------------------------------------------------------------- */
  function users() { return db().users; }
  function locName(id) { var l = db().locs[id]; return l ? l.name : id; }
  var OPTS = {
    mount: '#auth', app: '#app',
    brand: { name: 'Guestit', logo: null, wide: false, sender: 'inloggen@guestit.nl', poweredBy: 'powered by guestit.nl' },
    /* UserDirectory port: called with an address, and with no argument for the whole list (SERVER_CONTRACT.md) */
    directory: function (email) {
      if (email === undefined) return users();
      var e = String(email).toLowerCase();
      return users().filter(function (u) { return u.email.toLowerCase() === e; })[0] || null;
    },
    userById: function (uid) { return users().filter(function (u) { return u.uid === uid; })[0] || null; },
    scopes: function (u) {
      var ls = (u.locs || []).slice();
      var list = ls.map(function (id) { return { id: id, name: locName(id), sub: T('locSub'), ic: 'loc' }; });
      if (ls.length > 1) list.unshift({ id: 'all', name: T('allLocs'), sub: T('locsSub', { n: ls.length }), ic: 'org' });
      return list;
    },
    demo: true,
    lang: LANG,
    onSignedIn: function () { hideOnb(); naarApp(); },
    onSignedOut: function () { appHidden(); OB.view = 'entry'; mountOnb(); },
    onAudit: function (e) { try { console.debug('[audit]', e.type, e.detail || ''); } catch (x) {} }
  };

  /* ---- onboarding state ------------------------------------------------------------------------------------------ */
  var OB = { view: 'entry', biz: { name: '', city: '' }, you: { name: '', email: '' },
             tables: 12, seats: 48, chId: null, masked: '', err: '', busy: false, locked: false,
             sentAt: 0, timer: null, mailMin: false, newUid: null, newLoc: null };
  var STEPS = ['biz', 'you', 'code', 'room'];

  var IC = {
    arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
    key: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="12" r="4"/><path d="M12 12h9m-3 0v4m-3-4v3"/></svg>',
    spark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18"/></svg>',
    shop: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h16l-1 11H5z"/><path d="M8 9V6a4 4 0 0 1 8 0v3"/></svg>',
    user: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>',
    mail: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 8 6 8-6"/></svg>',
    seat: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="10" width="18" height="7" rx="2"/><path d="M6 10V7a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v3M6 17v3M18 17v3"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 13 4.5 4.5L19 7"/></svg>',
    min: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12"/></svg>'
  };

  /* ---- shell ------------------------------------------------------------------------------------------------------ */
  function scene() {
    var s = document.querySelector('#auth .au-scene');
    return s ? s.outerHTML : '';
  }
  function over(k, h, p, chips) {
    var c = (chips || []).map(function (t) { return '<span class="au-chip">' + IC.check + esc(t) + '</span>'; }).join('');
    return '<div class="au-ov-copy"><div class="au-ov-k">' + esc(k) + '</div><h2 class="au-ov-h">' + esc(h) +
      '</h2><p class="au-ov-p">' + esc(p) + '</p>' + (c ? '<div class="au-chips">' + c + '</div>' : '') + '</div>';
  }
  function shell(inner, ov) {
    return '<div class="au" data-side="a" data-testid="onboarding">' +
      '<div class="au-bg" aria-hidden="true"><i class="au-ring r1"></i><i class="au-ring r2"></i>' +
      '<i class="au-dish d1"></i><i class="au-dish d2"></i></div>' +
      '<div class="au-card"><section class="au-pane au-pane-a">' + inner + '</section>' +
      '<section class="au-pane au-pane-b"></section>' +
      '<aside class="au-over" aria-hidden="true"><div class="au-over-in">' + scene() + ov + '</div></aside></div>' +
      '<div class="au-foot">' + esc(T('foot')) + '</div><div id="ob-mailslot"></div></div>';
  }
  function brandMark() {
    return '<div class="au-tenant"><span class="au-tl" aria-hidden="true"><span class="au-mono">G</span></span>' +
      '<b>Guestit</b></div>';
  }
  function progress() {
    var i = STEPS.indexOf(OB.view);
    if (i < 0) return '';
    var bars = STEPS.map(function (s, n) {
      return '<i class="' + (n < i ? 'done' : n === i ? 'on' : '') + '"></i>';
    }).join('');
    return '<div class="ob-stepn">' + esc(T('stepOf', { n: i + 1, t: STEPS.length })) + '</div>' +
      '<div class="ob-steps" aria-hidden="true">' + bars + '</div>';
  }
  function field(id, label, value, ph, type, extra) {
    return '<div class="ob-f"><label class="au-label" for="' + id + '">' + esc(label) + '</label>' +
      '<div class="au-field"><input id="' + id + '" type="' + (type || 'text') + '" value="' + esc(value) +
      '" placeholder="' + esc(ph) + '" ' + (extra || '') + '></div></div>';
  }
  function err() { return '<div class="au-err" role="alert">' + (OB.err || '') + '</div>'; }
  function cta(label, id) {
    return '<button class="au-btn' + (OB.busy ? ' busy' : '') + '" type="button" id="' + id + '"' +
      (OB.busy ? ' disabled aria-busy="true"' : '') + '><span>' + esc(OB.busy ? T('verifying') : label) + '</span>' +
      IC.arrow + '</button>';
  }
  function backBtn() { return '<button class="au-back" type="button" data-ob="back">' + IC.back + esc(T('back')) + '</button>'; }

  /* ---- views ------------------------------------------------------------------------------------------------------ */
  function viewEntry() {
    var ex = users().map(function (u) { return esc(u.email) + (u.role ? ' <span class="ob-rol">' + esc(u.role) + '</span>' : ''); }).join(' · ');
    var inner = '<div class="au-inner">' + brandMark() +
      '<h1 class="au-h1">' + esc(T('entryTitle')) + '</h1><p class="au-lead">' + esc(T('entryLead')) + '</p>' +
      '<div class="ob-doors">' +
      '<button type="button" class="ob-door primary" data-ob="login" data-testid="door-login">' +
      '<span class="ic">' + IC.key + '</span><span class="tx"><span class="nm">' + esc(T('doorInNm')) +
      '</span><span class="sb">' + esc(T('doorInSb')) + '</span></span><span class="go">' + IC.arrow + '</span></button>' +
      '<button type="button" class="ob-door" data-ob="signup" data-testid="door-signup">' +
      '<span class="ic">' + IC.spark + '</span><span class="tx"><span class="nm">' + esc(T('doorUpNm')) +
      '</span><span class="sb">' + esc(T('doorUpSb')) + '</span></span><span class="go">' + IC.arrow + '</span></button>' +
      '</div><p class="au-hint">' + esc(T('entryFoot')) + '<br>' + ex + '</p></div>';
    return shell(inner, over(T('entryK'), T('entryH'), T('entryP'),
      [T('chipNoPw'), T('chipCode'), T('chipTrial')]));
  }

  function viewBiz() {
    var inner = '<div class="au-inner">' + backBtn() + progress() +
      '<h1 class="au-h1">' + esc(T('bizH')) + '</h1><p class="au-lead">' + esc(T('bizP')) + '</p>' +
      '<form id="ob-form" novalidate>' +
      field('ob-bname', T('bizName'), OB.biz.name, T('bizNamePh'), 'text', 'autocomplete="organization" data-ob-in="bname"') +
      field('ob-bcity', T('bizCity'), OB.biz.city, T('bizCityPh'), 'text', 'autocomplete="address-level2" data-ob-in="bcity"') +
      err() + '<p class="ob-note">' + esc(T('bizNote')) + '</p>' +
      '<div class="ob-row">' + cta(T('next'), 'ob-next') + '</div></form></div>';
    return shell(inner, over(T('bizK'), T('bizOvH'), T('bizOvP'), []));
  }

  function viewYou() {
    var inner = '<div class="au-inner">' + backBtn() + progress() +
      '<h1 class="au-h1">' + esc(T('youH')) + '</h1><p class="au-lead">' + esc(T('youP')) + '</p>' +
      '<form id="ob-form" novalidate>' +
      field('ob-yname', T('youName'), OB.you.name, T('youNamePh'), 'text', 'autocomplete="name" data-ob-in="yname"') +
      field('ob-ymail', T('youMail'), OB.you.email, T('youMailPh'), 'email',
        'inputmode="email" autocomplete="email" autocapitalize="none" spellcheck="false" data-ob-in="ymail"') +
      err() + '<p class="ob-note">' + esc(T('youNote')) + '</p>' +
      '<div class="ob-row">' + cta(T('next'), 'ob-next') + '</div></form></div>';
    return shell(inner, over(T('youK'), T('youOvH'), T('youOvP'), []));
  }

  function viewCode() {
    var digits = [0, 1, 2, 3, 4, 5].map(function (i) {
      return (i === 3 ? '<span class="sep" aria-hidden="true"></span>' : '') +
        '<input class="au-d" data-i="' + i + '" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" ' +
        (i === 0 ? 'autocomplete="one-time-code"' : 'autocomplete="off"') +
        ' aria-label="' + esc(T('digit', { i: i + 1 })) + '"' + (OB.locked ? ' disabled' : '') + '>';
    }).join('');
    var inner = '<div class="au-inner">' + backBtn() + progress() +
      '<div class="au-mailicon" aria-hidden="true"><svg viewBox="0 0 34 34"><rect class="letter" x="8" y="6" width="18" height="16" rx="2"/>' +
      '<path class="env" d="M4 13v14a2 2 0 0 0 2 2h22a2 2 0 0 0 2-2V13"/><path class="env" d="m4 13 13 9 13-9"/></svg></div>' +
      '<h1 class="au-h1">' + esc(T('codeH')) + '</h1>' +
      '<p class="au-lead">' + T('codeP', { masked: '<b>' + esc(OB.masked) + '</b>' }) + '</p>' +
      '<form id="ob-form" novalidate><div class="au-otp" id="ob-otp" role="group" aria-labelledby="ob-otp-l">' +
      '<span class="au-sr" id="ob-otp-l">' + esc(T('otpLabel')) + '</span>' + digits + '</div>' + err() +
      '<div class="au-meta"><span id="ob-exp">' + (OB.locked ? '' : esc(T('expiresIn')) + ' <b>10:00</b>') + '</span>' +
      '<button type="button" class="au-link" id="ob-resend" disabled>' + esc(T('resend')) + '</button></div>' +
      '<div class="ob-row">' + cta(OB.locked ? T('askNew') : T('verify'), 'ob-verify') + '</div></form></div>';
    return shell(inner, over(T('codeK'), T('codeOvH'), T('codeOvP'),
      [L[LANG].chipCode, LANG === 'nl' ? '10 minuten' : '10 minutes', LANG === 'nl' ? '5 pogingen' : '5 attempts']));
  }

  function viewRoom() {
    var inner = '<div class="au-inner">' + progress() +
      '<h1 class="au-h1">' + esc(T('roomH')) + '</h1><p class="au-lead">' + esc(T('roomP')) + '</p>' +
      '<form id="ob-form" novalidate>' +
      '<div class="ob-grid">' +
      '<div class="ob-f"><label class="au-label">' + esc(T('roomTables')) + '</label><div class="ob-num">' +
      '<button type="button" data-ob="n" data-k="tables" data-d="-1" aria-label="−">−</button>' +
      '<span class="val" id="ob-tables">' + OB.tables + '</span>' +
      '<button type="button" data-ob="n" data-k="tables" data-d="1" aria-label="+">+</button></div></div>' +
      '<div class="ob-f"><label class="au-label">' + esc(T('roomSeats')) + '</label><div class="ob-num">' +
      '<button type="button" data-ob="n" data-k="seats" data-d="-4" aria-label="−">−</button>' +
      '<span class="val" id="ob-seats">' + OB.seats + '</span>' +
      '<button type="button" data-ob="n" data-k="seats" data-d="4" aria-label="+">+</button></div></div></div>' +
      '<div class="ob-row">' + cta(T('next'), 'ob-next') +
      '<button type="button" class="ob-ghost" data-ob="skip">' + esc(T('roomSkip')) + '</button></div></form></div>';
    return shell(inner, over(T('roomK'), T('roomOvH'), T('roomOvP'), []));
  }

  function viewDone() {
    var d = db(), loc = d.locs[OB.newLoc] || {}, u = OPTS.userById(OB.newUid) || {};
    var end = new Date(loc.trialEnds || Date.now());
    var ds = String(end.getDate()).padStart(2, '0') + '-' + String(end.getMonth() + 1).padStart(2, '0') + '-' + end.getFullYear();
    var rows = [[T('sumRest'), loc.name], [T('sumCity'), loc.city], [T('sumYou'), u.name], [T('sumMail'), u.email],
                [T('sumRoom'), T('sumRoomV', { t: loc.tables, s: loc.seats })],
                [T('sumTrial'), T('sumTrialV', { d: ds })]];
    var inner = '<div class="au-inner"><div class="ob-ok" aria-hidden="true">' + IC.check + '</div>' +
      '<h1 class="au-h1">' + esc(T('doneH')) + '</h1><p class="au-lead">' + esc(T('doneP')) + '</p>' +
      '<div class="ob-sum">' + rows.map(function (r) {
        return '<div><span>' + esc(r[0]) + '</span><b>' + esc(r[1] == null ? '—' : r[1]) + '</b></div>';
      }).join('') + '</div>' +
      '<button class="au-btn" type="button" id="ob-open"><span>' + esc(T('open')) + '</span>' + IC.arrow + '</button></div>';
    return shell(inner, over(T('doneK'), T('doneOvH', { name: String(u.name || '').split(' ')[0] }), T('doneOvP'), []));
  }

  /* ---- demo mailbox for the sign-up step -------------------------------------------------------------------------- */
  function mailHTML() {
    if (OB.view !== 'code') return '';
    var m = GL.mail && GL.mail[0];
    if (!m || m.none) return '';
    if (OB.mailMin) {
      return '<aside class="au-mail min" aria-label="' + esc(T('mailBox')) + '"><header><span class="pill sig">' +
        esc(T('mailSim')) + '</span>' + esc(T('mailBox')) +
        '<button type="button" aria-label="' + esc(T('mailBox')) + '" data-ob="mail-open">' + IC.mail + '</button></header></aside>';
    }
    return '<aside class="au-mail" aria-label="' + esc(T('mailBox')) + '" data-testid="ob-mailbox">' +
      '<header><span class="pill sig">' + esc(T('mailSim')) + '</span>' + esc(T('mailBox')) +
      '<button type="button" aria-label="−" data-ob="mail-min">' + IC.min + '</button></header><div class="bd">' +
      '<div class="from"><span>' + esc(T('mailFrom')) + ': Guestit &lt;' + esc(OPTS.brand.sender) + '&gt;</span></div>' +
      '<div class="subj">' + esc(T('mailSubjUp')) + '</div>' +
      '<div>' + esc(T('mailHiUp', { name: String(m.name || '').split(' ')[0] })) + '</div>' +
      '<div class="code" data-testid="ob-mail-code">' + m.code.slice(0, 3) + ' ' + m.code.slice(3) + '</div>' +
      '<button type="button" class="mbtn" data-ob="mail-link" data-token="' + esc(m.token) + '">' + esc(T('mailBtnUp')) + '</button> ' +
      '<button type="button" class="mbtn" style="background:var(--surface-0);color:var(--ink)" data-ob="mail-fill" data-code="' +
      esc(m.code) + '">' + esc(T('mailFill')) + '</button>' +
      '<div class="small">' + T('mailSmallUp') + '</div></div></aside>';
  }

  /* ---- render / mount --------------------------------------------------------------------------------------------- */
  function root() { return document.getElementById('onb'); }
  function render() {
    var r = root(); if (!r) return;
    var html = OB.view === 'entry' ? viewEntry() : OB.view === 'biz' ? viewBiz() : OB.view === 'you' ? viewYou() :
      OB.view === 'code' ? viewCode() : OB.view === 'room' ? viewRoom() : viewDone();
    r.innerHTML = html;
    var slot = document.getElementById('ob-mailslot');
    if (slot) slot.innerHTML = mailHTML();
    var au = r.querySelector('.au');
    if (au && OB.view === 'code' && !OB.mailMin && window.innerWidth >= 1400) au.classList.add('has-mail');
    focusFirst();
    tick();
  }
  function focusFirst() {
    var el = root().querySelector('#ob-otp .au-d:not([disabled])') || root().querySelector('.au-field input') ||
      root().querySelector('.ob-door');
    if (el) { try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); } }
  }
  function mountOnb() {
    document.body.classList.add('au-on');
    var a = document.getElementById('auth'); if (a) a.hidden = true;
    var r = root(); if (r) r.hidden = false;
    render();
  }
  function hideOnb() {
    var r = root(); if (r) { r.hidden = true; r.innerHTML = ''; }
    stopTick();
  }
  function showGate() {
    hideOnb();
    var a = document.getElementById('auth');
    if (a) { a.hidden = false; }
    if (GL.isGated && GL.isGated()) { try { GL._ui.mount(); } catch (e) {} }
  }

  /* ---- timer ------------------------------------------------------------------------------------------------------ */
  function stopTick() { if (OB.timer) { clearInterval(OB.timer); OB.timer = null; } }
  function tick() {
    stopTick();
    if (OB.view !== 'code' || OB.locked) return;
    var paint = function () {
      var left = Math.max(0, OB.sentAt + GL.cfg.codeTtl - GL.now());
      var exp = document.getElementById('ob-exp');
      if (exp) {
        var m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
        exp.innerHTML = esc(T('expiresIn')) + ' <b>' + m + ':' + String(s).padStart(2, '0') + '</b>';
      }
      var rs = document.getElementById('ob-resend');
      if (rs) {
        var wait = Math.max(0, OB.sentAt + GL.cfg.resendAfter - GL.now());
        rs.disabled = wait > 0;
        rs.textContent = wait > 0 ? T('resendIn', { s: '0:' + String(Math.ceil(wait / 1000)).padStart(2, '0') }) : T('resend');
      }
      if (left <= 0) stopTick();
    };
    paint();
    OB.timer = setInterval(paint, 1000);
  }

  /* ---- actions ---------------------------------------------------------------------------------------------------- */
  var EMAIL_RX = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[a-z]{2,}$/i;
  function go(view) { OB.err = ''; OB.view = view; render(); }

  function nextFromBiz() {
    OB.biz.name = String(OB.biz.name || '').trim();
    OB.biz.city = String(OB.biz.city || '').trim();
    if (OB.biz.name.length < 2) { OB.err = esc(T('errName')); return render(); }
    if (!OB.biz.city) { OB.err = esc(T('errCity')); return render(); }
    go('you');
  }

  function nextFromYou() {
    OB.you.name = String(OB.you.name || '').trim();
    OB.you.email = String(OB.you.email || '').trim().toLowerCase();
    if (OB.you.name.length < 2) { OB.err = esc(T('errYourName')); return render(); }
    if (!OB.you.email) { OB.err = esc(T('errMailEmpty')); return render(); }
    if (!EMAIL_RX.test(OB.you.email)) { OB.err = esc(T('errMailBad')); return render(); }
    if (OPTS.directory(OB.you.email)) {
      OB.err = esc(T('errMailTaken')) + ' <button type="button" class="au-link" data-ob="login">' + esc(T('toLogin')) + '</button>';
      return render();
    }
    createAccount();
    sendCode(false);
  }

  /* The account is created before the code is sent: the module only mails a known address (no enumeration). */
  function createAccount() {
    var d = db();
    var locId = 'loc_' + Math.random().toString(36).slice(2, 9);
    var uid = 'u_' + Math.random().toString(36).slice(2, 9);
    d.locs[locId] = {
      name: OB.biz.name, city: OB.biz.city, tables: 0, seats: 0,
      createdAt: Date.now(), trialEnds: Date.now() + 30 * 864e5, setup: { zones: false, hours: false, widget: false }
    };
    d.users.push({ uid: uid, email: OB.you.email, name: OB.you.name, locs: [locId], owner: true });
    saveDb(d);
    OB.newUid = uid; OB.newLoc = locId;
  }

  function sendCode(again) {
    OB.busy = true; render();
    var r = GL.server.request(OB.you.email, true);
    OB.busy = false;
    if (!r.ok) { OB.err = esc(r.why || ''); return render(); }
    OB.chId = r.challengeId; OB.masked = r.masked; OB.sentAt = GL.now(); OB.locked = false; OB.err = '';
    OB.mailMin = window.innerWidth < 1400;
    OB.view = 'code'; render();
    if (again) toast(T('newCode'));
  }

  function verify() {
    if (OB.locked) { return sendCode(true); }
    var code = digits();
    if (code.length !== 6) { OB.err = esc(T('errAll6')); return render(); }
    OB.busy = true; render(); fill(code);
    var r = GL.server.verify(OB.chId, code);
    OB.busy = false;
    if (!r.ok) {
      if (r.reason === 'locked') { OB.locked = true; OB.err = esc(T('errLocked')); }
      else if (r.reason === 'wrong') OB.err = esc(T('errWrongN', { n: r.left }));
      else OB.err = esc(r.why || '');
      render();
      var otp = document.getElementById('ob-otp');
      if (otp) { otp.classList.add('err', 'shake'); setTimeout(function () { otp.classList.remove('shake'); }, 430); }
      return;
    }
    go('room');
  }

  function digits() {
    return Array.prototype.map.call(root().querySelectorAll('#ob-otp .au-d'), function (i) {
      return (i.value || '').replace(/\D/g, '');
    }).join('');
  }
  function fill(code) {
    var ds = root().querySelectorAll('#ob-otp .au-d');
    for (var i = 0; i < ds.length; i++) {
      ds[i].value = code[i] || '';
      ds[i].classList.toggle('fill', !!code[i]);
    }
  }

  function saveRoom(skip) {
    var d = db(), loc = d.locs[OB.newLoc];
    if (loc) {
      loc.tables = skip ? 0 : OB.tables;
      loc.seats = skip ? 0 : OB.seats;
      if (!skip) loc.setup.zones = true;
      saveDb(d);
    }
    go('done');
  }

  function enter() {
    hideOnb();
    document.body.classList.remove('au-on');
    GL.init(OPTS);
  }

  /* demo-only controls; in the product none of these exist */
  function utilsHTML() {
    return '<button type="button" data-ap="lang">' + (LANG === 'nl' ? 'EN' : 'NL') + '</button>' +
      '<button type="button" data-ap="theme" aria-label="theme">\u25D0</button>' +
      '<button type="button" data-ap="reset">' + esc(T('reset')) + '</button>';
  }

  function toast(msg) {
    var el = document.querySelector('.gl-toast');
    if (!el) { el = document.createElement('div'); el.className = 'gl-toast'; document.body.appendChild(el); }
    el.textContent = msg; el.classList.add('show');
    setTimeout(function () { el.classList.remove('show'); }, 2600);
  }

  /* ---- events ----------------------------------------------------------------------------------------------------- */
  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-ob],#ob-next,#ob-verify,#ob-resend,#ob-open') : null;
    if (!t || !root() || root().hidden) {
      if (t && t.getAttribute && t.getAttribute('data-ob') === 'login') { showGate(); }
      return;
    }
    var act = t.getAttribute('data-ob') || t.id;
    if (act === 'login') return showGate();
    if (act === 'signup') { OB.view = 'biz'; return render(); }
    if (act === 'back') {
      if (OB.view === 'biz') return go('entry');
      if (OB.view === 'you') return go('biz');
      if (OB.view === 'code') return go('you');
      return go('entry');
    }
    if (act === 'ob-next') {
      if (OB.view === 'biz') return nextFromBiz();
      if (OB.view === 'you') return nextFromYou();
      if (OB.view === 'room') return saveRoom(false);
    }
    if (act === 'skip') return saveRoom(true);
    if (act === 'ob-verify') return verify();
    if (act === 'ob-resend') return sendCode(true);
    if (act === 'ob-open') return enter();
    if (act === 'n') {
      var k = t.getAttribute('data-k'), d = parseInt(t.getAttribute('data-d'), 10);
      OB[k] = Math.max(k === 'tables' ? 1 : 2, Math.min(k === 'tables' ? 120 : 600, OB[k] + d));
      var el = document.getElementById('ob-' + k); if (el) el.textContent = OB[k];
      return;
    }
    if (act === 'mail-min') { OB.mailMin = true; var s1 = document.getElementById('ob-mailslot'); if (s1) s1.innerHTML = mailHTML(); return; }
    if (act === 'mail-open') { OB.mailMin = false; var s2 = document.getElementById('ob-mailslot'); if (s2) s2.innerHTML = mailHTML(); return; }
    if (act === 'mail-fill') { fill(t.getAttribute('data-code')); return verify(); }
    if (act === 'mail-link') {
      var r = GL.server.confirmLink(t.getAttribute('data-token'));
      if (r && r.ok) return go('room');
      OB.err = esc((r && r.why) || ''); return render();
    }
  });

  document.addEventListener('input', function (e) {
    var r = root(); if (!r || r.hidden) return;
    var k = e.target.getAttribute && e.target.getAttribute('data-ob-in');
    if (k) {
      if (k === 'bname') OB.biz.name = e.target.value;
      if (k === 'bcity') OB.biz.city = e.target.value;
      if (k === 'yname') OB.you.name = e.target.value;
      if (k === 'ymail') OB.you.email = e.target.value;
      return;
    }
    if (e.target.classList && e.target.classList.contains('au-d')) {
      var v = (e.target.value || '').replace(/\D/g, '');
      if (v.length > 1) { fill((digits().slice(0, +e.target.getAttribute('data-i')) + v).slice(0, 6)); }
      else { e.target.value = v; e.target.classList.toggle('fill', !!v); }
      var otp = document.getElementById('ob-otp'); if (otp) otp.classList.remove('err');
      var i = +e.target.getAttribute('data-i');
      if (v && i < 5) {
        var nx = r.querySelector('#ob-otp .au-d[data-i="' + (i + 1) + '"]');
        if (nx) nx.focus();
      }
      if (digits().length === 6) setTimeout(verify, 90);
    }
  });

  document.addEventListener('keydown', function (e) {
    var r = root(); if (!r || r.hidden) return;
    if (e.target.classList && e.target.classList.contains('au-d')) {
      var i = +e.target.getAttribute('data-i');
      if (e.key === 'Backspace' && !e.target.value && i > 0) {
        var pv = r.querySelector('#ob-otp .au-d[data-i="' + (i - 1) + '"]');
        if (pv) { pv.focus(); pv.value = ''; pv.classList.remove('fill'); }
      }
      if (e.key === 'ArrowLeft' && i > 0) { var p2 = r.querySelector('#ob-otp .au-d[data-i="' + (i - 1) + '"]'); if (p2) p2.focus(); }
      if (e.key === 'ArrowRight' && i < 5) { var n2 = r.querySelector('#ob-otp .au-d[data-i="' + (i + 1) + '"]'); if (n2) n2.focus(); }
      return;
    }
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
      e.preventDefault();
      if (OB.view === 'biz') nextFromBiz(); else if (OB.view === 'you') nextFromYou();
    }
  });

  document.addEventListener('paste', function (e) {
    var r = root(); if (!r || r.hidden) return;
    if (!e.target.classList || !e.target.classList.contains('au-d')) return;
    var txt = ((e.clipboardData || window.clipboardData).getData('text') || '').replace(/\D/g, '').slice(0, 6);
    if (!txt) return;
    e.preventDefault(); fill(txt);
    if (txt.length === 6) setTimeout(verify, 60);
  });

  document.addEventListener('submit', function (e) {
    if (e.target && e.target.id === 'ob-form') {
      e.preventDefault();
      if (OB.view === 'biz') nextFromBiz();
      else if (OB.view === 'you') nextFromYou();
      else if (OB.view === 'code') verify();
      else if (OB.view === 'room') saveRoom(false);
    }
  });

  /* ---- the back-office behind the gate ---------------------------------------------------------------------------- */
  function appHidden() {
    var a = document.getElementById('app'); if (a) a.hidden = true;
    document.body.classList.remove('app-on');
  }

  /* The gate's demo mailbox is unmounted once you are signed in, so a step-up code would be invisible here.
     This renders the same mailbox for the step-up mail and clears it when the dialog closes. Demo only. */
  function stepUpMail() {
    var m = GL.mail && GL.mail[0];
    if (!m || !m.stepUp || GL.now() - m.at > 5000) return;
    var el = document.getElementById('ap-mailslot');
    if (!el) { el = document.createElement('div'); el.id = 'ap-mailslot'; document.body.appendChild(el); }
    el.innerHTML = '<aside class="au-mail" aria-label="' + esc(T('mailBox')) + '" data-testid="ap-mailbox">' +
      '<header><span class="pill sig">' + esc(T('mailSim')) + '</span>' + esc(T('mailBox')) + '</header><div class="bd">' +
      '<div class="from"><span>' + esc(T('mailFrom')) + ': Guestit &lt;' + esc(OPTS.brand.sender) + '&gt;</span></div>' +
      '<div class="subj">' + esc(T('appSens')) + '</div>' +
      '<div class="code" data-testid="ap-mail-code">' + m.code.slice(0, 3) + ' ' + m.code.slice(3) + '</div>' +
      '<div class="small">' + T('mailSmallUp') + '</div></div></aside>';
    var iv = setInterval(function () {
      if (!document.querySelector('.gl-overlay.show')) { clearInterval(iv); el.innerHTML = ''; }
    }, 300);
  }

  function showApp(ctx) {
    var u = ctx.user, scopeId = ctx.scopeId;
    var d = db();
    var ids = (u.locs || []);
    var active = scopeId && scopeId !== 'all' ? [scopeId] : ids;
    var loc = d.locs[active[0]] || {};
    var isNew = !!loc.trialEnds;
    var h = new Date().getHours();
    var hello = h < 12 ? T('appHello') : h < 18 ? T('appHello2') : T('appHello3');
    var rows = [];
    active.forEach(function (id) { (RES[id] || []).forEach(function (r) { rows.push(r.concat([id])); }); });
    rows.sort(function (a, b) { return a[0] < b[0] ? -1 : 1; });

    document.getElementById('ap-scope').textContent = scopeId === 'all' ? T('allLocs') : (d.locs[scopeId] || loc).name || '';
    document.getElementById('ap-who').textContent = u.name;
    document.getElementById('ap-sessions').textContent = T('appSessions');
    document.getElementById('ap-signout').textContent = T('appOut');

    var trial = '';
    if (isNew) {
      var left = Math.max(0, Math.ceil((loc.trialEnds - Date.now()) / 864e5));
      trial = '<div class="ap-trial"><b>' + esc(T('sumTrial')) + '</b><span class="sp">' +
        esc(T('appTrial', { n: left })) + '</span><button class="ap-btn" data-ap="plan">' + esc(T('appPlan')) + '</button></div>';
    }

    var list = rows.length
      ? '<table class="ap-list"><thead><tr><th>' + esc(T('appTime')) + '</th><th>' + esc(T('appGuest')) +
        '</th><th>' + esc(T('appPax')) + '</th><th>' + esc(T('appTable')) + '</th><th>' + esc(T('appStatus')) +
        '</th></tr></thead><tbody>' + rows.map(function (r) {
          return '<tr><td>' + esc(r[0]) + '</td><td class="nm">' + esc(r[1]) + '</td><td>' + r[2] + '</td><td>' +
            esc(r[3]) + '</td><td><span class="pill ' + (r[4] === 'bev' ? 'pos' : 'sig') + '">' +
            esc(STATUS[r[4]][LANG]) + '</span></td></tr>';
        }).join('') + '</tbody></table>'
      : '<p class="m">' + esc(T('appEmpty')) + '</p>';

    var st = loc.setup || { zones: !!loc.tables, hours: true, widget: true };
    var steps = [['zones', T('appS1'), T('appS1s')], ['hours', T('appS2'), T('appS2s')], ['widget', T('appS3'), T('appS3s')]];
    var checklist = '<ul class="ap-check">' + steps.map(function (s) {
      return '<li class="' + (st[s[0]] ? 'done' : '') + '"><span class="bx">' + IC.check + '</span>' +
        '<span class="tx"><b>' + esc(s[1]) + '</b><span>' + esc(s[2]) + '</span></span>' +
        (st[s[0]] ? '' : '<button class="ap-btn" data-ap="step" data-k="' + s[0] + '">' + esc(T('appSetUp')) + '</button>') + '</li>';
    }).join('') + '</ul>';

    var cap = (loc.tables || 0) + ' ' + T('appTables') + ' · ' + (loc.seats || 0) + ' ' + T('appSeats');

    document.getElementById('ap-body').innerHTML =
      '<h1 class="ap-hello">' + esc(hello) + ', ' + esc(String(u.name).split(' ')[0]) + '.</h1>' +
      '<p class="ap-sub">' + esc(T('appSub')) + '</p>' + trial +
      '<div class="ap-cards">' +
      '<div class="ap-card wide"><h2>' + esc(T('appToday')) + '</h2><p class="m">' + esc(T('appTodayP')) + '</p>' + list + '</div>' +
      (isNew ? '<div class="ap-card"><h2>' + esc(T('appSetup')) + '</h2><p class="m">' + esc(T('appSetupP')) + '</p>' + checklist + '</div>' : '') +
      '<div class="ap-card"><h2>' + esc(T('appCap')) + '</h2><p class="m">' + esc(T('appCapP')) + '</p>' +
      '<div class="ap-kpis"><div class="ap-kpi"><b>' + (loc.tables || 0) + '</b><span>' + esc(T('appTables')) + '</span></div>' +
      '<div class="ap-kpi"><b>' + (loc.seats || 0) + '</b><span>' + esc(T('appSeats')) + '</span></div></div></div>' +
      '<div class="ap-card"><h2>' + esc(T('appSens')) + '</h2><p class="m">' + esc(T('appSensP')) + '</p>' +
      '<button class="ap-btn primary" data-ap="export">' + esc(T('appExport')) + '</button> ' +
      '<span class="m" id="ap-exported"></span></div>' +
      '</div><div class="ap-demo">' + utilsHTML() + '</div>' +
      '<p class="ap-foot">' + esc(T('entryFoot')) + ' <code>' + esc(cap) + '</code></p>';

    var au = document.getElementById('ap-utils');
    if (au) au.innerHTML = utilsHTML();
    document.body.classList.remove('au-on');
    document.body.classList.add('app-on');
    var a = document.getElementById('app'); if (a) a.hidden = false;
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-ap]') : null;
    if (!t) return;
    var act = t.getAttribute('data-ap');
    if (act === 'export') {
      GL.stepUp(T('appExport'), function () {
        var el = document.getElementById('ap-exported');
        if (el) el.textContent = T('appExported', { t: new Date().toLocaleTimeString(LANG === 'nl' ? 'nl-NL' : 'en-GB') });
      });
      setTimeout(stepUpMail, 60);
    }
    if (act === 'plan') toast(T('appNotHere'));
    if (act === 'sessions') GL.sessionsSheet();
    if (act === 'signout') GL.signOut(false);
    if (act === 'step') {
      var u = GL.user(); if (!u) return;
      var d = db(), id = (u.locs || [])[0], loc = d.locs[id];
      if (loc && loc.setup) { loc.setup[t.getAttribute('data-k')] = true; saveDb(d); }
      showApp({ user: u, scopeId: GL.scopeId() });
    }
    if (act === 'lang') {
      LANG = LANG === 'nl' ? 'en' : 'nl';
      try { localStorage.setItem('gr_lang', LANG); } catch (x) {}
      location.reload();
    }
    if (act === 'theme') {
      var cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', cur);
      try { localStorage.setItem('gr_theme', cur); } catch (x) {}
    }
    if (act === 'reset') {
      if (!window.confirm(T('resetAsk'))) return;
      try { localStorage.removeItem(DB_KEY); localStorage.removeItem('gl_auth'); localStorage.removeItem('gl_auth_c'); } catch (x) {}
      try { sessionStorage.removeItem('gl_auth_c'); } catch (x) {}
      location.reload();
    }
  });

  /* ---- boot -------------------------------------------------------------------------------------------------------- */
  function boot() {
    try {
      var th = localStorage.getItem('gr_theme');
      if (th) document.documentElement.setAttribute('data-theme', th);
    } catch (e) {}
    db();
    var utils = document.getElementById('ob-utils');
    if (utils) utils.innerHTML = utilsHTML();
    var r = GL.init(OPTS);
    var t = new URLSearchParams(location.search).get('t');
    if (t) {
      history.replaceState(null, '', location.pathname);
      hideOnb();
      var a = document.getElementById('auth'); if (a) a.hidden = false;
      GL.openLink(t);
      return;
    }
    if (r && r.gated) mountOnb();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.GuestitAccess = { state: OB, db: db, options: OPTS, render: render, go: go, showGate: showGate, mountOnb: mountOnb };
})();
