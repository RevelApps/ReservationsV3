/* ============================================================
   TOEGANGSPOORT — alleen in de Netlify-versie
   Het reserveringsprototype opent pas met een geldige sessie van
   Guestit-login (dezelfde module en dezelfde gesimuleerde server
   als de aanmeld- en inlogpagina). Zonder sessie: terug naar de deur.
   Na het inloggen werk je als de ingelogde medewerker, met diens rol
   en rechten uit het prototype; een nieuw aangemeld restaurant wordt
   eigenaar van de werkplek, met de voorbeeldavond als demodata.
   ============================================================ */
(function () {
  var DEUR = 'index.html';
  var DB_KEY = 'gr_demo_v3';
  var GL = window.GuestitLogin;
  function naarDeur() { try { location.replace(DEUR); } catch (e) { location.href = DEUR; } }
  function db() {
    try { var d = JSON.parse(localStorage.getItem(DB_KEY) || 'null'); if (d && d.users && d.locs) return d; } catch (e) {}
    return null;
  }
  var d = db();

  /* publieke reserveringspagina (FEAT-009): geen inlog, alleen de widget van die ene vestiging */
  if (typeof S !== 'undefined' && S.publiek) {
    if (d) Object.keys(d.locs).forEach(function (id) {
      var l = d.locs[id];
      if (l && l.slug === S.publiek.slug) {
        S.venue.name = l.name || S.venue.name; S.location.naam = S.venue.name; S.google.locatieId = id;
        if (l.city) S.venue.city = l.city;
        S.google.slug = l.slug; S.publiek.onbekend = false;
      }
    });
    document.body.classList.add('gr-toegang');   // zonder deze klasse houdt de site de pagina verborgen
    render();
    return;
  }

  if (!GL || !d) { naarDeur(); return; }
  var users = function () { return d.users; };
  var OPTS = {
    mount: '#gl-poort', app: null, demo: true, lang: 'nl',
    brand: { name: 'Guestit', sender: 'inloggen@guestit.nl', poweredBy: 'powered by guestit.nl' },
    directory: function (email) {
      if (email === undefined) return users();
      var e = String(email).toLowerCase();
      return users().filter(function (u) { return u.email.toLowerCase() === e; })[0] || null;
    },
    userById: function (uid) { return users().filter(function (u) { return u.uid === uid; })[0] || null; },
    scopes: function (u) {
      return (u.locs || []).map(function (id) { var l = d.locs[id] || {}; return { id: id, name: l.name || id, sub: 'Vestiging', ic: 'loc' }; });
    },
    onSignedIn: function () {},
    onSignedOut: function () { naarDeur(); }
  };
  var r = GL.init(OPTS);
  if (!r || !r.resumed) { naarDeur(); return; }

  var u = GL.user() || {};
  var loc = d.locs[GL.scopeId()] || d.locs[(u.locs || [])[0]] || {};
  var nieuw = !!loc.trialEnds;

  /* vestiging */
  if (loc.name) { S.venue.name = loc.name; S.location.naam = loc.name; }
  if (loc.city) S.venue.city = loc.city;

  /* een vaste, unieke reserveringslink per vestiging (FEAT-009); de demozaak houdt de hare */
  var locId = GL.scopeId() || (u.locs || [])[0];
  if (d.locs[locId]) {
    if (!d.locs[locId].slug) {
      var basis = nieuw ? gSlugVan(loc.name) : S.google.slug, slug = basis, n = 2;
      var bezet = function (x) { return Object.keys(d.locs).some(function (id) { return id !== locId && d.locs[id].slug === x; }); };
      while (bezet(slug)) slug = basis + '-' + (n++);
      d.locs[locId].slug = slug;
      try { localStorage.setItem(DB_KEY, JSON.stringify(d)); } catch (x) {}
    }
    S.google.slug = d.locs[locId].slug;
    S.google.locatieId = locId;   /* S.location.id blijft: de demodata hoort daarbij */
    S.google.locatie.naam = S.venue.name;
    if (nieuw) { S.google.locatie.adres = ''; S.google.locatie.plaats = loc.city || ''; S.google.locatie.tel = ''; }
  }

  /* medewerker: op e-mailadres; wie niet in de lijst staat, wordt eigenaar */
  var mail = String(u.email || '').toLowerCase();
  var e = S.staff.filter(function (x) { return String(x.mail).toLowerCase() === mail; })[0];
  if (!e) {
    e = S.staff[0];
    var delen = String(u.name || '').trim().split(/\s+/);
    e.first = delen.shift() || e.first; e.last = delen.join(' '); e.mail = u.email; e.role = 'eigenaar'; e.perms = null; e.on = true;
  }
  S.meId = e.id;
  S.user = { name: (e.first + ' ' + e.last).trim(), role: e.role[0].toUpperCase() + e.role.slice(1) };

  var badge = '';
  if (nieuw) {
    var dagen = Math.max(0, Math.ceil((loc.trialEnds - GL.now()) / 864e5));
    badge = 'Proefperiode · nog ' + dagen + (dagen === 1 ? ' dag' : ' dagen');
  }
  window.GR_ACCOUNT = {
    email: u.email, badge: badge,
    sessies: function () { render(); try { GL.sessionsSheet(); } catch (x) { console.error(x); } },
    uitloggen: function () { GL.signOut(false); }
  };

  /* Guestit Kassa (FEAT-008): in de demozaak staat de koppeling aan;
     een nieuw restaurant begint zelfstandig en zet haar zelf aan bij Integraties */
  if (!nieuw) (S.intg || []).forEach(function (i) { if (i.id === 'i5') i.on = true; });

  /* waar je binnenkomt: een nieuw restaurant bij Aan de slag, de rest bij Reserveringen */
  S.nav = nieuw && canNav('setup') ? 'setup' : (canNav('res') ? 'res' : 'dash');
  if (S.nav === 'res') S.resView = isMobiel() ? 'list' : 'matrix';
  document.body.classList.add('gr-toegang');
  gServerAanmelden();
  render();
})();
