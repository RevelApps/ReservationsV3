/* ============================================================
   BOOKING EXPERIENCES (FEAT-007)
   Een tijdelijk voordeel als de gast op een strategisch gunstiger
   tijdstip komt: "Kom om 17:00 in plaats van 18:00 en ontvang een
   gratis welkomstdrankje." Geen korting en geen loyaliteit, maar een
   instrument voor capaciteit: alleen aangeboden op tijden waarvoor de
   engine aantoonbaar plaats heeft (validateReservation + suggestSeats),
   met een quotum per dag, en bij bevestigen opnieuw gecontroleerd.
   Niet hetzelfde als een reserveringstype: een reservering kan beide
   hebben. De voorwaarden worden bij het boeken bevroren (r.exp), zodat
   een latere wijziging van de campagne niets aan een afspraak verandert.
   ============================================================ */
const BX_BELONINGEN = [
  ['frisdrank',  'een gratis eerste frisdrank', 'Gratis eerste frisdrank'],
  ['welkom',     'een gratis welkomstdrankje',  'Gratis welkomstdrankje'],
  ['dessert',    'een gratis dessert',          'Gratis dessert'],
  ['koffie',     'gratis koffie',               'Gratis koffie'],
  ['aperitief',  'een gratis aperitief',        'Gratis aperitief'],
  ['bijgerecht', 'een gratis bijgerecht',       'Gratis bijgerecht'],
  ['korting',    '10% korting op de rekening',  'Korting'],           // FEAT-008: korting als beloning
  ['eigen',      '',                            'Zelf omschrijven']
];
const BX_MAX_ALTERNATIEVEN = 2;                         // de gast niet overweldigen
const BX_DUREN = [0, 60, 75, 90, 105, 120, 150];         // 0 = standaard verblijfsduur
const BX_TERMIJNEN = [[0,'Geen'],[30,'30 minuten'],[60,'1 uur'],[120,'2 uur'],[240,'4 uur'],[1440,'1 dag']];
const bxVan = id => (S.experiences || []).find(x => x.id === id) || null;
const bxAan = () => S.widget.experiences !== false;
const bxDag = iso => { const d = isoToDate(iso).getDay(); return d === 0 ? 7 : d; };      // 1 = maandag … 7 = zondag

/* hoeveel reserveringen dit aanbod op een datum al gebruiken (levend, dus niet geannuleerd) */
function bxGebruik(id, iso){ return resOn(iso).filter(r => isLive(r) && r.exp && r.exp.id === id).length; }
/* …en over de hele campagne, voor de optionele totaalgrens */
function bxGebruikTotaal(id){ return S.res.filter(r => isLive(r) && r.exp && r.exp.id === id).length; }
const bxVol = (x, iso) => bxGebruik(x.id, iso) >= (+x.quotum || Infinity) || (+x.totaal > 0 && bxGebruikTotaal(x.id) >= +x.totaal);
/* de beloning in woorden, voor een gezelschap van pax personen */
function bxBelonLabel(b){ return String(b.label || '').trim() || 'een attentie'; }
function bxAantal(b, pax){ return Math.max(1, (+b.aantal || 1) * (b.per === 'persoon' ? Math.max(1, pax || 1) : 1)); }
/* "2× gratis welkomstdrankje": het aantal voor dit gezelschap, zonder lidwoord */
const bxAantalLbl = (b, pax) => b.soort === 'korting' ? bxBelonLabel(b) : `${bxAantal(b, pax)}× ${bxBelonLabel(b).replace(/^een\s+/i, '')}`;
function bxBelonZin(b, pax){
  const l = bxBelonLabel(b);
  if (b.soort === 'korting') return l;
  if (b.per === 'persoon') return (+b.aantal || 1) > 1 ? `${b.aantal}× ${l} per persoon` : `${l} per persoon`;
  return (+b.aantal || 1) > 1 ? `${b.aantal}× ${l}` : l;
}
function bxTekst(x, alt, gekozen, pax){
  return String(x.tekst || 'Kom om {alternatief} in plaats van {gekozen} en ontvang {beloning}.')
    .replace(/\{alternatief\}/g, alt).replace(/\{gekozen\}/g, gekozen).replace(/\{beloning\}/g, bxBelonZin(x.beloning, pax));
}
const bxDuur = (x, pax, iso, m) => (+x.duur > 0 ? +x.duur : stayFor(pax, iso, m));

/* geldt dit aanbod op deze datum, voor deze groep en dit gekozen tijdstip? */
function bxGeldtOp(x, iso, pax){
  if (x.status !== 'actief') return false;
  if ((x.dagen || []).length && !x.dagen.includes(bxDag(iso))) return false;
  if (x.van && iso < x.van) return false;
  if (x.tot && iso > x.tot) return false;
  if ((x.uitgesloten || []).includes(iso)) return false;
  if (pax < (+x.minPax || 1) || (+x.maxPax && pax > +x.maxPax)) return false;
  if (magAanvragen(pax)) return false;                    // een aanvraag is nog geen boeking
  return true;
}
/* kandidaten: vaste tijden en verschuivingen, binnen het tijdvenster */
function bxKandidaten(x, gekozenM){
  const stap = onlineSlotStep();
  const set = new Set();
  (x.alternatieven || []).forEach(t => set.add(mins(t)));
  (x.eerder || []).forEach(d => set.add(gekozenM - d));
  (x.later || []).forEach(d => set.add(gekozenM + d));
  const van = x.venster && x.venster.van ? mins(x.venster.van) : 0;
  const tot = x.venster && x.venster.tot ? mins(x.venster.tot) : 1439;
  return [...set].filter(m => m !== gekozenM && m >= van && m <= tot && m % stap === 0).sort((a, b) => a - b);
}
/* dienst van een tijdstip ('Lunch', 'Diner') — voor de optionele dienstbeperking */
function bxDienstNaam(iso, m){ const d = dienstOp(iso, m, 'online'); return d ? String(d.naam || '') : ''; }
/* aantoonbaar boekbaar: dezelfde engine als de widget, met de duur van het aanbod */
function bxBoekbaar(x, iso, m, pax){
  const dur = bxDuur(x, pax, iso, m);
  const zit = suggestSeats(iso, m, dur, pax, null, {online:true});
  if (!zit.length) return null;
  const v = validateReservation({date:iso, t:hhmm(m), dur, pax, st:'bev', src:'widget', seatId:zit[0].id}, {channel:'online'});
  return v.ok ? {dur, seat:zit[0].id} : null;
}
/* kan er na deze reservering op dezelfde tafel nog een ronde in deze dienst? (deterministisch,
   op de huidige reserveringen — geen voorspelling van vraag) */
function bxExtraRonde(iso, m, dur, seatId, pax){
  const d = dienstOp(iso, m, 'online'); if (!d || !seatId) return false;       // d.van/d.tot: absolute minuten
  const vrij = absMin(iso, m) + dur + (S.stay.buffer || 0);
  const volgende = resOn(iso).filter(r => isLive(r) && seatTafelIds(r).some(t => seatTafelIds({seatId}).includes(t)))
    .map(r => resStart(r)).filter(s => s >= vrij).sort((a, b) => a - b)[0];
  const grens = Math.min(volgende != null ? volgende : Infinity, d.tot);
  return grens - vrij >= stayFor(pax || 2, iso, m);
}
/* Smart Optimization kan alleen rekenen als de engine tafels toewijst; anders handmatig */
function bxSlimMogelijk(){
  if (!magAutoToewijzen()) return {kan:false, reden:'Automatische tafeltoewijzing staat uit, dus Guestit kan niet per tafel rekenen. De handmatige werkwijze geldt.'};
  if (!allTables().length) return {kan:false, reden:'Er zijn geen tafels ingericht. De handmatige werkwijze geldt.'};
  return {kan:true, reden:''};
}
/* het aanbod voor een gekozen tijd: maximaal BX_MAX_ALTERNATIEVEN, alleen met plaats en quotum */
function bxAanbod(iso, tijd, pax){
  if (!bxAan() || !iso || !tijd) return [];
  const gekozenM = mins(tijd);
  const vooruit = m => absMin(iso, m) - nuAbs();          // minuten tussen nu en het alternatief, ook over dagen heen
  const uit = [];
  (S.experiences || []).forEach(x => {
    if (!bxGeldtOp(x, iso, pax)) return;
    if (bxVol(x, iso)) return;                                      // quotum per dag of totaalgrens bereikt
    const dienst = x.dienst && x.dienst !== 'alle' ? x.dienst : null;
    const slim = x.modus === 'slim' && bxSlimMogelijk().kan;
    const basis = slim ? bxBoekbaar(x, iso, gekozenM, pax) : null;
    bxKandidaten(x, gekozenM).forEach(m => {
      if (vooruit(m) < Math.max(+x.termijn || 0, 0)) return;         // minimale boekingstermijn
      if (dienst && bxDienstNaam(iso, m).toLowerCase() !== dienst.toLowerCase()) return;
      const b = bxBoekbaar(x, iso, m, pax); if (!b) return;
      let score = 0, waarom = [];
      if (slim){
        const drukT = arrivalsAt(iso, gekozenM, null), drukA = arrivalsAt(iso, m, null);
        const extraA = bxExtraRonde(iso, m, b.dur, b.seat, pax);
        const extraT = basis ? bxExtraRonde(iso, gekozenM, basis.dur, basis.seat, pax) : false;
        if (extraA && !extraT){ score += 2; waarom.push('maakt een extra ronde op de tafel mogelijk'); }
        if (drukA < drukT){ score += (drukT - drukA) / Math.max(1, drukT); waarom.push(`${drukT - drukA} minder aankomsten in dat kwartier`); }
        if (score <= 0) return;                                       // slim: alleen als het helpt
      } else {
        score = (x.alternatieven || []).includes(hhmm(m)) ? 1 : 0.5;  // vaste tijden eerst
      }
      uit.push({x, t:hhmm(m), dur:b.dur, score, waarom});
    });
  });
  /* per tijd het beste aanbod; daarna beste score, bij gelijk dichtst bij de gekozen tijd */
  const perTijd = new Map();
  uit.forEach(a => { const o = perTijd.get(a.t); if (!o || a.score > o.score) perTijd.set(a.t, a); });
  return [...perTijd.values()].sort((a, b) => b.score - a.score || Math.abs(mins(a.t) - gekozenM) - Math.abs(mins(b.t) - gekozenM))
    .slice(0, BX_MAX_ALTERNATIEVEN);
}

/* ---- widget ---- */
const _bxGezien = new Set();                              // per widgetsessie: elke vertoning één keer tellen
function bxTel(id, veld){ S.bxStats[id] = S.bxStats[id] || {getoond:0, gekozen:0}; S.bxStats[id][veld]++; }
function widgetBx(g){
  if (!bxAan() || !g.time || g.aanvraag) return '';
  const basis = g.bxVan || g.time;                        // het tijdstip dat de gast zelf koos
  const lijst = bxAanbod(g.date, basis, g.pax);
  const gekozen = g.bx ? lijst.find(a => a.x.id === g.bx && a.t === g.time) : null;
  if (!lijst.length && !gekozen) return '';
  lijst.forEach(a => { const k = `${g.date}|${basis}|${g.pax}|${a.x.id}|${a.t}`;
    if (!_bxGezien.has(k)){ _bxGezien.add(k); bxTel(a.x.id, 'getoond'); } });
  const eerste = lijst[0];
  return `<div class="g-bx" role="group" aria-labelledby="gBxT">
    <p class="g-bx-k">${ic('gift')}<span>Booking Experience</span></p>
    <h3 class="g-bx-h" id="gBxT">${esc(eerste.x.titel || 'Maak je bezoek extra bijzonder!')}</h3>
    <p class="g-bx-p">${esc(bxTekst(eerste.x, eerste.t, basis, g.pax))}</p>
    <div class="g-bx-opts">
      ${lijst.map(a => `<button type="button" class="g-opt g-bx-opt ${g.bx === a.x.id && g.time === a.t ? 'on' : ''}" aria-pressed="${g.bx === a.x.id && g.time === a.t}"
          data-actie="bxKies" data-bx="${esc(a.x.id)}" data-tijd="${esc(a.t)}">${ic('gift')}<span><b>${esc(a.t)}</b> – Inclusief ${esc(bxBelonZin(a.x.beloning, g.pax))}</span></button>`).join('')}
      <button type="button" class="g-opt g-bx-opt ${!g.bx ? 'on' : ''}" aria-pressed="${!g.bx}" data-actie="bxKies" data-bx="" data-tijd="${esc(basis)}"><span><b>${esc(basis)}</b> – Gewone reservering</span></button>
    </div>
    ${eerste.x.beloning.voorwaarden ? `<p class="g-bx-v">${esc(eerste.x.beloning.voorwaarden)}</p>` : ''}
  </div>`;
}
function bxKies(id, tijd){
  const g = S.guest;
  if (!g.bxVan) g.bxVan = g.time;
  if (id){
    const x = bxVan(id); if (!x) return;
    if (g.bx !== id || g.time !== tijd) bxTel(id, 'gekozen');
    g.bx = id; g.time = tijd;
  } else {
    g.bx = null; g.time = tijd;
  }
  g.dur = null; g.fout = null;
  render();
}
/* een andere tijd in de lijst kiezen = opnieuw beginnen met het aanbod */
function bxNaTijd(){ const g = S.guest; g.bx = null; g.bxVan = null; }
/* bij bevestigen: opnieuw controleren of het aanbod nog geldt en of er nog plaats en quotum is */
function bxControle(g){
  if (!g.bx) return {ok:true};
  const x = bxVan(g.bx);
  const nog = x ? bxAanbod(g.date, g.bxVan || g.time, g.pax).find(a => a.x.id === x.id && a.t === g.time) : null;
  if (!nog) return {ok:false, msg:`Het aanbod om ${g.time} is net niet meer beschikbaar.`};
  return {ok:true, x, dur:nog.dur};
}
/* de bevroren afspraak die bij de reservering hoort */
function bxSnapshot(x, g){
  return {id:x.id, naam:x.naam, titel:x.titel, datum:g.date, tijd:g.time, van:g.bxVan || g.time,
          beloning:{soort:x.beloning.soort, label:bxBelonLabel(x.beloning), per:x.beloning.per, aantal:+x.beloning.aantal || 1,
                    kosten:+x.beloning.kosten || 0,
                    /* FEAT-008: wat de kassa ermee doet, ook bevroren */
                    korting:x.beloning.soort === 'korting' ? Object.assign({}, x.beloning.korting) : null,
                    pos:x.beloning.soort === 'korting' ? null : {groep:(x.beloning.pos || {}).groep || BX_POSGROEP[x.beloning.soort] || null, product:(x.beloning.pos || {}).product || null}},
          voorwaarden:String(x.beloning.voorwaarden || ''), vastgelegd:`${S.today} ${hhmm(nowMin())}`, verstrekt:null};
}

/* ---- back-office ---- */
const heeftExp = r => !!(r && r.exp);
const bxIcoon = (r, klein) => (heeftExp(r)
  ? ` <span class="bxic ${r.exp.verstrekt ? 'klaar' : ''}" role="img" title="${esc(r.exp.naam)}: ${esc(r.exp.beloning.label)}${r.exp.verstrekt ? ' — verstrekt' : ''}"
       aria-label="Booking Experience ${esc(r.exp.naam)}${r.exp.verstrekt ? ', beloning verstrekt' : ''}">${ic('gift')}</span>` : '') + vdIcoon(r);
const mxBx = r => heeftExp(r) ? `<span class="mx-bx ${r.exp.verstrekt ? 'klaar' : ''}" aria-hidden="true">${ic('gift')}</span>` : '';
function bxPill(r){
  if (!heeftExp(r)) return '';
  return `<span class="tagpill bxpill">${ic('gift')}${esc(r.exp.naam)}</span>`;
}
/* het blok bovenaan de editor: wat er is afgesproken, en of het al verstrekt is */
function bxSectie(r){
  if (!heeftExp(r)) return '';
  const e = r.exp;
  const mag = r.id !== 'draft' && can('res.edit');
  const magFase = r.id !== 'draft' && can('res.phase');
  const levend = isLive(r);
  /* verplaatst na het boeken: de afspraak gold voor de oorspronkelijke tijd; de
     zaak beslist zelf of de beloning nog geldt (geen regel verzonnen) */
  const verplaatst = r.t !== e.tijd || (e.datum && r.date !== e.datum);
  /* FEAT-008: gebruik per keer (back-office of kassa); deels gebruikt kan */
  const v = voordelenVan(r).find(x => x.id === 'bx');
  const gebruikt = vdGebruikt(v), rest = vdRest(v);
  const gebruik = (e.gebruik || []).filter(g => g.status !== 'teruggedraaid');
  const viaKassa = gebruik.some(g => g.apparaat !== 'back-office');
  const status = e.verstrekt ? ['pos', 'Verstrekt'] : !levend ? ['neu', r.st === 'no' ? 'No-show' : 'Geannuleerd']
    : gebruikt ? ['cau', `${gebruikt} van ${v.totaal} verstrekt`] : ['sig', 'Nog te verstrekken'];
  return `<div class="edsec bxsec" id="edBx">
    <h3>${ic('gift')} Booking Experience <span class="pill ${status[0]}">${status[1]}</span></h3>
    <p class="sub">${esc(e.naam)} · geboekt om ${esc(e.tijd)} in plaats van ${esc(e.van)}.</p>
    ${verplaatst && levend ? `<div class="vmsg waar" style="margin:0 0 10px">${ic('help')}<span>Deze reservering is verplaatst naar ${e.datum && r.date !== e.datum ? esc(nlDate(r.date)) + ' ' : ''}${esc(r.t)}. De afspraak gold voor ${e.datum && r.date !== e.datum ? esc(nlDate(e.datum)) + ' ' : ''}${esc(e.tijd)}; beslis zelf of de beloning nog geldt.</span></div>` : ''}
    <div class="bxbelon"><b>${esc(bxAantalLbl(e.beloning, r.pax))}</b>
      <span>${e.beloning.per === 'persoon' ? `${e.beloning.aantal > 1 ? e.beloning.aantal + ' ' : ''}per persoon · ${r.pax} ${r.pax === 1 ? 'persoon' : 'personen'}` : 'per reservering'}</span></div>
    ${e.voorwaarden ? `<p class="t-sm ink2" style="margin:8px 0 0"><b>Voorwaarden:</b> ${esc(e.voorwaarden)}</p>` : ''}
    <p class="t-sm ink3" style="margin:6px 0 0">Vastgelegd bij het boeken (${esc(e.vastgelegd)}). Een latere wijziging van het aanbod verandert deze afspraak niet.</p>
    <div class="rowflex" style="gap:8px;flex-wrap:wrap;margin-top:12px">
      ${e.verstrekt
        ? `<span class="t-sm"><b>Verstrekt</b> · ${e.verstrekt.aantal}× · door ${esc(e.verstrekt.door)} om ${esc(e.verstrekt.op)}${viaKassa ? ' · in de kassa' : ''}</span>
           ${mag && !viaKassa ? `<button type="button" class="btn-quiet" onclick="bxVerstrektTerug('${r.id}')">Corrigeren</button>` : ''}
           ${viaKassa ? '<span class="t-sm ink3">Toegepast op de rekening; corrigeren gaat daar.</span>' : ''}`
        : !levend ? '<span class="t-sm ink3">Er valt niets te verstrekken.</span>'
        : (magFase || mag) ? `<button type="button" class="btn-primary" onclick="bxVerstrekt('${r.id}')">${ic('check')} Beloning verstrekt${gebruikt ? ` (nog ${rest})` : ''}</button>
           <span class="t-sm ink3">${posAan() ? 'De kassa past dit toe bij het afrekenen; registreer het hier alleen als het buiten de kassa om ging.' : 'Registreer het zodra de gast het heeft gekregen; daarna kan het niet nog eens.'}</span>`
        : '<span class="t-sm ink3">Je rol kan het verstrekken niet registreren.</span>'}
    </div>
    ${gebruik.length && !e.verstrekt ? `<p class="t-sm ink2" style="margin:8px 0 0">${gebruik.map(g => `${g.aantal}× door ${esc(g.door)} om ${esc(g.op)} (${esc(POS_APPARAAT[g.apparaat] || g.apparaat)})`).join(' · ')}</p>` : ''}
  </div>`;
}
/* één keer verstrekken; een tweede klik doet niets (geen dubbele uitgifte) */
function bxVerstrekt(id){
  const r = findRes(id); if (!r || !r.exp) return;
  if (!can('res.phase') && !requirePerm('res.edit', 'de beloning registreren')) return;
  if (r.exp.verstrekt){ toast('Deze beloning is al verstrekt.'); return; }
  if (!isLive(r)){ toast('Deze reservering is geannuleerd of een no-show; er valt niets te verstrekken.'); return; }
  /* FEAT-008: vastgelegd als gebruik — hetzelfde record dat de kassa schrijft, dus nooit dubbel */
  const v = voordelenVan(r).find(x => x.id === 'bx'), n = vdRest(v);
  const u = voordeelGebruik(r, 'bx', n, {apparaat:'back-office'});
  if (!u.ok){ toast('Deze beloning is al verstrekt.'); return; }
  toast(`${v.soort === 'korting' ? v.label : n + '× ' + v.label} geregistreerd als verstrekt.`);
  render();
}
function bxVerstrektTerug(id){
  const r = findRes(id); if (!r || !r.exp || !r.exp.verstrekt) return;
  if (!requirePerm('res.edit', 'een verstrekte beloning corrigeren')) return;
  const act = (r.exp.gebruik || []).filter(g => g.status !== 'teruggedraaid');
  if (act.some(g => g.apparaat !== 'back-office')){ toast('Toegepast in de kassa; draai het daar terug op de rekening.'); return; }
  const was = r.exp.verstrekt;
  act.forEach(g => { g.status = 'teruggedraaid'; g.terug = {door:meNaam(), op:hhmm(nowMin()), reden:'Gecorrigeerd in Reserveringen'}; });
  r.exp.verstrekt = null;
  logAudit(r, 'Beloning gecorrigeerd: niet verstrekt', `${was.aantal}× door ${was.door} om ${was.op}`, '');
  toast('Teruggezet: de beloning staat weer open.');
  render();
}
/* gastprofiel: welke experiences deze gast gebruikte */
function gastBxSectie(g){
  const lijst = S.res.filter(r => r.exp && (r.guestId === g.id || (normMail(r.mail) && normMail(r.mail) === normMail(g.mail))));
  if (!lijst.length) return '';
  return `<div class="edsec">
    <h3>Booking Experiences <span class="pill neu">${lijst.length}×</span></h3>
    <p class="sub">Gekozen bij het reserveren.</p>
    ${lijst.slice(-5).reverse().map(r => `<div class="linkrow"><span class="mono t-sm" style="width:84px;flex:none">${nlDate(r.date)}</span>
      <span class="tx"><b>${esc(r.exp.naam)}</b><span>${esc(r.exp.beloning.label)} · ${r.exp.verstrekt ? 'verstrekt' : 'nog niet verstrekt'}</span></span></div>`).join('')}
  </div>`;
}

/* ---- beheer: Instellingen → Booking Experiences ---- */
const bxDagenLbl = x => (x.dagen || []).length ? x.dagen.slice().sort((a, b) => a - b).map(d => DAGKORT[d]).join(', ') : 'elke dag';
function bxWanneer(x){
  const v = x.venster && x.venster.van ? `${x.venster.van}–${x.venster.tot}` : 'hele dag';
  return `${bxDagenLbl(x)} · ${v}${x.dienst && x.dienst !== 'alle' ? ' · ' + x.dienst.toLowerCase() : ''}`;
}
SCR.bx = () => {
  const sel = bxVan(S.bxSel);
  const lijst = S.experiences || [];
  return `<div class="screenhead">
    <div><h1>Booking Experiences</h1><p class="sub">${lijst.filter(x => x.status === 'actief').length} actief · ${esc(S.venue.name)}</p></div>
    <div class="rowflex">
      <span class="rowflex t-sm" style="gap:8px">In de widget
        <button type="button" role="switch" aria-checked="${bxAan() ? 'true' : 'false'}" aria-label="Booking Experiences in de widget ${bxAan() ? 'aan' : 'uit'}" class="msw ${bxAan() ? 'on' : ''}" onclick="bxSchakel()"></button></span>
      <button type="button" class="btn-primary" onclick="bxNieuw()">Experience ${ic('plus')}</button>
    </div>
  </div>
  ${!bxAan() ? `<div class="vmsg waar" style="margin:0 0 12px">${ic('help')}<span>Booking Experiences staan uit. De widget werkt zoals altijd; bestaande afspraken blijven bij hun reservering.</span></div>` : ''}
  <div class="modegrid">
    <div class="card flush listscroll">
      <table class="tbl">
        <thead><tr><th>Experience</th><th>Wanneer</th><th>Vandaag</th><th>Actief</th></tr></thead>
        <tbody>${lijst.length ? lijst.map(x => `<tr class="${S.bxSel === x.id ? 'on' : ''}" onclick="S.bxSel='${x.id}';render()">
          <td><b>${esc(x.naam) || '<span class="ink3">Naamloos</span>'}</b><div class="t-sm ink3">${esc(bxBelonZin(x.beloning, 1))}</div></td>
          <td class="t-sm ink2">${esc(bxWanneer(x))}</td>
          <td class="mono">${bxGebruik(x.id, dateFor())}<span class="ink3"> / ${+x.quotum || '∞'}</span></td>
          <td style="width:66px"><button type="button" role="switch" aria-checked="${x.status === 'actief' ? 'true' : 'false'}" aria-label="Experience ${esc(x.naam || 'naamloos')} actief" class="msw ${x.status === 'actief' ? 'on' : ''}" onclick="event.stopPropagation();bxStatus('${x.id}')"></button></td>
        </tr>`).join('') : `<tr><td colspan="4"><div class="empty"><b>Nog geen experiences</b>Begin met een welkomstdrankje voor wie eerder komt.</div></td></tr>`}</tbody>
      </table>
    </div>
    <div class="edwrap">${sel ? bxEditor(sel) : bxIntro()}</div>
  </div>`;
};
function bxIntro(){
  const s = bxSlimMogelijk();
  return `<div class="edcard">
    <div class="edbar"><span class="saved">Uitleg</span>
      <button type="button" class="btn-secondary" onclick="go('widget')">${ic('monitor')} Bekijk in de widget</button></div>
    <div class="edtitle"><h2>Hoe Booking Experiences werken</h2><p class="meta">Een voordeel voor de gast, ruimte voor jou</p></div>
    <div class="pbody">
      <div class="edsec"><h3>1. Het idee</h3>
        <p class="sub">Gasten verleiden tot een tijd die je avond beter verdeelt.</p>
        <p class="t-sm ink2" style="line-height:1.6">Kiest een gast 18:00, dan biedt de widget 17:00 aan met bijvoorbeeld een gratis welkomstdrankje. Komt de eerste ronde om 17:00, dan kan dezelfde tafel om 18:45 en 20:30 opnieuw — als je openingstijden, tafelduur en capaciteit dat toelaten. De gast houdt altijd de keuze.</p></div>
      <div class="edsec"><h3>2. Alleen wat echt kan</h3>
        <p class="sub">Geen beloofde plek die er niet is.</p>
        <p class="t-sm ink2" style="line-height:1.6">Een alternatief verschijnt alleen als de reserveringsengine er op dat moment een tafel voor heeft, binnen je quotum per dag. Bij bevestigen controleert Guestit het opnieuw. De gekozen voorwaarden worden bij de reservering vastgelegd.</p></div>
      <div class="edsec"><h3>3. Handmatig of slim</h3>
        <p class="sub">Jij bepaalt de strategie, of Guestit zoekt binnen jouw grenzen.</p>
        <p class="t-sm ink2" style="line-height:1.6"><b>Handmatig</b>: jouw tijden en voorwaarden, altijd aangeboden als ze kloppen. <b>Smart Optimization</b>: alleen aangeboden als het alternatief een extra ronde op de tafel mogelijk maakt of minder druk is dan de gekozen tijd — gerekend op de huidige reserveringen, zonder voorspelling van vraag of omzet.</p>
        ${s.kan ? '' : `<div class="vmsg waar" style="margin-top:10px">${ic('help')}<span>${esc(s.reden)}</span></div>`}</div>
      <div class="edsec"><h3>4. Niet hetzelfde als een reserveringstype</h3>
        <p class="sub">Een type zegt waarvoor de gast komt; een experience waarom hij eerder komt.</p>
        <div class="linkrow" style="border-top:none"><span class="tx"><b>Reserveringstypes</b><span>Lunch, borrel, shared dining. Een reservering kan beide hebben.</span></span>
          <button type="button" class="btn-secondary" onclick="go('rtypes')">Types</button></div></div>
    </div>
    <div class="pfoot"><span class="mtd">Kies links een experience of maak er een</span></div>
  </div>`;
}
function bxEditor(x){
  const leeg = !String(x.naam || '').trim(), geenTitel = !String(x.titel || '').trim();
  const geenAlt = !(x.alternatieven || []).length && !(x.eerder || []).length && !(x.later || []).length;
  const st = S.bxStats[x.id] || {getoond:0, gekozen:0};
  const geboekt = S.res.filter(r => r.exp && r.exp.id === x.id && isLive(r)).length;
  const verstrekt = S.res.filter(r => r.exp && r.exp.id === x.id && r.exp.verstrekt).length;
  const slim = bxSlimMogelijk();
  const diensten = [...new Set(Object.values(S.week).flatMap(d => (d.svc || []).map(s => s.naam || s[0])).filter(Boolean))];
  const ventijden = []; for (let m = 11 * 60; m <= 23 * 60; m += 15) ventijden.push(hhmm(m));
  const opties = waarde => ventijden.map(t => `<option value="${t}" ${t === waarde ? 'selected' : ''}>${t}</option>`).join('');
  /* keuzeknoppen: waarde in een data-attribuut, nooit in inline JavaScript (DATA_ACTIES) */
  const chip = (aan, veld, waarde, tekst) => `<button type="button" class="chip ${aan ? 'on' : ''}" aria-pressed="${!!aan}"
      data-actie="bxZet" data-bx="${esc(x.id)}" data-veld="${veld}" data-waarde="${esc(waarde)}">${tekst}</button>`;
  const voorbeeldDag = (() => { for (let i = 0; i < 14; i++){ const d = isoAdd(S.today, i); if (!(x.dagen || []).length || x.dagen.includes(bxDag(d))) return d; } return S.today; })();
  const voorbeeldT = x.venster && x.venster.tot ? hhmm(Math.min(23 * 60, mins(x.venster.tot) + 60)) : '18:00';
  const alt = bxKandidaten(x, mins(voorbeeldT))[0];
  return `<div class="edcard">
    <div class="edbar"><span class="saved">${leeg ? '<span class="err">Naam mag niet leeg zijn</span>' : geenAlt ? '<span class="err">Kies minstens één alternatieve tijd</span>' : 'Alle wijzigingen opgeslagen'}</span>
      <button type="button" class="icbtn" aria-label="Sluiten" title="Sluiten" onclick="S.bxSel=null;render()">${ic('x')}</button></div>
    <div class="edtitle"><div class="spread">
      <div style="min-width:0"><h2>${esc(x.naam) || 'Naamloze experience'}</h2>
        <p class="meta">${esc(bxWanneer(x))} · ${esc(S.venue.name)}</p></div>
      <span class="pill ${x.status === 'actief' ? 'pos' : 'neu'}">${x.status === 'actief' ? 'Actief' : 'Gepauzeerd'}</span></div></div>
    <div class="pbody">
      <div class="edsec">
        <h3>1. Algemeen <span class="pill sig">Verplicht</span></h3>
        <p class="sub">De naam is voor je team; titel en tekst ziet de gast.</p>
        <div class="field"><label for="bxNaam">Naam<span class="req">*</span></label>
          <input id="bxNaam" type="text" maxlength="60" class="${leeg ? 'bad' : ''}" value="${esc(x.naam)}" oninput="bxSet('${x.id}','naam',this.value)"></div>
        <div class="field"><label for="bxIntern">Interne omschrijving</label>
          <textarea id="bxIntern" rows="2" oninput="bxSet('${x.id}','intern',this.value)" placeholder="Waarom dit aanbod er is, voor je team">${esc(x.intern)}</textarea></div>
        <div class="field"><label for="bxTitel">Titel voor de gast<span class="req">*</span></label>
          <input id="bxTitel" type="text" maxlength="60" class="${geenTitel ? 'bad' : ''}" value="${esc(x.titel)}" oninput="bxSet('${x.id}','titel',this.value)"></div>
        <div class="field" style="margin:0"><label for="bxTekst">Tekst voor de gast</label>
          <textarea id="bxTekst" rows="2" oninput="bxSet('${x.id}','tekst',this.value)">${esc(x.tekst)}</textarea>
          <span class="hint">{alternatief}, {gekozen} en {beloning} worden ingevuld. Vestiging: ${esc(S.venue.name)}.</span></div>
      </div>
      <div class="edsec">
        <h3>2. Geldigheid</h3>
        <p class="sub">Op welke dagen en in welk tijdvenster het alternatief mag liggen.</p>
        <div class="field"><label>Weekdagen</label>
          <div class="rowflex" style="gap:6px;flex-wrap:wrap">${[1,2,3,4,5,6,7].map(d => chip((x.dagen || []).includes(d), 'dag', d, DAGKORT[d])).join('')}</div>
          <span class="hint">Geen dag gekozen = elke dag.</span></div>
        <div class="fgrid2">
          <div class="field"><label>Vanaf datum</label><input type="date" value="${esc(x.van)}" onchange="bxSet('${x.id}','van',this.value)"></div>
          <div class="field"><label>Tot en met</label><input type="date" value="${esc(x.tot)}" onchange="bxSet('${x.id}','tot',this.value)"></div>
          <div class="field"><label>Tijdvenster van</label><select class="selin" onchange="bxVenster('${x.id}','van',this.value)">${opties(x.venster.van)}</select></div>
          <div class="field"><label>tot</label><select class="selin" onchange="bxVenster('${x.id}','tot',this.value)">${opties(x.venster.tot)}</select></div>
        </div>
        <div class="field"><label>Dienst</label>
          <div class="rowflex" style="gap:6px;flex-wrap:wrap">${['alle', ...diensten].map(d => chip((x.dienst || 'alle') === d, 'dienst', d, d === 'alle' ? 'Alle diensten' : esc(d))).join('')}</div></div>
        <div class="field" style="margin:0"><label>Uitgesloten datums</label>
          <div class="rowflex" style="gap:6px;flex-wrap:wrap">${(x.uitgesloten || []).map(d => `<span class="chip">${nlDate(d)} <button type="button" class="btn-text" style="padding:0;min-height:0" aria-label="${nlDate(d)} weer toestaan" onclick="bxUitWeg('${x.id}','${d}')">${ic('x')}</button></span>`).join('') || '<span class="t-sm ink3">Geen.</span>'}</div>
          <div class="rowflex" style="gap:6px;margin-top:8px"><input type="date" id="bxUitIn" style="max-width:200px"><button type="button" class="btn-secondary" onclick="bxUitBij('${x.id}')">Datum uitsluiten</button></div></div>
      </div>
      <div class="edsec">
        <h3>3. Voorwaarden</h3>
        <p class="sub">Voor welke groepen, welke alternatieve tijden en hoe vaak.</p>
        <div class="fgrid2">
          <div class="field"><label>Minimaal personen</label><div class="stepper"><button type="button" aria-label="Minder" onclick="bxNum('${x.id}','minPax',-1)">−</button><span class="val">${x.minPax}</span><button type="button" aria-label="Meer" onclick="bxNum('${x.id}','minPax',1)">+</button></div></div>
          <div class="field"><label>Maximaal personen</label><div class="stepper"><button type="button" aria-label="Minder" onclick="bxNum('${x.id}','maxPax',-1)">−</button><span class="val">${x.maxPax}</span><button type="button" aria-label="Meer" onclick="bxNum('${x.id}','maxPax',1)">+</button></div></div>
        </div>
        <div class="field"><label>Vaste alternatieve tijden</label>
          <div class="rowflex" style="gap:6px;flex-wrap:wrap">${ventijden.filter(t => !x.venster.van || (mins(t) >= mins(x.venster.van) && mins(t) <= mins(x.venster.tot))).map(t => chip((x.alternatieven || []).includes(t), 'alt', t, t)).join('')}</div></div>
        <div class="field"><label>Of: verschuiven ten opzichte van de gekozen tijd</label>
          <div class="rowflex" style="gap:6px;flex-wrap:wrap">
            ${chip((x.eerder || []).includes(30), 'eerder', 30, '30 min eerder')}
            ${chip((x.eerder || []).includes(60), 'eerder', 60, '60 min eerder')}
            ${chip((x.later || []).includes(30), 'later', 30, '30 min later')}
            ${chip((x.later || []).includes(60), 'later', 60, '60 min later')}
          </div>
          <span class="hint">Alleen tijden binnen het tijdvenster tellen. De gast ziet er hoogstens ${BX_MAX_ALTERNATIEVEN}.</span></div>
        <div class="fgrid2">
          <div class="field"><label>Maximaal per dag</label><div class="stepper"><button type="button" aria-label="Minder" onclick="bxNum('${x.id}','quotum',-1)">−</button><span class="val">${x.quotum}</span><button type="button" aria-label="Meer" onclick="bxNum('${x.id}','quotum',1)">+</button></div>
            <span class="hint">Reserveringen met dit aanbod op één dag.</span></div>
          <div class="field"><label for="bxTotaal">Maximaal in totaal</label>
            <input id="bxTotaal" type="number" min="0" step="1" value="${+x.totaal || 0}" onchange="bxSet('${x.id}','totaal',this.value)">
            <span class="hint">Over de hele campagne; 0 = geen totaalgrens. Nu ${bxGebruikTotaal(x.id)} geboekt.</span></div>
          <div class="field"><label>Verwachte tafelduur</label><select class="selin" onchange="bxSet('${x.id}','duur',+this.value)">${BX_DUREN.map(d => `<option value="${d}" ${+x.duur === d ? 'selected' : ''}>${d ? durLbl(d) : 'Standaard verblijfsduur'}</option>`).join('')}</select></div>
          <div class="field" style="margin:0"><label>Minimale boekingstermijn</label><select class="selin" onchange="bxSet('${x.id}','termijn',+this.value)">${BX_TERMIJNEN.map(([v, l]) => `<option value="${v}" ${+x.termijn === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
            <span class="hint">Zo lang vóór het alternatief moet er geboekt worden.</span></div>
        </div>
      </div>
      <div class="edsec">
        <h3>4. Beloning</h3>
        <p class="sub">Wat de gast krijgt, en onder welke voorwaarden.</p>
        <div class="rowflex" style="gap:6px;flex-wrap:wrap;margin-bottom:12px">${BX_BELONINGEN.map(([k, , l]) => chip(x.beloning.soort === k, 'soort', k, l)).join('')}</div>
        ${x.beloning.soort === 'korting' ? (() => { const k = x.beloning.korting || {}; return `
        <div class="field"><label>Korting</label><div class="rowflex" style="gap:6px;flex-wrap:wrap">${KORTING_SOORTEN.map(([w, l]) => chip(k.soort === w, 'ksoort', w, esc(l))).join('')}</div></div>
        <div class="fgrid2">
          <div class="field"><label for="bxKWaarde">${k.soort === 'eur_rekening' ? 'Bedrag (€)' : 'Percentage'}</label>
            <input id="bxKWaarde" type="number" inputmode="decimal" min="1" max="${k.soort === 'eur_rekening' ? 500 : 100}" step="1" value="${+k.waarde || 0}" onchange="bxBelKorting('${x.id}',this.value)"></div>
          <div class="field"><label>De gast ziet</label><p class="t-sm" style="margin:12px 0 0"><b>${esc(x.beloning.label)}</b></p></div>
        </div>
        ${k.soort === 'pct_groep' ? `<div class="field"><label>Productgroep</label><div class="rowflex" style="gap:6px;flex-wrap:wrap">${POS_GROEPEN.map(([g, n]) => chip(k.groep === g, 'kgroep', g, esc(n))).join('')}</div></div>` : ''}
        <p class="t-sm ink3" style="margin:0 0 10px">Eén keer per reservering. ${posAan() ? 'De kassa berekent het bedrag op de rekening.' : 'Zonder Guestit Kassa registreert de bediening het toepassen.'}</p>`; })() : `
        <div class="field"><label for="bxBelLbl">Omschrijving</label>
          <input id="bxBelLbl" type="text" maxlength="60" value="${esc(x.beloning.label)}" oninput="bxBel('${x.id}','label',this.value)" placeholder="bijvoorbeeld: een glas cava"></div>
        <div class="fgrid2">
          <div class="field"><label>Geldt</label><div class="rowflex" style="gap:6px">${chip(x.beloning.per === 'persoon', 'per', 'persoon', 'Per persoon')}${chip(x.beloning.per !== 'persoon', 'per', 'reservering', 'Per reservering')}</div></div>
          <div class="field"><label>Aantal</label><div class="stepper"><button type="button" aria-label="Minder" onclick="bxBelNum('${x.id}',-1)">−</button><span class="val">${x.beloning.aantal}</span><button type="button" aria-label="Meer" onclick="bxBelNum('${x.id}',1)">+</button></div></div>
          <div class="field"><label for="bxKost">Geschatte kosten per stuk (€)</label>
            <input id="bxKost" type="number" min="0" step="0.5" value="${+x.beloning.kosten || 0}" onchange="bxBel('${x.id}','kosten',this.value)">
            <span class="hint">Alleen voor de kostenraming in Rapportage.</span></div>
        </div>
        ${posAan() ? (() => { const pg = (x.beloning.pos || {}).groep || BX_POSGROEP[x.beloning.soort] || ''; const pp = (x.beloning.pos || {}).product || ''; return `
        <div class="field"><label>In de kassa: welke producten zijn gratis</label><div class="rowflex" style="gap:6px;flex-wrap:wrap">${POS_GROEPEN.map(([g, n]) => chip(pg === g, 'pgroep', g, esc(n))).join('')}</div>
          ${pg ? `<select class="selin" style="margin-top:8px;max-width:320px" aria-label="Product in de kassa" onchange="bxBelProduct('${x.id}',this.value)"><option value="">Elk product uit ${esc(posGroepNaam(pg).toLowerCase())}</option>${POS_PRODUCTEN.filter(p => p.g === pg).map(p => `<option value="${p.id}" ${pp === p.id ? 'selected' : ''}>${esc(p.n)}</option>`).join('')}</select>` : '<span class="hint">Kies een groep, anders kan de kassa het voordeel niet aan een product koppelen.</span>'}</div>`; })()
          : '<p class="t-sm ink3" style="margin:0 0 10px">Met Guestit Kassa wordt dit voordeel bij het bestellen op de rekening toegepast. Nu registreert de bediening het verstrekken.</p>'}`}
        <div class="field" style="margin:0"><label for="bxVw">Voorwaarden voor de gast</label>
          <textarea id="bxVw" rows="2" oninput="bxBel('${x.id}','voorwaarden',this.value)">${esc(x.beloning.voorwaarden)}</textarea></div>
      </div>
      <div class="edsec">
        <h3>5. Werkwijze</h3>
        <p class="sub">Wie bepaalt wanneer het aanbod verschijnt.</p>
        <div class="rowflex" style="gap:6px">${chip(x.modus !== 'slim', 'modus', 'handmatig', 'Handmatig')}${chip(x.modus === 'slim', 'modus', 'slim', 'Smart Optimization')}</div>
        <p class="t-sm ink2" style="line-height:1.55;margin-top:10px">${x.modus === 'slim'
          ? 'Guestit biedt het alternatief alleen aan als het een extra ronde op de tafel mogelijk maakt of minder druk is dan de gekozen tijd. Het rekent met de huidige reserveringen, de tafelduur en de omdektijd. Toekomstige vraag en omzet voorspelt het niet: of een vrijgekomen ronde ook verkocht wordt, is niet zeker.'
          : 'Het aanbod verschijnt altijd als dag, tijdvenster, groep, plaats en quotum kloppen. Jij bepaalt de strategie.'}</p>
        ${x.modus === 'slim' && !slim.kan ? `<div class="vmsg waar">${ic('help')}<span>${esc(slim.reden)}</span></div>` : ''}
      </div>
      <div class="edsec">
        <h3>6. Zo ziet de gast het</h3>
        <p class="sub">Voorbeeld: ${esc(dateLabel(dayDiff(voorbeeldDag, S.today)).short.toLowerCase())}, de gast kiest ${voorbeeldT}${alt != null ? '' : ' — met deze instellingen is er geen alternatief'}.</p>
        ${alt != null ? `<div class="g-bx voorbeeld"><p class="g-bx-k">${ic('gift')}<span>Booking Experience</span></p>
          <h3 class="g-bx-h">${esc(x.titel || '')}</h3><p class="g-bx-p">${esc(bxTekst(x, hhmm(alt), voorbeeldT, 2))}</p>
          <div class="g-bx-opts"><span class="g-opt g-bx-opt on">${ic('gift')}<span><b>${hhmm(alt)}</b> – Inclusief ${esc(bxBelonZin(x.beloning, 2))}</span></span>
          <span class="g-opt g-bx-opt"><span><b>${voorbeeldT}</b> – Gewone reservering</span></span></div></div>` : ''}
      </div>
      <div class="edsec">
        <h3>7. Resultaat</h3>
        <p class="sub">Sinds het begin van deze demosessie en in de demohistorie.</p>
        <div class="fgrid3">
          <div><span class="t-sm ink3">Getoond</span><div style="font-size:20px;font-weight:700">${st.getoond}</div></div>
          <div><span class="t-sm ink3">Gekozen</span><div style="font-size:20px;font-weight:700">${st.gekozen}</div></div>
          <div><span class="t-sm ink3">Geboekt · verstrekt</span><div style="font-size:20px;font-weight:700">${geboekt} · ${verstrekt}</div></div>
        </div>
        <button type="button" class="btn-text" style="padding:8px 0 0" onclick="go('reports')">Naar Rapportage ${ic('arrow')}</button>
      </div>
    </div>
    <div class="pfoot">
      <button type="button" class="btn-danger" onclick="bxWeg('${x.id}')">${ic('trash')} Verwijderen</button>
      <span class="mtd">${geboekt ? `Op ${geboekt} reserveringen — pauzeer in plaats van te verwijderen` : 'Nog nooit geboekt'}</span>
    </div>
  </div>`;
}
const bxMag = () => requirePerm('set.offers', 'Booking Experiences beheren');
/* één ingang voor de keuzeknoppen in de editor (data-actie="bxZet") */
function bxZetActie(id, veld, waarde){
  if (veld === 'dag') return bxDagZet(id, +waarde);
  if (veld === 'alt') return bxAlt(id, waarde);
  if (veld === 'eerder' || veld === 'later') return bxSchuif(id, veld, +waarde);
  if (veld === 'dienst' || veld === 'modus') return bxSet(id, veld, waarde);
  if (veld === 'soort') return bxBelSoort(id, waarde);
  if (veld === 'per') return bxBel(id, 'per', waarde);
  if (veld === 'ksoort' || veld === 'kgroep') return bxBelKortingZet(id, veld, waarde);
  if (veld === 'pgroep') return bxBelGroep(id, waarde);
}
/* FEAT-008: korting en kassakoppeling van een beloning */
function bxBelKortingZet(id, veld, waarde){
  if (!bxMag()) return; const x = bxVan(id); if (!x || x.beloning.soort !== 'korting') return;
  const k = x.beloning.korting = x.beloning.korting || {soort:'pct_rekening', waarde:10, groep:null};
  if (veld === 'ksoort' && KORTING_SOORTEN.some(v => v[0] === waarde)){ k.soort = waarde; if (waarde === 'pct_groep' && !k.groep) k.groep = 'dessert'; if (waarde !== 'pct_groep') k.groep = null; if (waarde !== 'eur_rekening' && k.waarde > 100) k.waarde = 10; }
  if (veld === 'kgroep' && POS_GROEPEN.some(v => v[0] === waarde)) k.groep = waarde;
  x.beloning.label = kortingLabel(k); render();
}
function bxBelKorting(id, v){
  if (!bxMag()) return; const x = bxVan(id); if (!x || x.beloning.soort !== 'korting') return;
  const k = x.beloning.korting; const max = k.soort === 'eur_rekening' ? 500 : 100;
  k.waarde = Math.max(1, Math.min(max, Math.round(+String(v).replace(',', '.') || 0)));
  x.beloning.label = kortingLabel(k); render();
}
function bxBelGroep(id, g){
  if (!bxMag()) return; const x = bxVan(id); if (!x || !POS_GROEPEN.some(v => v[0] === g)) return;
  x.beloning.pos = {groep:g, product:null}; render();
}
function bxBelProduct(id, pid){
  if (!bxMag()) return; const x = bxVan(id); if (!x) return;
  const g = (x.beloning.pos || {}).groep;
  x.beloning.pos = {groep:g, product:pid && POS_PRODUCTEN.some(p => p.id === pid && p.g === g) ? pid : null}; render();
}
function bxSchakel(){
  if (!requirePerm('set.widget', 'de boekingswidget aanpassen')) return;
  S.widget.experiences = !bxAan();
  if (!bxAan()){ S.guest.bx = null; S.guest.bxVan = null; }
  toast(bxAan() ? 'Booking Experiences staan aan in de widget.' : 'Booking Experiences staan uit; de widget werkt zoals voorheen.');
  render();
}
function bxNieuw(){
  if (!bxMag()) return;
  const id = nieuwId('bx');
  S.experiences.push({id, naam:'', intern:'', titel:'Maak je bezoek extra bijzonder!', tekst:'Kom om {alternatief} in plaats van {gekozen} en ontvang {beloning}.',
    status:'gepauzeerd', modus:'handmatig', dagen:[], van:'', tot:'', venster:{van:'17:00', tot:'17:30'}, uitgesloten:[], dienst:'alle',
    minPax:1, maxPax:8, alternatieven:[], eerder:[30], later:[], quotum:10, totaal:0, duur:0, termijn:60,
    beloning:{soort:'welkom', label:'een gratis welkomstdrankje', per:'persoon', aantal:1, kosten:4, voorwaarden:''}});
  S.bxSel = id; render();
  setTimeout(() => { const el = document.getElementById('bxNaam'); if (el) el.focus(); }, 40);
}
function bxSet(id, k, v){
  if (!bxMag()) return;
  const x = bxVan(id); if (!x) return;
  if (['naam','titel'].includes(k)) v = String(v).slice(0, 60);
  if (['intern','tekst'].includes(k)) v = String(v).slice(0, 400);
  /* alleen toegestane waarden; ongeldige invoer wordt geweigerd, niet gecorrigeerd */
  if (k === 'modus' && !['handmatig','slim'].includes(v)) return;
  if (k === 'duur' && !BX_DUREN.includes(+v)) return;
  if (k === 'termijn' && !BX_TERMIJNEN.some(([w]) => w === +v)) return;
  if ((k === 'van' || k === 'tot') && v !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return;
  if (k === 'dienst' && v !== 'alle' && !Object.values(S.week).some(d => (d.svc || []).some(s => (s.naam || s[0]) === v))) return;
  if (k === 'totaal') v = Math.max(0, Math.min(100000, Math.round(+String(v).replace(',', '.') || 0)));
  if (k === 'duur' || k === 'termijn') v = +v;
  x[k] = v;
  /* tekstvelden niet bij elke toets hertekenen; de rest wel */
  if (!['naam','intern','titel','tekst'].includes(k)) render();
  else { const h = document.querySelector('.edtitle h2'); if (h && k === 'naam') h.textContent = v || 'Naamloze experience'; }
}
function bxStatus(id){
  if (!bxMag()) return;
  const x = bxVan(id); if (!x) return;
  if (x.status !== 'actief'){
    if (!String(x.naam || '').trim()){ toast('Geef de experience eerst een naam.'); return; }
    if (!(x.alternatieven || []).length && !(x.eerder || []).length && !(x.later || []).length){ toast('Kies eerst minstens één alternatieve tijd.'); return; }
  }
  x.status = x.status === 'actief' ? 'gepauzeerd' : 'actief';
  toast(`${x.naam} is ${x.status === 'actief' ? 'actief' : 'gepauzeerd'}.`);
  render();
}
function bxDagZet(id, d){ if (!bxMag()) return; const x = bxVan(id); if (!x) return; const i = x.dagen.indexOf(d); if (i > -1) x.dagen.splice(i, 1); else x.dagen.push(d); render(); }
function bxVenster(id, k, v){
  if (!bxMag()) return; const x = bxVan(id); if (!x) return;
  x.venster[k] = v;
  if (mins(x.venster.tot) < mins(x.venster.van)) x.venster[k === 'van' ? 'tot' : 'van'] = v;
  x.alternatieven = (x.alternatieven || []).filter(t => mins(t) >= mins(x.venster.van) && mins(t) <= mins(x.venster.tot));
  render();
}
function bxAlt(id, t){ if (!bxMag()) return; const x = bxVan(id); if (!x) return; const i = x.alternatieven.indexOf(t); if (i > -1) x.alternatieven.splice(i, 1); else x.alternatieven.push(t); x.alternatieven.sort(); render(); }
function bxSchuif(id, k, d){ if (!bxMag()) return; const x = bxVan(id); if (!x) return; x[k] = x[k] || []; const i = x[k].indexOf(d); if (i > -1) x[k].splice(i, 1); else x[k].push(d); render(); }
function bxNum(id, k, d){
  if (!bxMag()) return; const x = bxVan(id); if (!x) return;
  const grens = {minPax:[1, 30], maxPax:[1, 30], quotum:[1, 200]}[k]; if (!grens) return;
  x[k] = Math.max(grens[0], Math.min(grens[1], (+x[k] || 0) + d));
  if (k === 'minPax' && x.maxPax < x.minPax) x.maxPax = x.minPax;
  if (k === 'maxPax' && x.minPax > x.maxPax) x.minPax = x.maxPax;
  render();
}
function bxUitBij(id){
  if (!bxMag()) return; const x = bxVan(id); if (!x) return;
  const el = document.getElementById('bxUitIn'); const d = el && el.value;
  if (!d){ toast('Kies eerst een datum.'); return; }
  if (!x.uitgesloten.includes(d)){ x.uitgesloten.push(d); x.uitgesloten.sort(); }
  render();
}
function bxUitWeg(id, d){ if (!bxMag()) return; const x = bxVan(id); if (!x) return; x.uitgesloten = x.uitgesloten.filter(v => v !== d); render(); }
function bxBelSoort(id, k){
  if (!bxMag()) return; const x = bxVan(id); if (!x) return;
  const b = BX_BELONINGEN.find(v => v[0] === k); if (!b) return;
  x.beloning.soort = k; if (b[1]) x.beloning.label = b[1];
  if (k === 'korting'){
    x.beloning.korting = x.beloning.korting || {soort:'pct_rekening', waarde:10, groep:null};
    x.beloning.label = kortingLabel(x.beloning.korting); x.beloning.per = 'reservering'; x.beloning.aantal = 1; x.beloning.kosten = 0;
  } else x.beloning.pos = {groep:BX_POSGROEP[k] || (x.beloning.pos || {}).groep || null, product:null};
  render();
  if (k === 'eigen') setTimeout(() => { const el = document.getElementById('bxBelLbl'); if (el){ el.focus(); el.select(); } }, 40);
}
function bxBel(id, k, v){
  if (!bxMag()) return; const x = bxVan(id); if (!x) return;
  if (k === 'kosten') v = Math.max(0, Math.round((+String(v).replace(',', '.') || 0) * 100) / 100);
  if (k === 'per' && !['persoon','reservering'].includes(v)) return;
  if (['label','voorwaarden'].includes(k)) v = String(v).slice(0, k === 'label' ? 60 : 300);
  x.beloning[k] = v;
  if (!['label','voorwaarden'].includes(k)) render();
}
function bxBelNum(id, d){ if (!bxMag()) return; const x = bxVan(id); if (!x) return; x.beloning.aantal = Math.max(1, Math.min(10, (+x.beloning.aantal || 1) + d)); render(); }
function bxWeg(id){
  if (!bxMag()) return;
  const i = S.experiences.findIndex(x => x.id === id); if (i < 0) return;
  const n = S.res.filter(r => r.exp && r.exp.id === id).length;
  if (n){ toast(`Dit aanbod hangt aan ${n} ${n === 1 ? 'reservering' : 'reserveringen'}. Pauzeer het in plaats van te verwijderen.`); return; }
  const x = S.experiences.splice(i, 1)[0]; S.bxSel = null;
  toast('Experience verwijderd.', () => S.experiences.splice(i, 0, x)); render();
}

/* ---- rapportage ---- */
function bxRapport(venster){
  const lijst = S.experiences || [];
  const res = periodeRes(venster).filter(r => r.exp);
  if (!lijst.length && !res.length) return '';
  const rij = x => {
    const st = S.bxStats[x.id] || {getoond:0, gekozen:0};
    const mijn = res.filter(r => r.exp.id === x.id), live = mijn.filter(isLive);
    const verschoven = live.filter(r => r.exp.van && r.exp.van !== r.exp.tijd).length;
    const gebruik = mijn.flatMap(r => (r.exp.gebruik || []).filter(g => g.status !== 'teruggedraaid').map(g => ({r, g})));
    const stuks = gebruik.reduce((a, x) => a + (x.r.exp.beloning.soort === 'korting' ? 0 : +x.g.aantal || 0), 0);
    const kosten = gebruik.reduce((a, x) => a + (x.r.exp.beloning.soort === 'korting' ? (+x.g.bedrag || 0) / 100 : (+x.g.aantal || 0) * (x.r.exp.beloning.kosten || 0)), 0);
    return `<tr><td><b>${esc(x.naam || 'Naamloos')}</b><div class="t-sm ink3">${x.status === 'actief' ? 'actief' : 'gepauzeerd'}</div></td>
      <td class="mono">${st.getoond}</td><td class="mono">${st.gekozen}</td><td class="mono">${live.length}</td>
      <td class="mono">${verschoven}</td><td class="mono">${stuks}</td><td class="mono">€${kosten.toFixed(2).replace('.', ',')}</td></tr>`;
  };
  const avonden = bxAvonden(venster).slice(-8).reverse();
  const getal = v => v == null ? '—' : v.toFixed(2).replace('.', ',');
  return `<div class="card flush bxrapport"><div style="padding:14px 16px 4px"><h3 class="t-h3">Booking Experiences</h3>
    <p class="t-sm ink3" style="margin:3px 0 6px">Laatste ${venster} dagen. Getoond en gekozen tellen vertoningen in de widget. Extra omzet rekent Guestit niet uit: daarvoor is kassadata nodig, en een verschoven tijd bewijst nog geen extra omzet.</p></div>
    <div style="overflow-x:auto"><table class="tbl"><thead><tr><th>Experience</th><th>Getoond</th><th>Gekozen</th><th>Geboekt</th><th>Andere tijd</th><th>Verstrekt</th><th>Geschatte kosten</th></tr></thead>
    <tbody>${lijst.map(rij).join('')}</tbody></table></div>
    ${avonden.length ? `<div style="padding:14px 16px 4px;border-top:1px solid var(--divider)"><h4 class="t-h3" style="font-size:15px">Per avond</h4>
      <p class="t-sm ink3" style="margin:3px 0 6px">Eerste ronde: aankomsten binnen het tijdvenster van de experience. Tafelrondes: reserveringen per gebruikte tafel in die dienst. De spreiding over de avond staat hierboven. Dit laat een samenhang zien, geen bewijs dat de experience het veroorzaakte.</p></div>
    <div style="overflow-x:auto"><table class="tbl bxavond"><thead><tr><th>Avond</th><th>Venster</th><th>Eerste ronde</th><th>Met experience</th><th>Tafelrondes</th></tr></thead>
    <tbody>${avonden.map(a => `<tr><td>${esc(nlDate(a.iso))}</td><td class="mono">${a.venster}</td><td class="mono">${a.vroeg}</td><td class="mono">${a.metExp}</td><td class="mono">${getal(a.turns)}</td></tr>`).join('')}</tbody></table></div>` : ''}
  </div>`;
}
/* per avond waarop een experience gold: de eerste ronde, hoeveel daarvan met een
   experience, en de tafelrondes in die dienst (zelfde rekenregel als 'Table turns') */
function bxAvonden(venster){
  const lijst = S.experiences || [];
  const uit = [];
  for (let i = -venster + 1; i <= 0; i++){
    const iso = isoAdd(S.today, i);
    const live = liveOn(iso);
    const geldig = lijst.filter(x => x.status === 'actief' && (!(x.dagen || []).length || x.dagen.includes(bxDag(iso))));
    const gebruikt = lijst.filter(x => live.some(r => r.exp && r.exp.id === x.id));
    const bron = geldig.length ? geldig : gebruikt;
    if (!bron.length) continue;
    const vanM = Math.min(...bron.map(x => mins(x.venster.van))), totM = Math.max(...bron.map(x => mins(x.venster.tot)));
    const vroeg = live.filter(r => mins(r.t) >= vanM && mins(r.t) <= totM);
    const d = dienstOp(iso, vanM);
    let turns = null;
    if (d){
      const inD = liveNear(iso).filter(r => r.seatId && resStart(r) >= d.van && resStart(r) <= d.tot);
      const tafels = new Set(); inD.forEach(r => seatsOf(r).forEach(t => tafels.add(t)));
      if (tafels.size) turns = inD.length / tafels.size;
    }
    uit.push({iso, venster:`${hhmm(vanM)}–${hhmm(totM)}`, vroeg:vroeg.length, metExp:vroeg.filter(r => r.exp).length, turns});
  }
  return uit;
}

/* demodata: één actief aanbod en wat demohistorie op vrijdag en zaterdag, deterministisch */
function seedExperiences(){
  const x = bxVan('bx1'); if (!x) return;
  const h = s => { let v = 7; for (const ch of String(s)) v = (v * 33 + ch.charCodeAt(0)) >>> 0; return v; };
  let getoond = 0, gekozen = 0;
  S.res.forEach(r => {
    if (!(r.hist || r.date === S.today) || r.exp !== undefined || r.st === 'gean') return;
    const dag = bxDag(r.date);
    if (!x.dagen.includes(dag) || r.t < x.venster.van || r.t > x.venster.tot) return;
    const v = h(r.id) % 100;
    if (v >= 55) return;
    const van = hhmm(mins(r.t) + (v % 2 ? 60 : 30));
    r.exp = {id:x.id, naam:x.naam, titel:x.titel, datum:r.date, tijd:r.t, van,
             beloning:{soort:x.beloning.soort, label:x.beloning.label, per:x.beloning.per, aantal:x.beloning.aantal, kosten:x.beloning.kosten},
             voorwaarden:x.beloning.voorwaarden, vastgelegd:`${r.date} 12:00`,
             verstrekt: (r.hist ? r.st === 'bev' : (r.visit === 'gezeten' || r.visit === 'klaar'))
               ? {aantal:bxAantal(x.beloning, r.pax), door:'Sanne Bakker', op:r.t, datum:r.date} : null};
    r.exp.gebruik = r.exp.verstrekt ? [{id:'gb_demo_' + r.id, aantal:r.exp.verstrekt.aantal, orderId:null, regelId:null, bedrag:null,
                                         apparaat:'back-office', door:'Sanne Bakker', op:r.t, datum:r.date, status:'toegepast', offline:false}] : [];
    r.exp.beloning.pos = {groep:BX_POSGROEP[x.beloning.soort] || null, product:null}; r.exp.beloning.korting = null;
    gekozen++; getoond += 3 + (v % 3);
  });
  S.bxStats[x.id] = {getoond, gekozen};
}
