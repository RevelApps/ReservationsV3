/* ============================================================
   GOOGLE RESERVATIONS (FEAT-009)

   Google is een extra kanaal naar dezelfde reserveringsengine:
   - niveau 1, reserveringslink: werkt nu voor iedere vestiging. De
     eigenaar zet de link zelf in zijn Google-bedrijfsprofiel; boekingen
     via die link krijgen herkomst Google.
   - niveau 2, Business Link, en niveau 3, end-to-end: vragen officiële
     partnertoegang van Google, die Guestit nog niet heeft. Tot die tijd
     is er alleen een testomgeving die overal zegt dat het een simulatie is.
   Een status zegt alleen 'Verbonden' als er bewijs is dat het werkt.
   ============================================================ */

/* Guestit heeft (nog) geen partnertoegang bij Google */
const GOOGLE_PARTNER = {businessLink:false, e2e:false};
const G_PROD_DOMEIN = 'boek.guestit.nl';      // productieadres van de publieke widget (open punt)
const G_RWG_DAGEN = 30;                        // zo lang telt een Google-bezoek mee voor een conversie

const G_KANAAL = {
  link:'Reserveringslink in Google',
  business_link:'Business Link (Google-partner)',
  e2e:'End-to-end in Google',
  handmatig:'Google, kanaal onbekend'
};
const G_KANAAL_KORT = {link:'reserveringslink', business_link:'Business Link', e2e:'end-to-end', handmatig:'kanaal onbekend'};
const G_STATUS = {
  niet:      {l:'Niet ingesteld',                              k:'neu'},
  link:      {l:'Reserveringslink beschikbaar',                k:'sig'},
  wacht:     {l:'Wacht op handmatige instelling bij Google',   k:'cau'},
  aangemeld: {l:'Aangemeld voor partnerkoppeling',             k:'sig'},
  verificatie:{l:'Verificatie vereist',                        k:'cau'},
  verbonden: {l:'Verbonden',                                   k:'pos'},
  probleem:  {l:'Synchronisatieprobleem',                      k:'neg'},
  uit:       {l:'Gedeactiveerd',                               k:'neu'}
};

/* ---------- reserveringslink ---------- */
function gSlugVan(naam){
  return String(naam || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' en ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'restaurant';
}
/* waar de publieke pagina in déze omgeving staat: op de server een pad, als los bestand een #-adres */
function gBasisUrl(){
  const l = window.location;
  if (/^https?:$/.test(l.protocol)) return `${l.origin}/boek/`;
  return `${l.href.split('#')[0]}#/boek/`;
}
function gLink(metGoogle){
  return gBasisUrl() + encodeURIComponent(S.google.slug || '') + (metGoogle ? '?ref=google' : '');
}
const gProdLink = metGoogle => `https://${G_PROD_DOMEIN}/${S.google.slug}${metGoogle ? '?ref=google' : ''}`;

/* kan een gast hier online boeken? zonder online zone of tafel heeft de link geen zin */
function gOnlineBoekbaar(){
  return (S.zones || []).some(z => z.online !== false && (z.tables || []).length);
}
function gLinkKlaar(){ return !!S.google.slug && gOnlineBoekbaar(); }
const gLocatieId = () => S.google.locatieId || locatieId() || '';

/* ---------- herkomst ---------- */
function gKanaalVan(r){
  if (!r || r.src !== 'google') return null;
  return (r.google && r.google.kanaal) || 'handmatig';
}
function gHerkomstTekst(r){
  const k = gKanaalVan(r);
  if (!k) return null;
  return k === 'handmatig' ? 'Google' : `Google · ${G_KANAAL_KORT[k]}${r.google && r.google.test ? ' (test)' : ''}`;
}
/* boekingen die écht via de Google-link binnenkwamen (geen test, niet met de hand gemarkeerd) */
function gLinkBoekingen(){
  return S.res.filter(r => r.src === 'google' && r.google && r.google.kanaal === 'link' && !r.google.test);
}

/* ---------- status: afgeleid uit feiten, nooit los aan te zetten ---------- */
function googleStatus(){
  const g = S.google;
  if (g.beheer === 'gepauzeerd' || g.beheer === 'uit') return 'uit';
  if (!gLinkKlaar()) return 'niet';
  if (g.bereik && g.bereik.ok === false) return 'probleem';
  if (g.partner && g.partner.aangemeld){
    if (!g.locatie.placeId) return 'verificatie';
    if ((g.fouten || []).some(f => !f.opgelost && !f.test)) return 'probleem';
    /* met partnertoegang zou hier een geaccepteerde feed 'Verbonden' maken; die toegang is er nog niet */
    if (!GOOGLE_PARTNER.businessLink && !GOOGLE_PARTNER.e2e && !gLinkBoekingen().length) return 'aangemeld';
  }
  if (gLinkBoekingen().length) return 'verbonden';
  if (g.linkToegevoegd) return 'wacht';
  return 'link';
}
function googleStatusUitleg(code){
  const g = S.google, eerste = gLinkBoekingen().map(r => (r.google && r.google.op) || r.date).sort()[0];
  return {
    niet: 'Er kan nog niet online geboekt worden: zet eerst minstens één zone met tafels open voor online reserveren.',
    link: 'Je link is klaar. Zet hem in je Google-bedrijfsprofiel; dat doe je nu zelf. Automatisch plaatsen kan pas als Guestit daar toegang voor heeft gekregen van Google.',
    wacht: 'Je hebt aangegeven dat je de link bij Google hebt toegevoegd. Google controleert wijzigingen soms eerst; zodra de eerste gast via Google boekt, zie je hier "Verbonden".',
    aangemeld: 'Je doet mee zodra Guestit officieel Google-partner is. Tot dan werkt je reserveringslink gewoon door.',
    verificatie: 'Voor de partnerkoppeling moet je vestiging aan de juiste Google Maps-vermelding gekoppeld zijn. Vul de Place ID of de Maps-link in.',
    verbonden: `Er zijn gasten via je Google-link geboekt${eerste ? ` — de eerste op ${nlDate(String(eerste).slice(0, 10))}` : ''}. Dat is het bewijs dat de link bij Google staat en werkt.`,
    probleem: g.bereik && g.bereik.ok === false ? `Je reserveringslink werkt niet: ${g.bereik.reden}` : 'De laatste synchronisatie gaf een fout. Zie Beheer.',
    uit: g.beheer === 'gepauzeerd'
      ? 'Reserveren via Google staat tijdelijk op pauze. Gasten die via Google komen, zien je telefoonnummer.'
      : 'Reserveren via Google staat uit. Gasten die via Google komen, zien je telefoonnummer.'
  }[code];
}

/* ---------- bereikbaarheid ---------- */
async function gControleerBereik(){
  const g = S.google, nu = new Date().toTimeString().slice(0, 5);
  if (!gOnlineBoekbaar()){ g.bereik = {ok:false, reden:'er is geen zone met tafels open voor online reserveren.', op:nu}; render(); return; }
  if (!/^https?:$/.test(window.location.protocol)){
    g.bereik = {ok:true, alleenLogisch:true, op:nu};
    render(); return;
  }
  g.bereik = {bezig:true, op:nu}; render();
  try {
    const antw = await fetch(gLink(false), {method:'GET', cache:'no-store'});
    g.bereik = antw.ok ? {ok:true, http:antw.status, op:nu} : {ok:false, reden:`de pagina geeft status ${antw.status}.`, op:nu};
  } catch (e){
    g.bereik = {ok:false, reden:'de pagina is niet te bereiken.', op:nu};
  }
  render();
}

/* ---------- klembord ---------- */
async function gKopieer(tekst, wat){
  try { await navigator.clipboard.writeText(tekst); toast(`${wat} gekopieerd.`); return; } catch (e) {}
  /* geen toegang tot het klembord: zet de link geselecteerd neer, dan kopieert de gebruiker zelf */
  const el = [...document.querySelectorAll('.g-url-tx')].find(x => x.textContent === tekst);
  if (el){ const sel = window.getSelection(); sel.removeAllRanges(); const r = document.createRange(); r.selectNodeContents(el); sel.addRange(r); }
  toast('Kopiëren lukte niet automatisch — de link staat geselecteerd, kopieer hem zelf.');
}

/* ============================================================
   PUBLIEKE RESERVERINGSPAGINA  (…/boek/<slug>[?ref=google][&rwg_token=…])
   Dezelfde widget als altijd — geen tweede widget. Wat erbij komt: de
   pagina hoort bij één vestiging, en de herkomst gaat mee met de boeking.

   In de demo draait de 'server' in de browser. De werkplek (Reserveringen)
   in een ander tabblad van dezelfde browser speelt die server: de gastpagina
   stuurt haar boeking daarheen, de werkplek controleert en boekt met de
   gewone engine en stuurt het antwoord terug. Zo komt de boeking direct in
   Reserveringen binnen, met dezelfde controles als elke andere boeking.
   ============================================================ */
const G_TAB = 'tab_' + Math.random().toString(36).slice(2, 10);
const G_SLEUTEL = {vraag:'gr_pub_vraag', antw:'gr_pub_antw:', server:'gr_pub_server', rwg:'gr_rwg:'};
const gLees = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
const gSchrijf = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
const gWis = k => { try { localStorage.removeItem(k); } catch (e) {} };

function gPubliekeRoute(l){
  l = l || window.location;
  let pad = l.pathname || '', zoek = l.search || '';
  const h = l.hash || '';
  if (h.indexOf('#/boek/') === 0){ const delen = h.slice(1).split('?'); pad = delen[0]; zoek = delen[1] ? '?' + delen[1] : ''; }
  const m = pad.match(/\/boek\/([a-z0-9-]+)\/?$/i);
  if (!m) return null;
  const q = new URLSearchParams(zoek);
  return {slug:m[1].toLowerCase(), ref:(q.get('ref') || '').toLowerCase(), rwg:q.get('rwg_token') || ''};
}

/* herkomst bepalen; een rwg_token van Google bewaren we 30 dagen voor de conversie */
function gBronVoor(route){
  const nu = Date.now();
  if (route.rwg){
    gSchrijf(G_SLEUTEL.rwg + route.slug, {token:route.rwg, op:nu});
    return {kanaal:'business_link', rwg:route.rwg, test:!GOOGLE_PARTNER.businessLink};
  }
  const bewaard = gLees(G_SLEUTEL.rwg + route.slug);
  if (bewaard && nu - bewaard.op < G_RWG_DAGEN * 864e5)
    return {kanaal:'business_link', rwg:bewaard.token, test:!GOOGLE_PARTNER.businessLink, eerder:true};
  if (route.ref === 'google') return {kanaal:'link'};
  return null;
}

function gPubliekStart(){
  const route = gPubliekeRoute();
  if (!route) return null;
  return {slug:route.slug, bron:gBronVoor(route), onbekend:route.slug !== S.google.slug};
}

function gGooglePauze(){
  const srv = gLees(G_SLEUTEL.server);
  const beheer = srv && srv.slug === S.publiek.slug && srv.beheer ? srv.beheer : S.google.beheer;
  return beheer === 'gepauzeerd' || beheer === 'uit';
}
function gRenderPubliek(){
  const bewaard = bewaarUI(), y = window.scrollY;   // focus en cursor blijven staan tijdens het typen
  gTekenPubliek();
  herstelUI(bewaard);
  if (window.scrollY !== y) window.scrollTo(0, y);
}
function gTekenPubliek(){
  const p = S.publiek, g = S.google;
  document.documentElement.lang = 'nl';
  document.body.classList.add('g-publiek-body');
  let inhoud;
  if (p.onbekend){
    inhoud = `<div class="g-publiek-leeg"><h1>Deze reserveringspagina bestaat niet</h1>
      <p>Controleer het adres. Klopt het wel, neem dan contact op met het restaurant.</p></div>`;
  } else if (p.bron && gGooglePauze()){
    const tel = esc(S.venue.tel || '');
    inhoud = `<div class="g-publiek-leeg"><h1>${esc(S.venue.name)}</h1>
      <p>Online reserveren via Google is op dit moment niet mogelijk.${tel ? ` Bel ons op <a href="tel:${tel.replace(/\s/g, '')}">${tel}</a>.` : ''}</p></div>`;
  } else {
    const server = gLees(G_SLEUTEL.server);
    const geenServer = !server || server.slug !== p.slug;
    inhoud = `<div class="g-publiek-kaart">${guestSurface()}</div>
      <p class="g-publiek-demo">${geenServer
        ? 'Demo: open Reserveringen van dit restaurant in een ander tabblad van deze browser. Die werkplek speelt hier de server en verwerkt je boeking.'
        : 'Demo: je boeking gaat naar de werkplek in een ander tabblad van deze browser. Die speelt hier de server.'}</p>`;
  }
  document.getElementById('app').innerHTML = `<main class="g-publiek" aria-label="Reserveren bij ${esc(S.venue.name)}">${inhoud}</main>`;
}

/* ---------- gastkant: de bevestiging gaat naar de server ---------- */
const G_GASTVELDEN = ['step','date','time','pax','naam','mail','tel','gelegenheid','notitie','extra','marketing',
                      'aanbod','type','bx','bxVan','betaalKeus','aanvraag'];
const _gBevestigServer = gBevestig;
gBevestig = function(){
  if (!S.publiek) return _gBevestigServer();
  const g = S.guest;
  if (g.bezig || g.done) return;
  g.fout = null; g.bezig = true; render();
  g.verzoekId = g.verzoekId || nieuwId('pv');       // opnieuw proberen = hetzelfde verzoek
  const gast = {}; G_GASTVELDEN.forEach(k => { gast[k] = g[k]; });
  gSchrijf(G_SLEUTEL.vraag, {id:g.verzoekId, slug:S.publiek.slug, gast, bron:S.publiek.bron, op:Date.now()});
  const start = Date.now();
  const kijk = () => {
    const antw = gLees(G_SLEUTEL.antw + g.verzoekId);
    if (antw){ gWis(G_SLEUTEL.antw + g.verzoekId); return gVerwerkAntwoord(antw); }
    if (Date.now() - start > 4500){
      g.bezig = false;
      g.fout = 'Je boeking kon niet worden verwerkt. Demo: open Reserveringen van dit restaurant in een ander tabblad en probeer het opnieuw — er wordt niets dubbel geboekt.';
      render(); return;
    }
    setTimeout(kijk, 150);
  };
  setTimeout(kijk, 120);
};
function gVerwerkAntwoord(antw){
  const g = S.guest;
  g.bezig = false;
  if (!antw.ok){
    g.fout = antw.fout;
    if (antw.step != null) g.step = antw.step;
    if ('time' in antw) g.time = antw.time;
    g.verzoekId = null;                               // een nieuwe poging is een nieuw verzoek
    render(); return;
  }
  /* de pagina toont de bevestiging uit haar eigen kopie: zet de geboekte reservering erin */
  if (antw.res && !S.res.some(r => r.id === antw.res.id)){ S.res.push(antw.res); touchRes(); }
  g.resId = antw.resId; g.dur = antw.dur; g.done = true;
  render();
}

/* ---------- serverkant: de werkplek verwerkt boekingen van haar eigen gastpagina ---------- */
function gServerAanmelden(){
  if (S.publiek || !S.google.slug) return;
  gSchrijf(G_SLEUTEL.server, {tab:G_TAB, slug:S.google.slug, beheer:S.google.beheer, op:Date.now()});
}
function gServerVerwerk(v){
  if (S.publiek || !v || !v.id) return;
  const srv = gLees(G_SLEUTEL.server);
  if (!srv || srv.tab !== G_TAB) return;                       // één werkplek verwerkt, niet elk tabblad
  if (v.slug !== S.google.slug) return;                        // alleen boekingen voor deze vestiging
  S.google.verwerkt = S.google.verwerkt || {};
  const eerder = S.google.verwerkt[v.id];
  if (eerder){ gSchrijf(G_SLEUTEL.antw + v.id, eerder); return; }   // herhaald verzoek: hetzelfde antwoord

  if (v.bron && (S.google.beheer === 'gepauzeerd' || S.google.beheer === 'uit')){
    const tel = S.venue.tel ? ` Bel ${S.venue.tel}.` : '';
    const nee = {ok:false, fout:`Online reserveren via Google is op dit moment niet mogelijk.${tel}`};
    gSchrijf(G_SLEUTEL.antw + v.id, nee); return;               // niet bewaren: na het hervatten mag het opnieuw
  }
  const bewaar = S.guest;
  gReset();                                                    // schone gast, zoals op een nieuwe pagina
  Object.assign(S.guest, v.gast, {bezig:false, done:false, fout:null, bron:v.bron || null, verzoekId:v.id});
  try { _gBevestigServer(); } catch (e) { console.error(e); S.guest.fout = 'Er ging iets mis bij het reserveren.'; }
  const g = S.guest;
  const r = g.done ? S.res.find(x => x.id === g.resId) : null;
  const antw = r
    ? {ok:true, resId:r.id, dur:g.dur, res:JSON.parse(JSON.stringify(r))}
    : {ok:false, fout:g.fout || 'Reserveren is niet gelukt.', step:g.step, time:g.time};
  S.guest = bewaar;
  S.google.verwerkt[v.id] = antw;
  gSchrijf(G_SLEUTEL.antw + v.id, antw);
  if (r){
    if (r.google && r.google.kanaal === 'business_link') gConversieVoor(r, v.bron && v.bron.rwg);
    toast(`Nieuwe reservering${gKanaalVan(r) ? ' via Google' : ''}: ${r.name} · ${nlDate(r.date)} ${r.t} · ${r.pax} pers.`);
  }
  render();
}
if (typeof window !== 'undefined'){
  window.addEventListener('storage', e => {
    if (e.key === G_SLEUTEL.vraag && e.newValue){ try { gServerVerwerk(JSON.parse(e.newValue)); } catch (x) { console.error(x); } }
  });
  window.addEventListener('focus', gServerAanmelden);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') gServerAanmelden(); });
}

/* herkomst bij het boeken (aangeroepen vanuit de widget-bevestiging) */
function gBronOpslag(bron){
  if (!bron || !bron.kanaal) return undefined;
  return {kanaal:bron.kanaal, test:!!bron.test, op:new Date().toISOString()};
}
const gBoekActie = bron => `Geboekt via Google (${G_KANAAL_KORT[bron.kanaal]}${bron.test ? ', test' : ''})`;

/* ---------- Business Link-conversie (rwg_token) ----------
   Het token staat alleen in deze conversielijst, niet op de reservering.
   Zonder partnertoegang wordt er niets naar Google gestuurd. */
function gConversieVoor(r, token){
  if (!token) return null;
  const c = {id:nieuwId('cv'), resId:r.id, token, merchantChanged:false, test:!!(r.google && r.google.test),
             status:'wacht', op:new Date().toISOString(), poging:0,
             reden:GOOGLE_PARTNER.businessLink ? '' : 'Guestit heeft nog geen partnertoegang; er gaat niets naar Google.'};
  S.google.conversies.unshift(c);
  return c;
}
const gMasker = t => t ? t.slice(0, 4) + '…' + t.slice(-3) : '';

/* ============================================================
   INSTELLINGEN → INTEGRATIES → GOOGLE RESERVATIONS
   ============================================================ */
/* stappen voor het Google-bedrijfsprofiel, volgens de actuele Google-hulp
   ('Manage your local business links', support.google.com/business/answer/6218037);
   de Engelse knopnamen staan erbij omdat Google ze per taal anders noemt */
const G_GBP_STAPPEN = [
  'Open je bedrijfsprofiel in Google Maps of in Google Zoeken, ingelogd met het account dat het profiel beheert.',
  'Kies <b>Profiel bewerken</b> (<i>Edit profile</i>) en daarna het onderdeel voor boeken of reserveren (<i>Booking</i>).',
  'Kies <b>Link toevoegen</b> (<i>Add link</i>), plak de <b>link voor je Google-bedrijfsprofiel</b> hierboven en sla op.',
  'Staan er meer reserveringslinks? Maak de jouwe dan de voorkeurslink (<i>Set preferred link</i>).',
  'Controleer daarna in Google Maps of de reserveerknop jouw pagina opent.'
];

function gTel30(){
  const van = isoAdd(S.today, -29), tot = isoAdd(S.today, 30), uit = {link:0, business_link:0, e2e:0, handmatig:0};
  S.res.forEach(r => { const k = gKanaalVan(r); if (k && r.date >= van && r.date <= tot && !(r.google && r.google.test)) uit[k]++; });
  return uit;
}
const gUrlVak = (url, wat, open) => `<div class="g-url"><span class="g-url-tx" title="${esc(url)}">${esc(url)}</span>
  <span class="g-url-kn"><button type="button" class="btn-secondary" data-actie="google" data-g="kopieer" data-wat="${esc(wat)}" data-url="${esc(url)}">${ic('copy')} Kopiëren</button>
  ${open ? `<a class="btn-secondary" href="${esc(url)}" target="_blank" rel="noopener" data-g-open="1">${ic('arrow')} Openen</a>` : ''}</span></div>`;

function gStatusKaart(code){
  const st = G_STATUS[code], g = S.google;
  const knop = {
    niet: `<button type="button" class="btn-primary" data-actie="google" data-g="naar" data-k="zones">Naar Tafels &amp; zones</button>`,
    link: `<button type="button" class="btn-primary" data-actie="google" data-g="kopieer" data-wat="Link voor Google" data-url="${esc(gLink(true))}">${ic('copy')} Link voor Google kopiëren</button>
           <button type="button" class="btn-secondary" data-actie="google" data-g="toegevoegd">Ik heb de link bij Google gezet</button>`,
    wacht: `<a class="btn-secondary" href="${esc(gLink(true))}" target="_blank" rel="noopener">${ic('arrow')} Bekijk als gast via Google</a>`,
    aangemeld: '',
    verificatie: `<button type="button" class="btn-primary" data-actie="google" data-g="focus" data-veld="placeId">Google-locatie aanvullen</button>`,
    verbonden: `<button type="button" class="btn-secondary" data-actie="google" data-g="naar" data-k="reports">Bekijk in Rapportage</button>`,
    probleem: `<button type="button" class="btn-primary" data-actie="google" data-g="bereik">Opnieuw controleren</button>`,
    uit: `<button type="button" class="btn-primary" data-actie="google" data-g="beheer" data-k="actief">Weer inschakelen</button>`
  }[code];
  return `<div class="card g-status g-st-${code}" id="gStatus">
    <div class="spread"><h3 class="t-h3">Status</h3><span class="pill ${st.k}" data-g-status="${code}">${st.l}</span></div>
    <p class="t-sm ink2" style="margin:8px 0 ${knop ? 12 : 0}px;line-height:1.5">${esc(googleStatusUitleg(code))}</p>
    ${knop ? `<div class="rowflex g-knoppen">${knop}</div>` : ''}</div>`;
}

function gNiveausKaart(){
  const actief1 = gLinkBoekingen().length > 0;
  const rij = (n, t, chip, k, s) => `<div class="g-niveau"><span class="g-nr">${n}</span>
    <span class="tx"><b>${t}</b><span>${s}</span></span><span class="pill ${k}">${chip}</span></div>`;
  return `<div class="card"><h3 class="t-h3">Verbindingsvormen</h3>
    <p class="t-sm ink3" style="margin:3px 0 10px">Wat er nu kan, en wat er komt zodra Guestit officieel Google-partner is.</p>
    ${rij(1, 'Reserveringslink', actief1 ? 'In gebruik' : 'Beschikbaar', actief1 ? 'pos' : 'sig',
      'Je eigen reserveringspagina. Je zet de link zelf in je Google-bedrijfsprofiel; boekingen komen hier binnen met herkomst Google.')}
    ${rij(2, 'Business Link', 'Nog niet beschikbaar', 'neu',
      'Guestit zet je reserveerknop namens jou bij Google, als officiële partner. Komt zodra Guestit die partnertoegang van Google heeft.')}
    ${rij(3, 'End-to-end', 'Nog niet beschikbaar', 'neu',
      'Gasten boeken zonder Google te verlaten; Google vraagt de beschikbaarheid live aan Guestit. Vraagt dezelfde partnertoegang en een goedkeuring per koppeling.')}
  </div>`;
}

function gLinkKaart(){
  const g = S.google, b = g.bereik;
  const bereik = !b ? `<span class="ink3">Nog niet gecontroleerd.</span>`
    : b.bezig ? `<span class="ink3">Bezig met controleren…</span>`
    : b.ok ? `<span class="g-ok">${ic('check')} Bereikbaar${b.alleenLogisch ? ' — de pagina hoort bij deze vestiging en er kan online geboekt worden (een echte netwerkcontrole kan alleen in de online versie)' : ` — de pagina antwoordt (status ${b.http})`}.</span> <span class="ink3">Gecontroleerd om ${b.op}.</span>`
    : `<span class="g-fout">${ic('warn')} Niet bereikbaar: ${esc(b.reden)}</span> <span class="ink3">Gecontroleerd om ${b.op}.</span>`;
  const stappen = G_GBP_STAPPEN.map(s => `<li>${s}</li>`).join('');
  return `<div class="card" id="gLink"><h3 class="t-h3">Reserveringslink</h3>
    <p class="t-sm ink3" style="margin:3px 0 12px">Elke vestiging heeft haar eigen adres. Het is dezelfde boekingspagina als op je website, met dezelfde beschikbaarheid.</p>
    <span class="t-label">Jouw reserveringspagina</span>${gUrlVak(gLink(false), 'Reserveringslink', true)}
    <span class="t-label" style="margin-top:12px;display:block">Link voor je Google-bedrijfsprofiel</span>${gUrlVak(gLink(true), 'Link voor Google', false)}
    <p class="t-sm ink3" style="margin:6px 0 0">Met <code>?ref=google</code> herkent Guestit de boekingen die via Google binnenkomen. In productie is het adres ${esc(gProdLink(true))}.</p>
    <div class="g-bereik"><span class="t-sm">${bereik}</span>
      <button type="button" class="btn-text" data-actie="google" data-g="bereik">Controleren</button></div>
    <div class="divider"></div>
    <h4 class="g-h4">Zo zet je de link in Google</h4>
    <ol class="g-stappen">${stappen}</ol>
    <div class="rowflex g-knoppen">${g.linkToegevoegd
      ? `<span class="t-sm">${ic('check')} Je gaf op ${nlDate(g.linkToegevoegd.slice(0, 10))} aan dat de link bij Google staat.</span>
         <button type="button" class="btn-text" data-actie="google" data-g="toegevoegd-terug">Ongedaan maken</button>`
      : `<button type="button" class="btn-secondary" data-actie="google" data-g="toegevoegd">Ik heb de link bij Google gezet</button>`}</div>
  </div>`;
}

function gLocatieKaart(){
  const L = S.google.locatie;
  const veld = (k, label, ph, hint) => `<label class="field"><span class="t-label">${label}</span>
    <input class="input" data-veld="${k}" value="${esc(L[k] || '')}" placeholder="${esc(ph || '')}" oninput="gVeld(this)" onchange="gVeld(this, true)" autocomplete="off">
    ${hint ? `<span class="t-sm ink3">${hint}</span>` : ''}</label>`;
  const klaar = [['naam', 'naam'], ['adres', 'adres'], ['plaats', 'plaats'], ['tel', 'telefoon'], ['placeId', 'Place ID of Maps-link']]
    .map(([k, l]) => `<span class="g-chk ${L[k] ? 'ok' : ''}">${L[k] ? ic('check') : '·'} ${l}</span>`).join('');
  const pid = gPlaceIdUit(L.placeId);
  return `<div class="card" id="gLocatie"><h3 class="t-h3">Google-locatie</h3>
    <p class="t-sm ink3" style="margin:3px 0 12px">Met deze gegevens koppelt Google je vestiging aan de juiste vermelding in Maps. Nu ter controle, straks voor de automatische koppeling.</p>
    <div class="grid g2">${veld('naam', 'Restaurantnaam')}${veld('tel', 'Telefoon')}${veld('adres', 'Adres')}${veld('plaats', 'Postcode en plaats')}</div>
    ${veld('placeId', 'Google Maps-vermelding of Place ID', 'Plak de Maps-link of de Place ID', pid.melding)}
    <div class="g-meta"><span>Guestit-locatie-ID</span><code>${esc(gLocatieId())}</code></div>
    <div class="g-klaar"><span class="t-label">Klaar voor automatische koppeling</span><div class="rowflex">${klaar}</div></div>
  </div>`;
}
/* een Place ID of een Maps-link: alleen de vorm controleren; opzoeken kan pas met Google-toegang */
function gPlaceIdUit(v){
  const s = String(v || '').trim();
  if (!s) return {id:'', melding:'Nog niet ingevuld.'};
  const m = s.match(/[?&]query_place_id=([A-Za-z0-9_-]+)/) || s.match(/place_id[:=]([A-Za-z0-9_-]+)/);
  const id = m ? m[1] : (/^[A-Za-z0-9_-]{20,}$/.test(s) ? s : '');
  if (id) return {id, melding:`Place ID herkend: ${esc(id.slice(0, 12))}… — Google bevestigt de koppeling zodra de partnerkoppeling actief is.`};
  if (/^https?:\/\/(www\.)?(google\.[a-z.]+\/maps|maps\.app\.goo\.gl|goo\.gl\/maps|maps\.google\.)/i.test(s))
    return {id:'', link:s, melding:'Maps-link bewaard. De Place ID wordt eruit gehaald zodra de partnerkoppeling actief is.'};
  return {id:'', melding:'Dit lijkt geen Place ID of Google Maps-link.', fout:true};
}

function gPartnerKaart(){
  const p = S.google.partner;
  return `<div class="card" id="gPartner"><h3 class="t-h3">Partnerkoppeling</h3>
    <p class="t-sm ink2" style="margin:6px 0 12px;line-height:1.5">Guestit vraagt bij Google officiële partnertoegang aan. Daarna zet Guestit je reserveerknop namens jou bij Google en meet Google welke boekingen via Google kwamen. Tot die tijd staan deze functies uit: er wordt niets naar Google gestuurd.</p>
    <div class="linkrow"><span class="tx"><b>Meedoen zodra het kan</b><span>Je vestiging wordt dan opgenomen in de gegevens die Guestit aan Google levert. Je kunt dit altijd weer uitzetten.</span></span>
      <button type="button" role="switch" aria-checked="${p.aangemeld ? 'true' : 'false'}" aria-label="Meedoen met de partnerkoppeling ${p.aangemeld ? 'aan' : 'uit'}"
        class="msw ${p.aangemeld ? 'on' : ''}" data-actie="google" data-g="aanmelden"></button></div>
    <div class="g-uit"><span class="t-sm ink3">${ic('lock')} Feed naar Google, action link, conversiemeting en end-to-end boeken: beschikbaar zodra Guestit partnertoegang heeft.</span></div>
  </div>`;
}

function gBeheerKaart(){
  const g = S.google;
  const fouten = (g.fouten || []).filter(f => !f.opgelost && !f.test);
  const run = (g.runs || []).filter(r => !r.test)[0];
  const testRun = (g.runs || []).find(r => r.test);
  const knoppen = g.beheer === 'actief'
    ? `<button type="button" class="btn-secondary" data-actie="google" data-g="beheer" data-k="gepauzeerd">Pauzeren</button>
       <button type="button" class="btn-secondary g-uitzet" data-actie="google" data-g="beheer" data-k="uit">Uitschakelen</button>`
    : `<button type="button" class="btn-primary" data-actie="google" data-g="beheer" data-k="actief">Weer inschakelen</button>`;
  return `<div class="card" id="gBeheer"><h3 class="t-h3">Beheer</h3>
    <div class="rowflex g-knoppen" style="margin:8px 0 12px">${knoppen}</div>
    <div class="spread g-regel"><span class="t-sm">Laatste synchronisatie met Google</span><b class="t-sm">${run ? `${run.tijd} · ${run.ok ? 'gelukt' : 'mislukt'}` : 'Geen — er is geen partnerkoppeling actief'}</b></div>
    ${testRun ? `<div class="spread g-regel"><span class="t-sm">Laatste testrun (simulatie)</span><b class="t-sm">${testRun.tijd} · ${testRun.ok ? 'gelukt' : 'mislukt'}</b></div>` : ''}
    <div class="spread g-regel"><span class="t-sm">Fouten</span><b class="t-sm">${fouten.length ? fouten.length + ' open' : 'Geen'}</b></div>
    ${fouten.map(f => `<p class="t-sm g-fout">${ic('warn')} ${esc(f.tijd)} · ${esc(f.tekst)}</p>`).join('')}
    <div class="g-support"><span class="t-label">Support</span>
      <p class="t-sm ink2">Werkt de link niet of komt een boeking niet binnen? Neem contact op met Guestit support en noem je locatie-ID <code>${esc(gLocatieId())}</code>.</p></div>
  </div>`;
}

function gZijKaart(){
  const n = gTel30(), tot = n.link + n.business_link + n.e2e + n.handmatig;
  const rij = (k, v) => `<div class="spread g-regel"><span class="t-sm">${G_KANAAL[k]}</span><b class="mono">${v}</b></div>`;
  return `<div class="card"><h3>Boekingen via Google</h3>
    <p class="t-sm ink3" style="margin:4px 0 8px">Reserveringen van de afgelopen 30 en de komende 30 dagen, uit je eigen agenda. "Kanaal onbekend": ouder of met de hand op Google gezet.</p>
    ${rij('link', n.link)}${rij('business_link', n.business_link)}${rij('e2e', n.e2e)}${rij('handmatig', n.handmatig)}
    <div class="spread g-regel"><b class="t-sm">Totaal</b><b class="mono">${tot}</b></div>
    <button type="button" class="btn-text" style="padding:8px 0 0" data-actie="google" data-g="naar" data-k="reports">Naar Rapportage ${ic('arrow')}</button></div>`;
}

SCR.google = () => {
  const code = googleStatus(), tab = S.googleTab || 'overzicht';
  return `<div class="screenhead">
    <div><p class="g-kruim"><button type="button" class="btn-text" data-actie="google" data-g="naar" data-k="intg">Integraties</button> <span aria-hidden="true">›</span> Google Reservations</p>
      <h1>Google Reservations</h1><p class="sub">Ontvang rechtstreeks reserveringen via Google Search en Google Maps.</p></div>
    <div class="seg" role="tablist">${[['overzicht', 'Overzicht'], ['test', 'Testomgeving']].map(([k, l]) =>
      `<button type="button" role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" data-actie="google" data-g="tab" data-k="${k}">${l}</button>`).join('')}</div>
  </div>
  ${tab === 'test' ? gTestScherm() : `<div class="modegrid"><div class="stack">
    ${gStatusKaart(code)}${gLinkKaart()}${gNiveausKaart()}${gLocatieKaart()}${gPartnerKaart()}${gBeheerKaart()}
  </div><div class="hmside">${gZijKaart()}
    <div class="card"><h3>Testomgeving</h3><p class="t-sm ink3" style="margin:6px 0 10px;line-height:1.5">Voor Guestit: de partnerkoppelingen proefdraaien zonder Google. Alles daar is zichtbaar een simulatie.</p>
      <button type="button" class="btn-secondary" data-actie="google" data-g="tab" data-k="test">Testomgeving openen</button></div>
  </div></div>`}`;
};

/* ---------- acties ---------- */
function gVeld(el, klaar){
  const k = el.dataset.veld;
  if (!['naam', 'adres', 'plaats', 'tel', 'placeId'].includes(k)) return;
  S.google.locatie[k] = el.value.slice(0, 300);
  if (klaar){ logGoogle(`Google-locatie: ${k} aangepast`); render(); }
}
function logGoogle(tekst){
  S.google.log.unshift({tijd:new Date().toTimeString().slice(0, 5), door:(S.user || {}).name || '', tekst});
  S.google.log = S.google.log.slice(0, 50);
}
function gKlik(d){
  const g = S.google, a = d.g;
  if (a !== 'tab' && a !== 'naar' && a !== 'kopieer' && a !== 'bereik' && a !== 'focus' && !requirePerm('set.intg', 'Google Reservations beheren')) return;
  if (a === 'tab'){ S.googleTab = d.k === 'test' ? 'test' : 'overzicht'; render(); return; }
  if (a === 'naar'){ go(d.k); return; }
  if (a === 'kopieer'){ gKopieer(d.url, d.wat || 'Link'); return; }
  if (a === 'bereik'){ gControleerBereik(); return; }
  if (a === 'focus'){ const el = document.querySelector(`[data-veld="${d.veld}"]`); if (el){ el.scrollIntoView({block:'center'}); el.focus(); } return; }
  if (a === 'toegevoegd'){ g.linkToegevoegd = new Date().toISOString(); logGoogle('Link bij Google gezet (opgegeven door de eigenaar)'); toast('Genoteerd. Zodra de eerste gast via Google boekt, zie je "Verbonden".'); render(); return; }
  if (a === 'toegevoegd-terug'){ g.linkToegevoegd = null; logGoogle('Opgave "link bij Google gezet" ingetrokken'); render(); return; }
  if (a === 'aanmelden'){
    g.partner.aangemeld = !g.partner.aangemeld;
    logGoogle(g.partner.aangemeld ? 'Aangemeld voor de partnerkoppeling' : 'Afgemeld voor de partnerkoppeling');
    toast(g.partner.aangemeld ? 'Je doet mee zodra Guestit Google-partner is. Er gaat nu nog niets naar Google.' : 'Je doet niet meer mee met de partnerkoppeling.');
    render(); return;
  }
  if (a === 'beheer'){
    if (!['actief', 'gepauzeerd', 'uit'].includes(d.k)) return;
    const was = g.beheer; g.beheer = d.k; gServerAanmelden();
    logGoogle({actief:'Google weer ingeschakeld', gepauzeerd:'Google gepauzeerd', uit:'Google uitgeschakeld'}[d.k]);
    toast({actief:'Reserveren via Google staat weer aan.', gepauzeerd:'Reserveren via Google staat op pauze.', uit:'Reserveren via Google staat uit.'}[d.k],
          () => { g.beheer = was; gServerAanmelden(); render(); });
    render(); return;
  }
  if (typeof gTestKlik === 'function') gTestKlik(d);
}

/* ============================================================
   RAPPORTAGE — Google als kanaal (alleen echte boekingen, geen schattingen)
   ============================================================ */
function gRapportCijfers(venster){
  const van = isoAdd(S.today, -(venster - 1)), tot = S.today;
  const lijst = S.res.filter(r => r.src === 'google' && r.date >= van && r.date <= tot);
  const echt = lijst.filter(r => !(r.google && r.google.test));
  const per = {};
  Object.keys(G_KANAAL).forEach(k => { per[k] = {res:0, gasten:0, geannuleerd:0, noshow:0, omzet:0, metOmzet:0}; });
  const dag = [0, 0, 0, 0, 0, 0, 0], uur = {};
  const betaald = {};
  if (typeof posAan === 'function' && posAan() && S.pos && S.pos.orders)
    S.pos.orders.forEach(o => { if (o.status === 'betaald' && o.resId) betaald[o.resId] = (betaald[o.resId] || 0) + (o.totaal || 0); });
  echt.forEach(r => {
    const p = per[gKanaalVan(r)];
    p.res++; p.gasten += r.pax;
    if (r.st === 'gean') p.geannuleerd++;
    if (r.st === 'no') p.noshow++;
    if (betaald[r.id] != null){ p.omzet += betaald[r.id]; p.metOmzet++; }
    if (LIVE_ST.includes(r.st) || r.st === 'no'){
      dag[isoToDate(r.date).getDay()] += r.pax;
      const h = r.t.slice(0, 2) + ':00'; uur[h] = (uur[h] || 0) + r.pax;
    }
  });
  return {per, dag, uur, aantal:echt.length, test:lijst.length - echt.length,
          kassa:typeof posAan === 'function' && posAan()};
}
function gRapport(venster){
  const c = gRapportCijfers(venster);
  if (!c.aantal && !c.test) return `<div class="card" id="gRapport"><h3 class="t-h3">Google als kanaal</h3>
    <p class="t-sm ink3" style="margin:3px 0 0">Nog geen boekingen via Google in deze periode. <button type="button" class="btn-text" style="padding:0" data-actie="google" data-g="naar" data-k="google">Google Reservations instellen</button></p></div>`;
  const euro = n => '€ ' + (n / 100).toFixed(2).replace('.', ',');
  const rijen = Object.keys(G_KANAAL).filter(k => c.per[k].res).map(k => { const p = c.per[k];
    return `<tr><th scope="row">${G_KANAAL[k]}</th><td class="mono">${p.res}</td><td class="mono">${p.gasten}</td>
      <td class="mono">${p.geannuleerd}</td><td class="mono">${p.noshow}</td>
      <td class="mono">${!c.kassa ? '—' : p.metOmzet ? euro(p.omzet) + `<span class="ink3"> (${p.metOmzet})</span>` : '—'}</td></tr>`; }).join('');
  const dagen = ['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'].map((d, i) => [d, c.dag[(i + 1) % 7]]);
  const dmax = Math.max(1, ...dagen.map(x => x[1]));
  const uren = Object.keys(c.uur).sort().map(h => [h, c.uur[h]]);
  const umax = Math.max(1, ...uren.map(x => x[1]));
  return `<div class="card" id="gRapport"><h3 class="t-h3">Google als kanaal</h3>
    <p class="t-sm ink3" style="margin:3px 0 10px">Per soort Google-koppeling, uit je eigen reserveringen.${c.test ? ` ${c.test} testboeking${c.test === 1 ? '' : 'en'} uit de testomgeving tellen niet mee.` : ''}</p>
    <div class="g-tabel-wrap"><table class="g-tabel"><thead><tr><th scope="col">Herkomst</th><th scope="col">Reserveringen</th><th scope="col">Gasten</th>
      <th scope="col">Geannuleerd</th><th scope="col">No-show</th><th scope="col">Omzet (kassa)</th></tr></thead><tbody>${rijen}</tbody></table></div>
    <p class="t-sm ink3" style="margin:8px 0 12px">${c.kassa ? 'Omzet: wat er via Guestit Kassa is afgerekend op die reserveringen (tussen haakjes hoeveel). Zonder afrekening geen bedrag.' : 'Omzet verschijnt alleen met Guestit Kassa: dan telt wat er echt is afgerekend. Er wordt niets geschat.'}</p>
    <div class="grid g2">
      <div><span class="t-label">Gasten per dag</span><div class="bars g-bars">${dagen.map(([d, v]) => `<div class="b ${v === dmax && v ? 'hi' : ''}"><b>${v || '—'}</b><i style="height:${v / dmax * 100}%"></i><span>${d}</span></div>`).join('')}</div></div>
      <div><span class="t-label">Gasten per aankomstuur</span><div class="bars g-bars">${uren.length ? uren.map(([h, v]) => `<div class="b ${v === umax ? 'hi' : ''}"><b>${v}</b><i style="height:${v / umax * 100}%"></i><span>${h.slice(0, 2)}</span></div>`).join('') : '<span class="t-sm ink3">—</span>'}</div></div>
    </div></div>`;
}

/* ============================================================
   KASSA (FEAT-008): de herkomst gaat mee in de kassaweergave
   ============================================================ */
function gPosHerkomst(snap){
  if (!snap || snap.src !== 'google') return '';
  const k = (snap.google && snap.google.kanaal) || 'handmatig';
  return k === 'handmatig' ? 'Google' : `Google · ${G_KANAAL_KORT[k]}`;
}

/* ============================================================
   INTEGRATIES-OVERZICHT: de Google-kaart toont de echte status
   ============================================================ */
function gIntgKaart(i){
  const code = googleStatus(), st = G_STATUS[code];
  return `<div class="intg" id="intg-google">
      <span class="lg" style="background:${i.c}">${i.lg}</span>
      <span class="tx"><b>Google Reservations</b><span>Ontvang rechtstreeks reserveringen via Google Search en Google Maps.</span></span>
      <span class="pill ${st.k}">${st.l}</span>
      <button type="button" class="btn-primary" data-actie="google" data-g="naar" data-k="google">${code === 'niet' || code === 'link' ? 'Instellen' : 'Beheren'}</button>
    </div>`;
}
function gIntgZij(){
  const n = gTel30(), maand = S.today.slice(0, 7);
  const dezeMaand = S.res.filter(r => gKanaalVan(r) && r.date.slice(0, 7) === maand && !(r.google && r.google.test)).length;
  return `<div class="card"><h3>Google Reservations</h3>
    <p class="t-sm ink2" style="margin:6px 0 12px;line-height:1.5">Gasten zien een reserveerknop bij je bedrijfsprofiel in Zoeken en Maps en boeken rechtstreeks bij jou, in dezelfde agenda.</p>
    <div class="spread" style="padding:8px 0;border-top:1px solid var(--divider)"><span class="t-sm">Boekingen via Google deze maand</span><b class="mono">${dezeMaand}</b></div>
    <div class="spread" style="padding:8px 0;border-top:1px solid var(--divider)"><span class="t-sm">Waarvan via je Google-link</span><b class="mono">${S.res.filter(r => gKanaalVan(r) === 'link' && r.date.slice(0, 7) === maand && !r.google.test).length}</b></div>
    <button type="button" class="btn-secondary" style="margin-top:10px" data-actie="google" data-g="naar" data-k="google">Google Reservations ${ic('arrow')}</button>
  </div>`;
}

/* ============================================================
   PARTNERKOPPELING — ADAPTER (niveau 2 en 3)
   De vorm volgt de actuele documentatie van het Google Actions Center
   (zie FEAT-009 § 6): merchant feed met action_link voor Business Link;
   merchant-, services- en availability feed plus Booking Server v3 (REST)
   en Real-Time Updates voor end-to-end. Zonder partnertoegang gaat er
   niets naar Google: uploads, conversies en updates zijn hier simulaties.
   ============================================================ */
const G_LINKTYPE = 'ACTION_LINK_TYPE_MAKE_DINING_RESERVATION';
const G_PLATFORM = 'ACTION_PLATFORM_WEB_APPLICATION';
const G_SERVICE_ID = 'reservering';
const G_DAGEN_E2E = 30;                         // Google vraagt minstens 30 dagen beschikbaarheid
const gMerchantId = () => gLocatieId();

/* ---------- tijd: lokale tijd van de vestiging ↔ epoch-seconden (zomertijd telt mee) ---------- */
function gTzOffsetMin(utcMs, tz){
  const p = {};
  new Intl.DateTimeFormat('en-US', {timeZone:tz, hourCycle:'h23', year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', second:'2-digit'}).formatToParts(new Date(utcMs)).forEach(x => { p[x.type] = x.value; });
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - utcMs) / 60000);
}
function gNaarSec(iso, t){
  const tz = locatieTz(), d = iso.split('-').map(Number), m = mins(t);
  const schatting = Date.UTC(d[0], d[1] - 1, d[2], Math.floor(m / 60), m % 60);
  let utc = schatting - gTzOffsetMin(schatting, tz) * 60000;
  const tweede = gTzOffsetMin(utc, tz);
  utc = schatting - tweede * 60000;
  return Math.round(utc / 1000);
}
function gVanSec(sec){
  const p = {};
  new Intl.DateTimeFormat('en-US', {timeZone:locatieTz(), hourCycle:'h23', year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit'}).formatToParts(new Date(sec * 1000)).forEach(x => { p[x.type] = x.value; });
  return {date:`${p.year}-${p.month}-${p.day}`, t:`${String(+p.hour % 24).padStart(2, '0')}:${p.minute}`};
}

/* ---------- welke vestigingen gaan mee: aangemeld, actief en gekoppeld aan een Maps-vermelding ---------- */
function gDoetMee(){
  const g = S.google;
  return g.partner.aangemeld && g.beheer === 'actief' && gLinkKlaar();
}
function gMerchant(metActionLink){
  const L = S.google.locatie, pid = gPlaceIdUit(L.placeId);
  const plaats = String(L.plaats || '').trim(), pc = (plaats.match(/^\d{4}\s?[A-Z]{2}/i) || [''])[0];
  const m = {
    merchant_id:gMerchantId(), name:L.naam || S.venue.name,
    telephone:L.tel ? gTelefoonE164(L.tel) : undefined,
    geo:{address:{country:'NL', locality:plaats.replace(pc, '').trim() || undefined, postal_code:pc ? pc.toUpperCase().replace(/^(\d{4})\s?([A-Z]{2})$/, '$1 $2') : undefined,
                  street_address:L.adres || undefined}},
    category:'restaurant'
  };
  if (pid.id) m.matching_hints = {place_id:pid.id};
  if (metActionLink) m.action_link = [{url:gProdLink(false), action_link_type:G_LINKTYPE, language:'nl', platform:G_PLATFORM}];
  return JSON.parse(JSON.stringify(m));          // lege velden eruit
}
function gTelefoonE164(tel){
  const cijfers = String(tel).replace(/[^\d+]/g, '');
  if (cijfers.startsWith('+')) return cijfers;
  if (cijfers.startsWith('00')) return '+' + cijfers.slice(2);
  if (cijfers.startsWith('0')) return '+31' + cijfers.slice(1);
  return cijfers;
}
function gMetadata(){
  return {processing_instruction:'PROCESS_AS_COMPLETE', shard_number:0, total_shards:1,
          nonce:String(Date.now()), generation_timestamp:Math.floor(Date.now() / 1000)};
}
/* Business Link: alleen de merchant feed, met action_link; wie niet meedoet staat er niet in (zo verdwijnt hij bij Google) */
function gMerchantFeed(niveau){
  return {metadata:gMetadata(), merchant:gDoetMee() ? [gMerchant(niveau === 'business_link')] : []};
}
/* end-to-end: één dienst 'Reservering' per vestiging, met de annuleringstermijn van het restaurant */
function gServicesFeed(){
  if (!gDoetMee()) return {metadata:gMetadata(), service:[]};
  return {metadata:gMetadata(), service:[{
    merchant_id:gMerchantId(), service_id:G_SERVICE_ID,
    localized_service_name:{value:'Reservering', localized_value:[{locale:'nl', value:'Reservering'}]},
    rules:{min_advance_online_canceling:Math.max(0, (+S.rules.cancelHrs || 0) * 3600)}
  }]};
}
/* beschikbaarheid: alleen tijden die de engine nu echt zou boeken, per groepsgrootte */
function gE2EGroepen(){
  const uit = [];
  for (let pax = 1; pax <= maxOnlinePax(); pax++) uit.push(pax);
  return uit;
}
function gSlotBoekbaar(iso, t, pax){
  if (magAanvragen(pax) || !S.rules.autoConfirm) return false;            // geen aanvragen via Google: alleen direct bevestigd
  if (vraagtAanbetaling({date:iso, t, pax}, null).ja) return false;        // betalen via Google valt buiten deze koppeling
  return gTimes(iso, pax).some(x => x.t === t);
}
function gAvailabilityFeed(dagen){
  const slots = [];
  if (gDoetMee()) for (let i = 0; i < (dagen || G_DAGEN_E2E); i++){
    const iso = isoAdd(S.today, i);
    gE2EGroepen().forEach(pax => {
      if (!S.rules.autoConfirm || vraagtAanbetaling({date:iso, t:'19:00', pax}, null).ja) return;
      gTimes(iso, pax).forEach(x => {
        if (vraagtAanbetaling({date:iso, t:x.t, pax}, null).ja) return;
        slots.push({merchant_id:gMerchantId(), service_id:G_SERVICE_ID, start_sec:gNaarSec(iso, x.t),
                    duration_sec:x.dur * 60, spots_total:1, spots_open:1, resources:{party_size:pax}});
      });
    });
  }
  return {metadata:gMetadata(), service_availability:[{availability:slots}]};
}
const gFeedNaam = (soort, md) => `${soort}_${md.generation_timestamp}_${md.shard_number}_${md.total_shards}.json`;

/* ---------- controle vóór upload (dezelfde regels als in de documentatie, zie FEAT-009 § 6) ---------- */
function gValideer(soort, feed){
  const fout = [], let_op = [], md = feed.metadata || {};
  if (md.processing_instruction !== 'PROCESS_AS_COMPLETE') fout.push('metadata.processing_instruction moet PROCESS_AS_COMPLETE zijn.');
  if (!(md.total_shards >= 1) || !(md.shard_number >= 0) || md.shard_number >= md.total_shards) fout.push('shard_number en total_shards kloppen niet.');
  if (!md.nonce || !md.generation_timestamp) fout.push('metadata mist nonce of generation_timestamp.');
  const grootte = new Blob([JSON.stringify(feed)]).size;
  if (grootte > 200 * 1024 * 1024) fout.push('Het bestand is groter dan 200 MB.');
  if (soort === 'merchant'){
    const lijst = feed.merchant || [];
    if (!lijst.length) let_op.push('Geen vestigingen in de feed: alle vestigingen zouden bij Google verdwijnen (volledige feed). Meld je eerst aan voor de partnerkoppeling.');
    const ids = new Set();
    lijst.forEach(m => {
      const wie = m.name || m.merchant_id || '?';
      if (!m.merchant_id) fout.push(`${wie}: merchant_id ontbreekt.`);
      if (ids.has(m.merchant_id)) fout.push(`${wie}: merchant_id komt dubbel voor.`); ids.add(m.merchant_id);
      if (!m.name) fout.push(`${wie}: name ontbreekt.`);
      if (!m.category) fout.push(`${wie}: category ontbreekt.`);
      const a = m.geo && m.geo.address;
      if (!m.geo || (!(m.geo.latitude != null && m.geo.longitude != null) && !(a && a.street_address && a.locality)))
        fout.push(`${wie}: geo heeft een adres (straat en plaats) of coördinaten nodig.`);
      if (!m.telephone) let_op.push(`${wie}: telephone ontbreekt (sterk aanbevolen).`);
      if (!m.matching_hints || !m.matching_hints.place_id) let_op.push(`${wie}: geen Place ID; Google koppelt dan op naam en adres.`);
      if (m.action_link){
        const al = m.action_link.filter(x => x.action_link_type === G_LINKTYPE);
        if (!al.length) fout.push(`${wie}: geen action_link van het type ${G_LINKTYPE}.`);
        al.forEach(x => { if (!/^https:\/\//.test(x.url || '')) fout.push(`${wie}: de action_link moet een https-adres zijn.`); });
      }
    });
  }
  if (soort === 'services') (feed.service || []).forEach(s => { if (!s.merchant_id || !s.service_id) fout.push('Een dienst mist merchant_id of service_id.'); });
  if (soort === 'availability'){
    const sl = ((feed.service_availability || [])[0] || {}).availability || [];
    if (!sl.length) let_op.push('Geen tijden: Google kan dan niets tonen.');
    const dagen = new Set(sl.map(x => gVanSec(x.start_sec).date));
    if (sl.length && dagen.size < 7) let_op.push(`Maar ${dagen.size} dag(en) met beschikbaarheid; Google verwacht de komende 30 dagen.`);
    sl.forEach(x => { if (!(x.resources && x.resources.party_size >= 1)) fout.push('Een tijd mist resources.party_size.'); });
  }
  return {ok:!fout.length, fout, let_op, grootte};
}

/* ---------- testupload: alleen een simulatie, er gaat niets naar Google ---------- */
function gTestUpload(soort, niveau){
  const feed = soort === 'merchant' ? gMerchantFeed(niveau) : soort === 'services' ? gServicesFeed() : gAvailabilityFeed();
  const v = gValideer(soort, feed);
  const tijd = new Date().toTimeString().slice(0, 5);
  const run = {id:nieuwId('run'), tijd, soort, niveau, test:true, omgeving:'sandbox (simulatie)', ok:v.ok,
               bestand:gFeedNaam(soort, feed.metadata), aantal:soort === 'merchant' ? feed.merchant.length
                 : soort === 'services' ? feed.service.length : feed.service_availability[0].availability.length,
               meldingen:v.fout.concat(v.let_op)};
  S.google.runs.unshift(run); S.google.runs = S.google.runs.slice(0, 30);
  if (!v.ok) S.google.fouten.unshift({tijd, tekst:`Testupload ${soort}: ${v.fout[0]}`, test:true, opgelost:false});
  logGoogle(`Testupload ${soort} (simulatie): ${v.ok ? 'zou geaccepteerd worden' : 'afgekeurd'}`);
  return run;
}
function gDownload(soort, niveau){
  const feed = soort === 'merchant' ? gMerchantFeed(niveau) : soort === 'services' ? gServicesFeed() : gAvailabilityFeed();
  const blob = new Blob([JSON.stringify(feed, null, 2)], {type:'application/json'});
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = gFeedNaam(soort, feed.metadata);
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
}

/* ---------- conversie (Business Link): het verzoek zoals Google het verwacht; versturen alleen als simulatie ---------- */
function gConversieVerzoek(c){
  return {method:'POST', url:'https://www.google.com/maps/conversion/debug/collect', contentType:'text/plain',
          body:JSON.stringify({conversion_partner_id:'(van Google na toelating)', rwg_token:c.token, merchant_changed:c.merchantChanged ? '1' : '2'})};
}
function gConversieVerstuurTest(id){
  const c = S.google.conversies.find(x => x.id === id);
  if (!c || c.status === 'verzonden-simulatie') return;
  c.poging++; c.status = 'verzonden-simulatie'; c.verzondenOp = new Date().toTimeString().slice(0, 5);
  logGoogle('Conversie naar de sandbox (simulatie)');
}

/* ============================================================
   BOOKING SERVER v3 (REST) — testconsole
   Google roept deze methodes aan; elk antwoord komt van de gewone engine.
   HTTP 200 met booking_failure als het niet lukt, zoals Google voorschrijft.
   ============================================================ */
const G_STATUS_GOOGLE = {bev:'CONFIRMED', aanv:'PENDING_MERCHANT_CONFIRMATION', gean:'CANCELED', no:'NO_SHOW'};
function gbsHealthCheck(){ return {http:200, body:{}}; }
function gbsBatchAvailabilityLookup(req){
  if (!req || req.merchant_id !== gMerchantId()) return {http:400, body:{error:'Onbekende merchant_id.'}};
  if (!gDoetMee()) return {http:200, body:{slot_time_availability:(req.slot_time || []).map(st => ({slot_time:st, available:false}))}};
  return {http:200, body:{slot_time_availability:(req.slot_time || []).map(st => {
    const w = gVanSec(st.start_sec), pax = (st.resource_ids || {}).party_size || 2;
    return {slot_time:st, available:gSlotBoekbaar(w.date, w.t, pax)};
  })}};
}
function gGeboekt(bid){ const id = S.google.boekingen[bid]; return id ? S.res.find(r => r.id === id) : null; }
function gBookingVan(r){
  return {booking_id:r.google.bookingId, status:G_STATUS_GOOGLE[r.st] || 'CONFIRMED',
          slot:{merchant_id:gMerchantId(), service_id:G_SERVICE_ID, start_sec:gNaarSec(r.date, r.t), duration_sec:r.dur * 60, resources:{party_size:r.pax}},
          user_information:{user_id:r.google.userId || ''}, payment_information:{prepayment_status:'PREPAYMENT_NOT_PROVIDED'}};
}
const gFaal = (cause, description) => ({http:200, body:{booking_failure:{cause, description}}});
function gbsCreateBooking(req){
  const g = S.google;
  if (!req || !req.idempotency_token) return {http:400, body:{error:'idempotency_token ontbreekt.'}};
  const al = g.e2eTokens[req.idempotency_token];
  if (al){ const r0 = gGeboekt(al); if (r0) return {http:200, body:{booking:gBookingVan(r0)}, idempotent:true}; }
  const slot = req.slot || {}, u = req.user_information || {};
  if (slot.merchant_id !== gMerchantId()) return {http:400, body:{error:'Onbekende merchant_id.'}};
  if (!gDoetMee()) return gFaal('SLOT_UNAVAILABLE', 'Deze vestiging doet niet mee met Google.');
  const naam = [u.given_name, u.family_name].filter(Boolean).join(' ').trim();
  if (!naam || (u.given_name || '').length > 40 || (u.family_name || '').length > 40) return gFaal('UNSUPPORTED_NAME', 'Naam ontbreekt of is te lang.');
  if (!u.telephone) return gFaal('UNSUPPORTED_PHONE_NUMBER', 'Telefoonnummer ontbreekt.');
  const w = gVanSec(slot.start_sec), pax = (slot.resources || {}).party_size || 0;
  if (!(pax >= 1) || !gSlotBoekbaar(w.date, w.t, pax)) return gFaal('SLOT_UNAVAILABLE', 'Deze tijd is niet meer beschikbaar.');
  /* dezelfde stappen als de widget: verblijfsduur, tafel uit Smart Seating, engine valideert opnieuw */
  const m = mins(w.t), fit = stayFit(pax, w.date, m, null, null);
  const zit = fit ? suggestSeats(w.date, m, fit.dur, pax, null, {online:true}) : [];
  if (magAutoToewijzen() && !zit.length) return gFaal('SLOT_UNAVAILABLE', 'Er past geen tafel meer.');
  const bookingId = 'gb_' + nieuwId('e2e');
  const res = createReservation({
    date:w.date, t:w.t, dur:fit ? fit.dur : stayFor(pax, w.date, m), pax, seatId:magAutoToewijzen() ? zit[0].id : null, zoneId:null,
    name:naam, src:'google', google:{kanaal:'e2e', test:!GOOGLE_PARTNER.e2e, bookingId, userId:u.user_id || '', op:new Date().toISOString()},
    st:'bev', tel:u.telephone, mail:u.email || '', note:(req.additional_request || '').slice(0, 500), arr:'geen', tags:[], visit:'verwacht', ph:null, marketing:false
  }, {system:true, channel:'online', actie:`Geboekt via Google (end-to-end${GOOGLE_PARTNER.e2e ? '' : ', test'})`, stil:true, requestId:'g:' + req.idempotency_token});
  if (!res.ok) return gFaal('SLOT_UNAVAILABLE', (res.errors && res.errors[0] && res.errors[0].msg) || 'Niet beschikbaar.');
  g.e2eTokens[req.idempotency_token] = bookingId;
  g.boekingen[bookingId] = res.res.id;
  gKoppelGast(res.res, naam, u.email || '', u.telephone);
  return {http:200, body:{booking:gBookingVan(res.res)}};
}
function gKoppelGast(r, naam, mail, tel){
  const treffers = zoekGasten({mail, tel});
  if (treffers.length === 1){ r.guestId = treffers[0].g.id; return; }
  if (treffers.length > 1) return;
  const ng = {id:nieuwId('g'), name:naam, tel, mail, visits:1, spend:0, last:nlDate(r.date), no:0, tags:['nieuw'], note:''};
  S.guests.push(ng); r.guestId = ng.id;
}
function gbsUpdateBooking(req){
  const b = (req || {}).booking || {}, r = gGeboekt(b.booking_id);
  if (!r) return {http:404, body:{error:'Onbekende booking_id.'}};
  if (b.status === 'CANCELED'){
    if (r.st === 'gean') return gFaal('BOOKING_ALREADY_CANCELLED', 'Al geannuleerd.');
    const uren = (absMin(r.date, mins(r.t)) - nuAbs()) / 60;
    if (uren < (+S.rules.cancelHrs || 0)) return gFaal('OUTSIDE_CANCELLATION_WINDOW', `Annuleren via Google kan tot ${S.rules.cancelHrs} uur van tevoren.`);
    const uit = changeBookingStatus(r.id, 'gean', {gast:true, vanGoogle:true});
    if (!uit || uit.ok === false) return gFaal('BOOKING_NOT_CANCELLABLE', 'Annuleren lukte niet.');
    return {http:200, body:{booking:gBookingVan(r)}};
  }
  if (b.slot && b.slot.resources && b.slot.resources.party_size && b.slot.resources.party_size !== r.pax){
    const pax = b.slot.resources.party_size;
    const uit = updateReservation(r.id, {pax}, {stil:true, system:true, channel:'online', vanGoogle:true, actie:'Gewijzigd via Google'});
    if (!uit || uit.ok === false) return gFaal('SLOT_UNAVAILABLE', 'Die groepsgrootte past niet meer op deze tijd.');
    return {http:200, body:{booking:gBookingVan(r)}};
  }
  return {http:200, body:{booking:gBookingVan(r)}};
}
function gbsGetBookingStatus(req){
  const r = gGeboekt((req || {}).booking_id);
  return r ? {http:200, body:{booking_id:r.google.bookingId, booking_status:G_STATUS_GOOGLE[r.st] || 'CONFIRMED'}} : {http:404, body:{error:'Onbekende booking_id.'}};
}
function gbsListBookings(req){
  const uid = (req || {}).user_id;
  return {http:200, body:{bookings:Object.keys(S.google.boekingen).map(gGeboekt).filter(r => r && r.google.userId === uid).map(gBookingVan)}};
}

/* ---------- Real-Time Updates: wat Guestit aan Google meldt als het restaurant iets wijzigt ---------- */
function gRtu(r, wat){
  if (!r || !r.google || r.google.kanaal !== 'e2e') return;
  S.google.rtu.unshift({id:nieuwId('rtu'), tijd:new Date().toTimeString().slice(0, 5), test:!!r.google.test, status:'wacht',
    verzoek:{method:'PATCH', url:`https://partnerdev-mapsbooking.googleapis.com/v1alpha/notification/partners/(partner-id)/bookings/${r.google.bookingId}?updateMask=status`,
             body:{name:`partners/(partner-id)/bookings/${r.google.bookingId}`, merchantId:gMerchantId(), serviceId:G_SERVICE_ID, status:G_STATUS_GOOGLE[r.st] || 'CONFIRMED'}},
    wat});
  S.google.rtu = S.google.rtu.slice(0, 30);
}
const _gStatusZet = changeBookingStatus;
changeBookingStatus = function(id, st, ctx){
  const uit = _gStatusZet(id, st, ctx);
  if (uit && uit.ok && !(ctx && ctx.vanGoogle)){ const r = findRes(id); if (r && r.google && r.google.kanaal === 'e2e') gRtu(r, `status → ${G_STATUS_GOOGLE[st] || st}`); }
  return uit;
};
const _gWijzig = updateReservation;
updateReservation = function(id, patch, ctx){
  const uit = _gWijzig(id, patch, ctx);
  if (uit && uit.ok && id !== 'draft' && !(ctx && ctx.vanGoogle) && patch && ['date', 't', 'pax', 'dur'].some(k => k in patch)){
    const r = findRes(id); if (r && r.google && r.google.kanaal === 'e2e') gRtu(r, 'gewijzigd in Guestit');
  }
  return uit;
};

/* ============================================================
   TESTOMGEVING (alleen voor Guestit; alles is zichtbaar een simulatie)
   ============================================================ */
function gConsole(){
  const c = S.google.console;
  if (!c.date) c.date = S.today;
  if (!c.pax) c.pax = 2;
  return c;
}
const gJson = o => esc(JSON.stringify(o, null, 2));
function gTestKaartFeed(soort, niveau, titel, uitleg){
  const open = S.google.toon === soort + niveau;
  const feed = open ? (soort === 'merchant' ? gMerchantFeed(niveau) : soort === 'services' ? gServicesFeed() : gAvailabilityFeed()) : null;
  const v = feed ? gValideer(soort, feed) : null;
  const toon = feed && soort === 'availability'
    ? Object.assign({}, feed, {service_availability:[{availability:feed.service_availability[0].availability.slice(0, 6)}]}) : feed;
  const aantal = feed && soort === 'availability' ? feed.service_availability[0].availability.length : 0;
  return `<div class="card"><div class="spread"><h3 class="t-h3">${titel}</h3><span class="g-test-label">Simulatie</span></div>
    <p class="t-sm ink3" style="margin:3px 0 0;line-height:1.5">${uitleg}</p>
    <div class="g-ops">
      <button type="button" class="btn-secondary" data-actie="google" data-g="toon" data-k="${soort + niveau}">${open ? 'Verbergen' : 'Opbouwen en controleren'}</button>
      <button type="button" class="btn-secondary" data-actie="google" data-g="download" data-soort="${soort}" data-niveau="${niveau}">${ic('upload')} Downloaden</button>
      <button type="button" class="btn-primary" data-actie="google" data-g="upload" data-soort="${soort}" data-niveau="${niveau}">Testupload (simulatie)</button>
    </div>
    ${v ? `<div style="margin-top:10px">${v.ok && !v.let_op.length ? `<div class="g-check ok">${ic('check')} Voldoet aan de regels voor deze feed.</div>` : ''}
      ${v.ok && v.let_op.length ? `<div class="g-check ok">${ic('check')} Geen fouten.</div>` : ''}
      ${v.fout.map(f => `<div class="g-check fout">${ic('x')} ${esc(f)}</div>`).join('')}
      ${v.let_op.map(f => `<div class="g-check">· ${esc(f)}</div>`).join('')}
      ${soort === 'availability' ? `<p class="t-sm ink3" style="margin:6px 0 0">${aantal} boekbare tijden over ${G_DAGEN_E2E} dagen; hieronder de eerste zes.</p>` : ''}
      <pre class="g-pre" aria-label="Feed">${gJson(toon)}</pre></div>` : ''}
  </div>`;
}
function gTestScherm(){
  const g = S.google, c = gConsole();
  const tijden = gDoetMee() ? gTimes(c.date, c.pax).filter(x => gSlotBoekbaar(c.date, x.t, c.pax)) : [];
  if (c.t && !tijden.some(x => x.t === c.t)) c.t = null;
  const dagen = [0, 1, 2, 3, 4, 5, 6, 7, 10, 14].map(i => isoAdd(S.today, i));
  const conv = g.conversies.map(x => `<div class="g-run"><span>${esc(gMasker(x.token))} · ${x.test ? 'test' : 'echt'} · ${x.status === 'verzonden-simulatie' ? `verzonden (simulatie) om ${x.verzondenOp}` : 'niet verzonden'}</span>
      ${x.status === 'verzonden-simulatie' ? '' : `<button type="button" class="btn-text" data-actie="google" data-g="conversie" data-id="${esc(x.id)}">Naar sandbox (simulatie)</button>`}
      <pre class="g-pre" style="width:100%">${gJson(gConversieVerzoek(x))}</pre></div>`).join('') || '<p class="t-sm ink3">Nog geen. Open de reserveringspagina als Google-bezoek en boek.</p>';
  const rtu = g.rtu.map(x => `<div class="g-run"><span>${esc(x.tijd)} · ${esc(x.wat)} · ${x.status === 'verzonden-simulatie' ? 'verzonden (simulatie)' : 'wacht — geen partnertoegang'}</span>
      ${x.status === 'verzonden-simulatie' ? '' : `<button type="button" class="btn-text" data-actie="google" data-g="rtu" data-id="${esc(x.id)}">Versturen (simulatie)</button>`}
      <pre class="g-pre" style="width:100%">${gJson(x.verzoek)}</pre></div>`).join('') || '<p class="t-sm ink3">Nog geen. Wijzig of annuleer een end-to-end-testboeking in Reserveringen.</p>';
  const runs = g.runs.map(r => `<div class="g-run"><span>${esc(r.tijd)} · ${esc(r.bestand)} · ${r.aantal} regel(s)</span><b class="${r.ok ? 'g-ok' : 'g-fout'}">${r.ok ? 'zou geaccepteerd worden' : 'afgekeurd'}</b></div>`).join('')
    || '<p class="t-sm ink3">Nog geen testuploads.</p>';
  const map = Object.keys(g.boekingen).map(b => { const r = gGeboekt(b);
    return `<div class="g-run"><span><code>${esc(b)}</code> → ${r ? esc(r.name) + ' · ' + nlDate(r.date) + ' ' + r.t + ' · ' + r.pax + ' pers.' : 'verwijderd'}</span><b>${r ? G_STATUS_GOOGLE[r.st] || r.st : ''}</b></div>`; }).join('');
  const l = c.laatste;
  return `<div class="g-testban card"><span class="g-test-label">Testomgeving · simulatie</span>
      <p class="t-sm ink2" style="margin:8px 0 0;line-height:1.5">Guestit heeft nog geen partnertoegang bij Google. Hier draaien de partnerkoppelingen tegen de gewone engine, zonder Google: er wordt niets verstuurd, testboekingen zijn gemarkeerd en tellen niet mee in rapportages.
      ${gDoetMee() ? '' : `<b>Deze vestiging doet nog niet mee:</b> meld haar aan bij Partnerkoppeling (en vul de Google-locatie aan) om de feeds te vullen.`}</p></div>
    <div class="modegrid"><div class="stack">
      <h2 class="g-h2">Niveau 2 · Business Link</h2>
      ${gTestKaartFeed('merchant', 'business_link', 'Merchant feed', 'Eén volledige feed per dag met al je aangemelde vestigingen, elk met een action_link van het type reserveren. In productie via SFTP naar Google; wie er niet meer in staat, verdwijnt bij Google.')}
      <div class="card"><div class="spread"><h3 class="t-h3">Bezoek en conversie</h3><span class="g-test-label">Simulatie</span></div>
        <p class="t-sm ink3" style="margin:3px 0 10px;line-height:1.5">Google zet een rwg_token achter de link. Guestit bewaart dat 30 dagen en meldt een boeking daarna aan Google, zonder persoonsgegevens.</p>
        <a class="btn-secondary" href="${esc(gLink(false) + '?rwg_token=TEST' + Math.random().toString(36).slice(2, 12))}" target="_blank" rel="noopener" data-g-testbezoek="1">${ic('arrow')} Reserveringspagina openen als Business Link-bezoek (test)</a>
        <div style="margin-top:10px">${conv}</div></div>
      <h2 class="g-h2">Niveau 3 · End-to-end</h2>
      ${gTestKaartFeed('services', 'e2e', 'Services feed', 'Eén dienst "Reservering" per vestiging, met je annuleringstermijn.')}
      ${gTestKaartFeed('availability', 'e2e', 'Availability feed', 'Alleen tijden die de engine nu echt boekt, per groepsgrootte, voor de komende 30 dagen. Aanvragen en tijden met aanbetaling gaan niet naar Google.')}
      <div class="card" id="gConsole"><div class="spread"><h3 class="t-h3">Booking server (v3, REST)</h3><span class="g-test-label">Simulatie</span></div>
        <p class="t-sm ink3" style="margin:3px 0 0;line-height:1.5">Speel Google na: elke aanroep gaat door dezelfde engine als je widget, met Smart Seating en de gewone controles.</p>
        <div class="g-form">
          <label class="field"><span class="t-label">Datum</span><select class="input" data-veld="date" onchange="gTestVeld(this)">${dagen.map(d => `<option value="${d}" ${c.date === d ? 'selected' : ''}>${esc(gDateLbl(d))}</option>`).join('')}</select></label>
          <label class="field"><span class="t-label">Personen</span><select class="input" data-veld="pax" onchange="gTestVeld(this)">${gE2EGroepen().map(n => `<option value="${n}" ${+c.pax === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
          <label class="field"><span class="t-label">Tijd</span><select class="input" data-veld="t" onchange="gTestVeld(this)"><option value="">${tijden.length ? 'Kies' : 'Niets vrij'}</option>${tijden.map(x => `<option value="${x.t}" ${c.t === x.t ? 'selected' : ''}>${x.t}</option>`).join('')}</select></label>
          <label class="field"><span class="t-label">Gast</span><input class="input" data-veld="naam" value="${esc(c.naam || '')}" placeholder="Voornaam Achternaam" oninput="gTestVeld(this)"></label>
          <label class="field"><span class="t-label">Telefoon</span><input class="input" data-veld="tel" value="${esc(c.tel || '')}" inputmode="tel" oninput="gTestVeld(this)"></label>
          <label class="field"><span class="t-label">E-mail</span><input class="input" data-veld="mail" value="${esc(c.mail || '')}" inputmode="email" oninput="gTestVeld(this)"></label>
        </div>
        <div class="g-ops">
          <button type="button" class="btn-secondary" data-actie="google" data-g="bs" data-k="HealthCheck">HealthCheck</button>
          <button type="button" class="btn-secondary" data-actie="google" data-g="bs" data-k="BatchAvailabilityLookup">BatchAvailabilityLookup</button>
          <button type="button" class="btn-primary" data-actie="google" data-g="bs" data-k="CreateBooking">CreateBooking</button>
          <button type="button" class="btn-secondary" ${c.token ? '' : 'disabled aria-disabled="true"'} data-actie="google" data-g="bs" data-k="CreateBookingOpnieuw">Zelfde verzoek nog eens</button>
          <button type="button" class="btn-secondary" ${c.laatsteBooking ? '' : 'disabled aria-disabled="true"'} data-actie="google" data-g="bs" data-k="GetBookingStatus">GetBookingStatus</button>
          <button type="button" class="btn-secondary" ${c.laatsteBooking ? '' : 'disabled aria-disabled="true"'} data-actie="google" data-g="bs" data-k="UpdateBooking">UpdateBooking: annuleren</button>
        </div>
        ${l ? `<div class="grid g2" style="margin-top:10px"><div><span class="t-label">Verzoek · ${esc(l.methode)}</span><pre class="g-pre">${gJson(l.verzoek)}</pre></div>
          <div><span class="t-label">Antwoord · HTTP ${l.antwoord.http}${l.antwoord.idempotent ? ' · bestaande boeking (idempotent)' : ''}</span><pre class="g-pre" data-g-antwoord="1">${gJson(l.antwoord.body)}</pre></div></div>` : ''}
        ${map ? `<div style="margin-top:10px"><span class="t-label">Google-boekingen ↔ Guestit-reserveringen</span>${map}</div>` : ''}
      </div>
      <div class="card"><div class="spread"><h3 class="t-h3">Real-time updates</h3><span class="g-test-label">Simulatie</span></div>
        <p class="t-sm ink3" style="margin:3px 0 10px;line-height:1.5">Wijzigt of annuleert het restaurant een Google-boeking, dan meldt Guestit dat aan Google (Maps Booking API).</p>${rtu}</div>
    </div><div class="hmside">
      <div class="card"><h3>Testuploads</h3><p class="t-sm ink3" style="margin:4px 0 6px">Gecontroleerd en vastgelegd, niet verstuurd.</p>${runs}</div>
      <div class="card"><h3>Wat Guestit hiervoor nodig heeft</h3><ol class="g-stappen t-sm">
        <li>Partnertoegang aanvragen via het interesseformulier van het Google Actions Center.</li>
        <li>Een contract met elk restaurant dat in de feed staat.</li>
        <li>Toegang tot het Partner Portal en SFTP voor sandbox en productie.</li>
        <li>Voor end-to-end: de booking server publiek bereikbaar, met HTTPS en basic authentication.</li>
        <li>De beoordelingen van Google doorlopen: sandbox, productie, lancering.</li></ol></div>
    </div></div>`;
}
function gTestVeld(el){
  const c = gConsole(), k = el.dataset.veld;
  if (!['date', 't', 'pax', 'naam', 'tel', 'mail'].includes(k)) return;
  c[k] = k === 'pax' ? +el.value : el.value.slice(0, 120);
  if (k === 'date' || k === 'pax'){ c.t = null; render(); }
  if (k === 't') render();
}
function gTestKlik(d){
  const g = S.google, c = gConsole();
  if (d.g === 'toon'){ g.toon = g.toon === d.k ? null : d.k; render(); return; }
  if (d.g === 'download'){ gDownload(d.soort, d.niveau); return; }
  if (d.g === 'upload'){ const run = gTestUpload(d.soort, d.niveau); toast(`Testupload ${run.bestand}: ${run.ok ? 'zou geaccepteerd worden' : 'afgekeurd'} — simulatie, er is niets verstuurd.`); render(); return; }
  if (d.g === 'conversie'){ gConversieVerstuurTest(d.id); toast('Conversie naar de sandbox — simulatie, er is niets verzonden.'); render(); return; }
  if (d.g === 'rtu'){ const x = g.rtu.find(y => y.id === d.id); if (x){ x.status = 'verzonden-simulatie'; } toast('Real-time update — simulatie, er is niets verzonden.'); render(); return; }
  if (d.g === 'bs'){
    const slot = c.t ? {merchant_id:gMerchantId(), service_id:G_SERVICE_ID, start_sec:gNaarSec(c.date, c.t), duration_sec:stayFor(c.pax, c.date, mins(c.t)) * 60, resources:{party_size:+c.pax}} : null;
    const delen = String(c.naam || '').trim().split(/\s+/);
    let methode = d.k, verzoek = {}, antwoord;
    if (d.k === 'HealthCheck'){ verzoek = {}; antwoord = gbsHealthCheck(); }
    else if (d.k === 'BatchAvailabilityLookup'){
      const keuze = gTimes(c.date, c.pax).slice(0, 4).map(x => x.t).concat(c.t ? [c.t] : []);
      verzoek = {merchant_id:gMerchantId(), slot_time:[...new Set(keuze)].map(t => ({service_id:G_SERVICE_ID, start_sec:gNaarSec(c.date, t), duration_sec:stayFor(c.pax, c.date, mins(t)) * 60, resource_ids:{party_size:+c.pax}}))};
      antwoord = gbsBatchAvailabilityLookup(verzoek);
    } else if (d.k === 'CreateBooking' || d.k === 'CreateBookingOpnieuw'){
      if (d.k === 'CreateBooking') c.token = 'idem-' + nieuwId('t');
      if (!slot && d.k === 'CreateBooking'){ toast('Kies eerst een tijd.'); return; }
      verzoek = d.k === 'CreateBookingOpnieuw' && c.laatsteVerzoek ? c.laatsteVerzoek
        : {slot, user_information:{user_id:'gtest-' + (c.mail || c.tel || 'gast'), given_name:delen[0] || '', family_name:delen.slice(1).join(' '), telephone:c.tel || '', email:c.mail || ''}, idempotency_token:c.token};
      methode = 'CreateBooking';
      c.laatsteVerzoek = verzoek;
      antwoord = gbsCreateBooking(verzoek);
      if (antwoord.body.booking){ c.laatsteBooking = antwoord.body.booking.booking_id; }
    } else if (d.k === 'GetBookingStatus'){ verzoek = {merchant_id:gMerchantId(), booking_id:c.laatsteBooking}; antwoord = gbsGetBookingStatus(verzoek); }
    else if (d.k === 'UpdateBooking'){ verzoek = {booking:{booking_id:c.laatsteBooking, status:'CANCELED'}}; antwoord = gbsUpdateBooking(verzoek); }
    else return;
    c.laatste = {methode, verzoek, antwoord};
    logGoogle(`Testconsole: ${methode} → HTTP ${antwoord.http}${antwoord.body.booking_failure ? ' · ' + antwoord.body.booking_failure.cause : ''}`);
    render();
  }
}
