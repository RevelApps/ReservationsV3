"""Voegt Booking Experiences (FEAT-007) toe aan het prototype met FEAT-003 t/m FEAT-006.

Gebruik: python3 patch_bx.py <bron.html> <doel.html>   (bron = uitvoer van patch_proto.py)
Elke vervanging moet precies het verwachte aantal keren voorkomen; anders stopt het script.
"""
import sys, os

HIER = os.path.dirname(os.path.abspath(__file__))
bron, doel = sys.argv[1], sys.argv[2]
s = open(bron, encoding="utf-8").read()
JS = open(os.path.join(HIER, "src", "experiences.js"), encoding="utf-8").read()
CSS = open(os.path.join(HIER, "src", "experiences.css"), encoding="utf-8").read()

def rep(oud, nieuw, n=1):
    global s
    c = s.count(oud)
    if c != n:
        sys.exit(f"anker {n}x verwacht, {c}x gevonden:\n{oud[:220]}")
    s = s.replace(oud, nieuw)

rep("</style>\n</head>", CSS + "</style>\n</head>")
rep("""  palette:'<circle cx="7.5" cy="7.5" r="3"/>""",
    """  gift:'<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
  palette:'<circle cx="7.5" cy="7.5" r="3"/>""")

# ---- navigatie, rechten, selectie, toestand ----
rep("""['offers','pct','Aanbiedingen'],['menus','clip','Menu\\'s']""", """['offers','pct','Aanbiedingen'],['bx','gift','Booking Experiences'],['menus','clip','Menu\\'s']""")
rep("rtypes:'set.offers',", "rtypes:'set.offers', bx:'set.offers',")
rep("'stayEdit','stayCustEdit','typeSel'];", "'stayEdit','stayCustEdit','typeSel','bxSel'];")
rep("S.rtagSel=S.typeSel=S.staffSel=", "S.rtagSel=S.typeSel=S.bxSel=S.staffSel=")
rep("  typeSel:null, typeFilter:null, invFilter:false, attOpen:null, attWeg:null, invOpen:null,\n",
    "  typeSel:null, typeFilter:null, invFilter:false, attOpen:null, attWeg:null, invOpen:null, bxSel:null,\n")
rep("""    {id:'ty5', name:'Babyshower',    c:'#5B7290', on:true}
  ],""",
    """    {id:'ty5', name:'Babyshower',    c:'#5B7290', on:true}
  ],

  /* Booking Experiences (FEAT-007): een tijdelijk voordeel als de gast op een
     strategisch gunstiger tijd komt. Niet hetzelfde als een reserveringstype. */
  experiences:[
    {id:'bx1', naam:'Vroeg aan tafel', intern:'Eerste ronde op vrijdag en zaterdag vullen, zodat dezelfde tafel om 18:45 en 20:30 opnieuw kan.',
     titel:'Maak je avond extra bijzonder!', tekst:'Kom om {alternatief} in plaats van {gekozen} en ontvang {beloning}.',
     status:'actief', modus:'handmatig', dagen:[5,6], van:'', tot:'', venster:{van:'17:00', tot:'17:30'}, uitgesloten:[], dienst:'alle',
     minPax:1, maxPax:8, alternatieven:['17:00'], eerder:[30,60], later:[], quotum:12, totaal:0, duur:90, termijn:60,
     beloning:{soort:'welkom', label:'een gratis welkomstdrankje', per:'persoon', aantal:1, kosten:4.5,
               voorwaarden:'Eén welkomstdrankje per persoon bij aankomst. Niet inwisselbaar voor geld.'}}
  ],
  bxStats:{},""")
rep("askType:false},", "askType:false,experiences:true},")
rep("""marketing:false, aanbod:null, type:null,\n         aanvraag:false, fout:null""",
    """marketing:false, aanbod:null, type:null, bx:null, bxVan:null,\n         aanvraag:false, fout:null""")
rep("""marketing:false, aanbod:null, type:null, betaalKeus:'ok',""",
    """marketing:false, aanbod:null, type:null, bx:null, bxVan:null, betaalKeus:'ok',""")
rep("""             aanvraag:false, fout:null, bezig:false, resId:null, betaling:null, dur:null, depRedenen:null};
  render();""",
    """             aanvraag:false, fout:null, bezig:false, resId:null, betaling:null, dur:null, depRedenen:null};
  _bxGezien.clear();
  render();""")

# ---- widget ----
rep("""  const dur = g.dur || stayFor(g.pax, g.date, g.time ? mins(g.time) : null);""",
    """  const dur = g.dur || (g.bx && bxVan(g.bx) && +bxVan(g.bx).duur ? +bxVan(g.bx).duur : stayFor(g.pax, g.date, g.time ? mins(g.time) : null));""")
rep("""function gvSet(k, v){
  const g = S.guest;""", """function gvSet(k, v){
  const g = S.guest;
  if (k === 'time' || k === 'date' || k === 'pax') bxNaTijd();      // een nieuwe keuze = opnieuw aanbieden""")
rep("""        if (!w.nudge || !g.time) return '';""", """        if (!w.nudge || !g.time || widgetBx(g)) return '';""")
rep("""      ${gekozen && gekozen.ingekort ? `<p class="g-note"><b>Let op:</b>""", """      ${widgetBx(g)}
      ${gekozen && gekozen.ingekort ? `<p class="g-note"><b>Let op:</b>""")
rep("""${typeVan(g.type)?' · '+esc(typeNaam(g.type)):''}</p>""",
    """${typeVan(g.type)?' · '+esc(typeNaam(g.type)):''}${g.bx && bxVan(g.bx)?' · inclusief '+esc(bxBelonZin(bxVan(g.bx).beloning, g.pax)):''}</p>""")
rep("""        ${r && typeVan(r.typeId) ? `<div><span>Waarvoor</span><b>${esc(typeNaam(r.typeId))}</b></div>` : ''}""",
    """        ${r && typeVan(r.typeId) ? `<div><span>Waarvoor</span><b>${esc(typeNaam(r.typeId))}</b></div>` : ''}
        ${r && r.exp ? `<div><span>Booking Experience</span><b>${esc(bxAantalLbl(r.exp.beloning, r.pax))}</b></div>` : ''}""")
rep("""      <p class="g-sim">Simulatie — er is geen e-mail of sms verstuurd${g.betaling?' en geen echte betaling gedaan':''}.</p>""",
    """      ${r && r.exp && r.exp.voorwaarden ? `<p class="g-bx-v" style="text-align:center">${ic('gift')} ${esc(r.exp.voorwaarden)}</p>` : ''}
      <p class="g-sim">Simulatie — er is geen e-mail of sms verstuurd${g.betaling?' en geen echte betaling gedaan':''}.</p>""")
rep("""        ${typeVan(r.typeId) ? `<div><span>Waarvoor</span><b>${esc(typeNaam(r.typeId))}</b></div>` : ''}""",
    """        ${typeVan(r.typeId) ? `<div><span>Waarvoor</span><b>${esc(typeNaam(r.typeId))}</b></div>` : ''}
        ${r.exp ? `<div><span>Booking Experience</span><b>${esc(bxAantalLbl(r.exp.beloning, r.pax))}</b></div>` : ''}""")
rep("""  if (!typeGekozen(g)){ g.fout = 'Kies eerst waarvoor je komt.'; g.step = 1; render(); return; }""",
    """  if (!typeGekozen(g)){ g.fout = 'Kies eerst waarvoor je komt.'; g.step = 1; render(); return; }
  /* het aanbod opnieuw toetsen: nog actief, nog plaats, nog binnen het quotum */
  const bxC = bxControle(g);
  if (!bxC.ok){
    /* terug naar de eigen tijd van de gast als die nog vrij is; ingevulde gegevens blijven staan */
    const eigen = g.bxVan;
    g.bx = null; g.bxVan = null;
    g.time = eigen && gTimesVast(g.date, g.pax).some(x => x.t === eigen) ? eigen : null;
    g.fout = bxC.msg + (g.time ? ` Je eigen tijd ${g.time} staat weer klaar.` : ' Kies een andere tijd.');
    g.step = 1; render(); return;
  }""")
rep("""  const fit = stayFit(g.pax, g.date, m, null, null);""",
    """  const fit = bxC.dur ? {dur:bxC.dur, ingekort:false} : stayFit(g.pax, g.date, m, null, null);""")
rep("""note:notities, tags:[], typeId: typeVan(g.type) ? g.type : null,""",
    """note:notities, tags:[], typeId: typeVan(g.type) ? g.type : null, ...(bxC.x ? {exp: bxSnapshot(bxC.x, g)} : {}),""")
rep("""  if (dep){
    g.betaling = {bedrag:g.pax * S.rules.depositPer, status:'geslaagd', sim:true};""",
    """  if (res.res.exp) logAudit(res.res, 'Booking Experience gekozen', res.res.exp.van, `${res.res.exp.tijd} · ${res.res.exp.naam}`);
  if (dep){
    g.betaling = {bedrag:g.pax * S.rules.depositPer, status:'geslaagd', sim:true};""")
rep("""  widgetType:el => gvSet('type', el.dataset.type || null)\n};""",
    """  widgetType:el => gvSet('type', el.dataset.type || null),
  bxKies:    el => bxKies(el.dataset.bx || null, el.dataset.tijd),
  bxZet:     el => bxZetActie(el.dataset.bx, el.dataset.veld, el.dataset.waarde)\n};""")
rep("""        ${row('Aanbiedingen tonen','Laat je vroege-vogelmenu zien bij de tijden waarop het geldt.',sw('showOffers'))}""",
    """        ${row('Aanbiedingen tonen','Laat je vroege-vogelmenu zien bij de tijden waarop het geldt.',sw('showOffers'))}
        ${row('Booking Experiences','Een voordeel als de gast op een gunstiger tijd komt, bijvoorbeeld een welkomstdrankje om 17:00. Alleen op tijden waar echt plaats is.',
            `<button type="button" role="switch" aria-checked="${w.experiences!==false?'true':'false'}" aria-label="Booking Experiences ${w.experiences!==false?'aan':'uit'}" class="msw ${w.experiences!==false?'on':''}" onclick="bxSchakel()"></button>`)}""")
rep("""        <div class="rowflex" style="margin-top:12px"><button type="button" class="btn-secondary" onclick="go('offers')">${ic('pct')} Aanbiedingen beheren ${ic('arrow')}</button></div>""",
    """        <div class="rowflex" style="margin-top:12px;gap:8px;flex-wrap:wrap"><button type="button" class="btn-secondary" onclick="go('offers')">${ic('pct')} Aanbiedingen beheren ${ic('arrow')}</button>
          <button type="button" class="btn-secondary" onclick="go('bx')">${ic('gift')} Booking Experiences beheren ${ic('arrow')}</button></div>""")

# ---- bevestigingsmail: het veld {experience} in de sjablooneditor ----
rep("""          ${['{naam}','{gasten}','{datum}','{tijd}','{tafel}','{annuleerlink}','{reviewlink}']""",
    """          ${['{naam}','{gasten}','{datum}','{tijd}','{tafel}','{experience}','{annuleerlink}','{reviewlink}']""")
rep("""<span class="hint">Deze worden per gast ingevuld. Klik om ze op de plek van je cursor te zetten.</span>""",
    """<span class="hint">Deze worden per gast ingevuld. Klik om ze op de plek van je cursor te zetten. {experience} wordt de gekozen Booking Experience met de beloning, en blijft leeg als de gast er geen koos.</span>""")

# ---- back-office: lijst, mobiel, matrix, dashboard, editor, gastprofiel, rapportage ----
rep("""${(topTag(r)||{}).ic||''}</span>`:''}${clipHTML(r, true)}""", """${(topTag(r)||{}).ic||''}</span>`:''}${clipHTML(r, true)}${bxIcoon(r)}""")
rep("""<b>${esc(r.name)||'Concept'}${clipHTML(r, false)}</b>""", """<b>${esc(r.name)||'Concept'}${clipHTML(r, false)}${bxIcoon(r)}</b>""")
rep("""        ${mxClip(r)}${tag ? `<span class="btag" """, """        ${mxBx(r)}${mxClip(r)}${tag ? `<span class="btag" """)
rep("""  if (heeftFactuur(r)) d.push('Factuurgegevens vastgelegd');""",
    """  if (heeftFactuur(r)) d.push('Factuurgegevens vastgelegd');
  if (r.exp) d.push(`Booking Experience: ${r.exp.naam}${r.exp.verstrekt ? ' (verstrekt)' : ''}`);""")
rep("""<span class="bd"><b>${esc(r.name)}${clipHTML(r, false)}</b><small>Tafel""", """<span class="bd"><b>${esc(r.name)}${clipHTML(r, false)}${bxIcoon(r)}</b><small>Tafel""")
rep("""          ${typePill(typeVan(r.typeId))}""", """          ${typePill(typeVan(r.typeId))}
          ${bxPill(r)}""")
rep("""  const alg = `
    ${meldingen ? `<div class="vwrap">${meldingen}</div>` : ''}""", """  const alg = `
    ${meldingen ? `<div class="vwrap">${meldingen}</div>` : ''}
    ${bxSectie(r)}""")
rep("""      ${gastFactuurSectie(g)}""", """      ${gastFactuurSectie(g)}
      ${gastBxSectie(g)}""")
rep("""  ${typeRapport(venster)}""", """  ${bxRapport(venster)}
  ${typeRapport(venster)}""")

# ---- code en seed ----
rep("""/* ---------- aansluiting op Guestit-login (alleen in de Netlify-versie) ----------""",
    JS + "\n/* ---------- aansluiting op Guestit-login (alleen in de Netlify-versie) ----------")
rep("""\nseedTypes();\n""", """\nseedTypes();\nseedExperiences();\n""")

open(doel, "w", encoding="utf-8").write(s)
print("ok:", doel, len(s), "tekens")
